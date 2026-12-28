/**
 * POST /api/intake/form-response — one set of answers from a joinwestpeek.com form.
 *   { submission_id, host, form_slug, form_updated_at, name, email, answers: [{ id, label, value }],
 *     newsletter: "yes" | "no", email_confirmed_at, test, submitted_at }  ->  { ok, response_id }
 *
 * Writes one `form_responses` row AND one Intake Queue item waiting for review (Scooter: "Answers
 * land in the Network OS review queue, next to the people and introductions already there"). It
 * never writes `contacts`: a person is added to the network list only by a reviewer in the queue.
 * The answers are checked again against the form as it is NOW (a closed form refuses 410
 * form_closed; an unknown one 404 form_not_found). A retry with the same submission_id returns the
 * row it already made.
 * Known limit: the duplicate check reads, then appends. Two retries of the SAME submission arriving
 * in the same instant could both write; lead.js sends each submission once, so this is accepted and
 * a reviewer sees the twin in the Intake Queue (same submission_id) and dismisses it.
 */
import { readFormResponse, s, truthy } from '../../_shared/community';
import { answerLines, append, doorGate, intakeRow, json, prepare, retentionQuietly, rows, storeUnavailable, tracked, type CommunityEnv } from '../../_shared/communityStore';
import { SITE_FORM_SUBMISSION_ID_HEADER } from '../../_shared/siteFormContact';

export async function onRequestPost({ request, env: bound }: { request: Request; env: CommunityEnv }) {
  const refused = doorGate(request, bound);
  if (refused) return refused;
  const env = tracked(bound);
  let payload: Record<string, unknown>;
  try { payload = await request.json() as Record<string, unknown>; } catch { return json({ ok: false, error_code: 'invalid_json' }, { status: 400 }); }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return json({ ok: false, error_code: 'invalid_json' }, { status: 400 });
  const submissionId = s(payload.submission_id) || s(request.headers.get(SITE_FORM_SUBMISSION_ID_HEADER));
  if (!submissionId) return json({ ok: false, error_code: 'missing_submission_id' }, { status: 400 });
  try {
    await prepare(env);
    await retentionQuietly(env);
    const responses = await rows(env, 'form_responses');
    const seen = responses.find((r) => s(r.record.submission_id) === submissionId);
    if (seen) return json({ ok: true, response_id: s(seen.record.response_id), result: 'duplicate_ignored' });
    const form = (await rows(env, 'forms')).map((r) => r.record).find((f) => s(f.slug) === s(payload.form_slug).toLowerCase());
    if (!form) return json({ ok: false, error_code: 'form_not_found' }, { status: 404 });
    const read = readFormResponse(form, payload);
    if (!read.ok) return json({ ok: false, error_code: read.error_code }, { status: read.status });
    const now = new Date().toISOString();
    const test = payload.test === true || truthy(payload.test);
    const newsletter = s(payload.newsletter) === 'yes' ? 'yes' : 'no';
    const responseId = `resp_${Date.now()}_${crypto.randomUUID().slice(0, 8)}`;
    const intakeId = `intake_${Date.now()}_${crypto.randomUUID().slice(0, 8)}`;
    await append(env, 'form_responses', {
      response_id: responseId, created_at: s(payload.submitted_at) || now, updated_at: now,
      form_id: s(form.form_id), form_slug: s(form.slug), form_title: s(form.title), form_updated_at: s(payload.form_updated_at) || s(form.updated_at),
      submission_id: submissionId, host: s(payload.host), name: read.name, email: read.email, answers_json: JSON.stringify(read.answers),
      newsletter, email_confirmed_at: s(payload.email_confirmed_at), intake_id: intakeId, test: test ? 'true' : ''
    });
    await append(env, 'intake_queue', intakeRow({
      intakeId, now, source: 'site_form_answers', captureType: 'form_response', subject: `Form: ${s(form.title)}`, trigger: `form:${s(form.slug)}`,
      name: read.name, email: read.email, test, newsletter,
      lines: [`Form: ${s(form.title)} (joinwestpeek.com/f/${s(form.slug)})`, `Name: ${read.name}`, `Email: ${read.email}`, ...answerLines(read.answers)]
    }));
    return json({ ok: true, response_id: responseId, intake_id: intakeId });
  } catch (error) {
    return storeUnavailable(error, env);
  }
}

export async function onRequest() {
  return json({ ok: false, error_code: 'method_not_allowed' }, { status: 405 });
}
