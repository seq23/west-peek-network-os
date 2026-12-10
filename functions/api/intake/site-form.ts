/**
 * POST /api/intake/site-form — the sheet door for every West Peek website form.
 *
 * Sibling of `pitch-lab.ts`. Called server-to-server by
 * `functions/api/lead.js` in join-west-peek-main, once per submission, after
 * that handler has validated the fields and cleared the honeypot. See
 * `functions/_shared/siteFormIntake.ts` for why this one writes `contacts`
 * directly where Pitch Lab writes `intake_queue`.
 *
 * Order (9 Dec 2026): the contact first, the replay guard after. Until then the
 * guard row was written first and the contact second, after reading every cell
 * of `contacts`; lead.js gave up at 5 s, the request was cancelled between the
 * two writes, and 79 of 141 submissions in 30 days left a guard row and no
 * contact, after which a retry was answered "duplicate_ignored" with nothing
 * saved. Now:
 *  - the writes run under waitUntil, so a caller that hangs up does not cancel
 *    them;
 *  - only the columns that decide a match are read (never A:ZZ);
 *  - a guard row whose contact is missing is healed by writing the contact;
 *  - the upsert is keyed on email, so a retry that arrives before the guard
 *    row exists updates the same contact rather than adding a second.
 */

import { json } from '../../_shared/json';
import { clearMemberCountCache } from '../../_shared/memberCountCache';
import { appendRecord, readTabColumns, sheetsUnavailable } from '../../_shared/sheets';
import {
  PROOF_RUN_ID_PATTERN,
  SITE_FORM_PROVIDER,
  SITE_FORM_SUBMISSION_ID_HEADER,
  checkSiteFormSecret,
  findSiteFormContact,
  readProofContext,
  submissionHash,
  type ProofContext,
  text,
  upsertSiteFormContact,
  validateSiteFormPayload,
  type SiteFormIntakeEnv
} from '../../_shared/siteFormIntake';

type SiteFormContext = { request: Request; env: SiteFormIntakeEnv; waitUntil?: (promise: Promise<unknown>) => void };

export async function onRequestPost({ request, env, waitUntil }: SiteFormContext) {
  const gate = checkSiteFormSecret(request.headers, env);
  if (!gate.ok) return json({ ok: false, error_code: gate.error_code, message: gate.message }, { status: gate.status });

  const bodyText = await request.text();
  let payload: Record<string, unknown>;
  try {
    payload = JSON.parse(bodyText) as Record<string, unknown>;
  } catch {
    return json({ ok: false, error_code: 'INVALID_JSON', message: 'Request body must be valid JSON.' }, { status: 400 });
  }

  if (!text(payload.submission_id)) {
    const headerId = text(request.headers.get(SITE_FORM_SUBMISSION_ID_HEADER));
    if (headerId) payload.submission_id = headerId;
  }

  const validation = validateSiteFormPayload(payload);
  if (!validation.ok) return json({ ok: false, error_code: 'VALIDATION_FAILED', errors: validation.errors }, { status: 400 });

  // A proof submission must be removable by the existing cleanup path or it is
  // litter in the fund's real relationship database. Refuse it, do not write it.
  const proof = readProofContext(request.headers);
  if (proof.isProof && (!PROOF_RUN_ID_PATTERN.test(proof.runId) || !proof.testId)) {
    return json({
      ok: false,
      error_code: 'PROOF_FIXTURE_NOT_CLEANABLE',
      message: 'A proof submission needs an admitted x-west-peek-proof-run-id and a non-empty x-west-peek-proof-test-id, or the cleanup path cannot select the row again.'
    }, { status: 400 });
  }

  const submissionId = text(payload.submission_id);
  const email = text(payload.email).toLowerCase();

  // The sheet writes finish even when the caller stops waiting.
  const work = save(env, request, payload, proof, submissionId, email);
  if (typeof waitUntil === 'function') waitUntil(work.catch(() => undefined));
  return work;
}

async function save(env: SiteFormIntakeEnv, request: Request, payload: Record<string, unknown>, proof: ProofContext, submissionId: string, email: string) {
  try {
    const guardHash = await submissionHash(submissionId);
    const guardRows = await readTabColumns(env, 'provider_replay_guard', ['provider', 'signature_hash']);
    const alreadySeen = guardRows.some(({ record }) => record.provider === SITE_FORM_PROVIDER && record.signature_hash === guardHash);

    if (alreadySeen) {
      const existing = await findSiteFormContact(env, email, proof);
      if (existing) {
        return json({ ok: true, contact_id: existing.record.contact_id || '', result: 'duplicate_ignored', submission_id: submissionId });
      }
      // A guard row with no contact: the write was cut off. Save the contact now.
      console.error('site-form guard row without its contact; writing the contact', JSON.stringify({ submission_id: submissionId }));
    }

    const written = await upsertSiteFormContact(env, payload, proof);
    if (written.result === 'created' && !proof.isProof) clearMemberCountCache(env.GOOGLE_SHEET_ID);

    // The contact is saved; the guard only stops a retry from writing again, and the email-keyed
    // upsert already does that. A guard that fails to write is logged, never a failed submission.
    let guard: 'recorded' | 'already' | 'not_recorded' = alreadySeen ? 'already' : 'recorded';
    if (!alreadySeen) {
      try {
        await appendRecord(env, 'provider_replay_guard', {
          replay_id: `replay_siteform_${Date.now()}_${crypto.randomUUID().slice(0, 8)}`,
          created_at: new Date().toISOString(),
          provider: SITE_FORM_PROVIDER,
          signature_hash: guardHash,
          submitted_at: new Date().toISOString(),
          source_ip: request.headers.get('cf-connecting-ip') || '',
          status: 'accepted',
          proof_run_id: proof.isProof ? proof.runId : '',
          proof_test_id: proof.isProof ? proof.testId : '',
          proof_fixture: proof.isProof ? 'true' : '',
          proof_status: proof.isProof ? 'active' : '',
          proof_created_at: proof.isProof ? new Date().toISOString() : ''
        });
      } catch (error) {
        guard = 'not_recorded';
        console.error('site-form guard row not written (contact saved)', JSON.stringify({ submission_id: submissionId, error: error instanceof Error ? error.message.slice(0, 200) : 'unknown' }));
      }
    }

    return json({
      ok: true,
      contact_id: written.contact_id,
      result: alreadySeen ? 'healed' : written.result,
      submission_id: submissionId,
      guard,
      proof_fixture: proof.isProof
    });
  } catch (error) {
    return sheetsUnavailable(error);
  }
}

export async function onRequest() {
  return json({ ok: false, error_code: 'METHOD_NOT_ALLOWED', message: 'Use POST.' }, { status: 405 });
}
