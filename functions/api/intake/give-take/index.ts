/**
 * POST /api/intake/give-take — one Give and Take ask or offer from joinwestpeek.com.
 *   { submission_id, host, kind: "ask" | "offer", ask_id, name, email, words, help_kind,
 *     share_consent_at, newsletter, email_confirmed_at, test, submitted_at }  ->  { ok, id }
 *
 * Kept as WAITING: nothing appears anywhere until a person approves it in Give and Take ("A person
 * reviews every ask before it appears anywhere"). An offer is refused 404 ask_not_found (unknown or
 * not approved), 409 own_ask or 409 already_offered. Each also gets an Intake Queue item. A retry
 * with the same submission_id returns the row it already made.
 * Known limit: the duplicate check reads, then appends. Two retries of the SAME submission arriving
 * in the same instant could both write; lead.js sends each submission once, so this is accepted and
 * a reviewer sees the twin in the Intake Queue (same submission_id) and dismisses it.
 */
import { DEFAULT_REVIEWER, publicId, readGiveTake, s, truthy } from '../../../_shared/community';
import { append, doorGate, intakeRow, json, prepare, retentionQuietly, rows, storeUnavailable, tracked, type CommunityEnv } from '../../../_shared/communityStore';
import { SITE_FORM_SUBMISSION_ID_HEADER } from '../../../_shared/siteFormContact';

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
    const all = await rows(env, 'give_take');
    const seen = all.find((r) => s(r.record.submission_id) === submissionId);
    if (seen) return json({ ok: true, id: s(seen.record.public_id), result: 'duplicate_ignored' });
    const read = readGiveTake(payload, all.map((r) => r.record));
    if (!read.ok) return json({ ok: false, error_code: read.error_code }, { status: read.status });
    const now = new Date().toISOString();
    const test = payload.test === true || truthy(payload.test);
    const newsletter = s(payload.newsletter) === 'yes' ? 'yes' : 'no';
    const id = publicId();
    const gtId = `gt_${Date.now()}_${crypto.randomUUID().slice(0, 8)}`;
    const intakeId = `intake_${Date.now()}_${crypto.randomUUID().slice(0, 8)}`;
    const ask = read.kind === 'offer' ? all.find((r) => s(r.record.public_id) === read.ask_public_id)?.record : undefined;
    await append(env, 'give_take', {
      gt_id: gtId, created_at: s(payload.submitted_at) || now, updated_at: now, kind: read.kind, public_id: id, ask_public_id: read.ask_public_id,
      status: 'waiting', name: read.name, email: read.email, words: read.words, public_words: '', help_kind: read.help_kind,
      share_consent_at: read.kind === 'offer' ? s(payload.share_consent_at) : '', newsletter, email_confirmed_at: s(payload.email_confirmed_at),
      reviewer: s(ask?.reviewer) || DEFAULT_REVIEWER, intake_id: intakeId, host: s(payload.host), submission_id: submissionId, test: test ? 'true' : ''
    });
    await append(env, 'intake_queue', intakeRow({
      intakeId, now, source: 'give_and_take', captureType: read.kind === 'ask' ? 'give_take_ask' : 'give_take_offer',
      subject: read.kind === 'ask' ? 'Give & Take: a new ask (review it in Give & Take)' : 'Give & Take: an offer to help (private; review it in Give & Take)',
      trigger: `give_and_take:${read.kind}`, name: read.name, email: read.email, test, newsletter,
      lines: [read.kind === 'ask' ? 'Give & Take ask' : `Give & Take offer on ask ${read.ask_public_id}`, `Name: ${read.name}`, `Email: ${read.email}`, read.help_kind ? `Kind of help: ${read.help_kind}` : '', `Words: ${read.words}`].filter(Boolean)
    }));
    return json({ ok: true, id });
  } catch (error) {
    return storeUnavailable(error, env);
  }
}

export async function onRequest() {
  return json({ ok: false, error_code: 'method_not_allowed' }, { status: 405 });
}
