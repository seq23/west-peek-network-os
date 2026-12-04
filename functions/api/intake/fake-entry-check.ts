/**
 * GET /api/intake/fake-entry-check?since=<ISO date> — the results of the fake-entry run Scooter asked
 * for before Give and Take opens (1 Dec 2026: "run the full end-to-end test with TEST entries on the
 * live systems (review queue, saving, the 6-digit code with a real email, export, the consent box ...)
 * and send me the results").
 *
 *   -> { ok, since, checks: [{ check, pass, detail }] }   ok only when every check passed
 *
 * Read only: it changes nothing and runs no retention. The checks are fakeEntryChecks (community.ts)
 * over the live tabs; details carry counts and ids, never a name or an address. Behind the same shared
 * secret as every joinwestpeek.com door; run by `npm run community:fake-entry-check`, never by a site.
 * `since` must be within the last 14 days (default: 3 days ago), so an old run never stands in.
 */
import { fakeEntryChecks } from '../../_shared/community';
import { doorGate, json, prepare, rows, storeUnavailable, type CommunityEnv } from '../../_shared/communityStore';

const DAY = 86400_000;

export async function onRequestGet({ request, env }: { request: Request; env: CommunityEnv }) {
  const refused = doorGate(request, env);
  if (refused) return refused;
  const raw = new URL(request.url).searchParams.get('since');
  const now = Date.now();
  const since = raw ? Date.parse(raw) : now - 3 * DAY;
  if (!Number.isFinite(since) || since > now || now - since > 14 * DAY) {
    return json({ ok: false, error_code: 'bad_since', message: 'since must be a date within the last 14 days.' }, { status: 400 });
  }
  const sinceIso = new Date(since).toISOString();
  try {
    await prepare(env);
    const [forms, form_responses, give_take, intake_queue] = await Promise.all([rows(env, 'forms'), rows(env, 'form_responses'), rows(env, 'give_take'), rows(env, 'intake_queue')]);
    const rec = (list: typeof forms) => list.map((r) => r.record);
    const checks = fakeEntryChecks({ forms: rec(forms), form_responses: rec(form_responses), give_take: rec(give_take), intake_queue: rec(intake_queue) }, sinceIso);
    const ok = checks.length > 0 && checks.every((c) => c.pass);
    console.log('community fake-entry check', JSON.stringify({ ok, since: sinceIso, failed: checks.filter((c) => !c.pass).map((c) => c.check) }));
    return json({ ok, since: sinceIso, checks }, { status: ok ? 200 : 422, headers: { 'cache-control': 'no-store' } });
  } catch (error) {
    return storeUnavailable(error);
  }
}

export async function onRequest() {
  return json({ ok: false, error_code: 'method_not_allowed' }, { status: 405 });
}
