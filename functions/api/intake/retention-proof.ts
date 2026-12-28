/**
 * POST /api/intake/retention-proof — prove the 24-month and 12-month deletions on THIS sheet.
 *
 * Scooter, 1 Dec 2026: run "the 24-month and 12-month deletions" in the end-to-end test on the live
 * systems, and "include the 24-month sentence once you confirm that deletion is live and tested".
 * Writes TEST records dated just past each line and just short of it (retentionProofRecords in
 * community.ts), runs the real retention rules (runRetention, forced), reads the sheet again, and
 * answers which went and which stayed. Then removes every record it wrote and checks they are gone.
 * Behind the shared door secret; run by `npm run community:retention-proof`, never by the site.
 * Running the rules also deletes any REAL record already past its date: that is the rule itself.
 */
import { retentionProofRecords, s } from '../../_shared/community';
import { append, deleteRecords, doorGate, json, prepare, rows, runRetention, storeUnavailable, tracked, type CommunityEnv } from '../../_shared/communityStore';

export async function onRequestPost({ request, env: bound }: { request: Request; env: CommunityEnv }) {
  const refused = doorGate(request, bound);
  if (refused) return refused;
  const env = tracked(bound);
  const now = new Date().toISOString();
  const runId = `wpno-retention-${Date.now()}`;
  const plan = retentionProofRecords(now, runId);
  const written = { forms: plan.forms.map((f) => s(f.form_id)), form_responses: plan.responses.map((r) => s(r.response_id)), give_take: plan.giveTake.map((g) => s(g.gt_id)) };
  try {
    await prepare(env);
    for (const form of plan.forms) await append(env, 'forms', form);
    for (const response of plan.responses) await append(env, 'form_responses', response);
    for (const row of plan.giveTake) await append(env, 'give_take', row);
    const retention = await runRetention(env, { force: true, now });
    const [responses, giveTake] = await Promise.all([rows(env, 'form_responses'), rows(env, 'give_take')]);
    const has = (list: typeof responses, key: string, id: string) => list.some((r) => s(r.record[key]) === id);
    const checks = [
      { check: 'an answer on a form closed 24 months and a day ago is deleted', pass: plan.expectGone.form_responses.every((id) => !has(responses, 'response_id', id)) },
      { check: 'an answer on a form closed 23 months ago is kept', pass: plan.expectKept.form_responses.every((id) => has(responses, 'response_id', id)) },
      { check: 'an ask that ended 12 months and a day ago is deleted, with its offer', pass: plan.expectGone.give_take.every((id) => !has(giveTake, 'gt_id', id)) },
      { check: 'an ask that ended 11 months ago is kept', pass: plan.expectKept.give_take.every((id) => has(giveTake, 'gt_id', id)) }
    ];
    await deleteRecords(env, { responseIds: written.form_responses, gtIds: written.give_take, formIds: written.forms });
    const [f2, r2, g2] = await Promise.all([rows(env, 'forms'), rows(env, 'form_responses'), rows(env, 'give_take')]);
    const leftover = written.forms.filter((id) => has(f2, 'form_id', id)).length + written.form_responses.filter((id) => has(r2, 'response_id', id)).length + written.give_take.filter((id) => has(g2, 'gt_id', id)).length;
    checks.push({ check: 'every TEST record the proof wrote is removed again', pass: leftover === 0 });
    const ok = checks.every((c) => c.pass);
    console.log('community retention proof', JSON.stringify({ runId, ok, checks }));
    return json({ ok, run_id: runId, checks, retention }, { status: ok ? 200 : 500 });
  } catch (error) {
    // Best effort: never leave proof records behind on a failure part way.
    await deleteRecords(env, { responseIds: written.form_responses, gtIds: written.give_take, formIds: written.forms }).catch(() => {});
    return storeUnavailable(error, env);
  }
}

export async function onRequest() {
  return json({ ok: false, error_code: 'method_not_allowed' }, { status: 405 });
}
