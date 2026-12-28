/**
 * POST /api/intake/test-entries — clear named test entries (Scooter, 1 Dec 2026: "with the publish,
 * clear every test entry: the TEST sign-up under my name from Saturday, and Sunday's 'Test Company'
 * entries ... They should not be in the network list, Network OS or any form answers. Confirm when
 * they're gone.")
 *
 *   { targets: [{ email | name, from, to }], include_flagged_test, apply, confirm }
 *   -> dry run (default): { ok, dry_run: true, clear: [...], kept: [...] }
 *   -> apply (confirm "DELETE TEST ENTRIES"): { ok, deleted, verified_gone, clear, kept }
 *
 * Behind the same shared secret as every joinwestpeek.com door; run by
 * `npm run community:clear-test-entries` (scripts/community/door-ops.mjs), never by the site. What is
 * cleared is decided by matchNamedTestEntries (community.ts): that person, made on those days, AND
 * marked as a test. Rows are reported with a masked address. After deleting, the four tabs are read
 * again and the answer says whether every cleared row is really gone.
 */
import { matchNamedTestEntries, parseTestTargets, type TestMatch } from '../../_shared/community';
import { deleteRecords, doorGate, json, prepare, rows, storeUnavailable, tracked, type CommunityEnv } from '../../_shared/communityStore';
import { clearMemberCountCache } from '../../_shared/memberCountCache';

export const CONFIRM_WORDS = 'DELETE TEST ENTRIES';

async function readAll(env: CommunityEnv) {
  const [contacts, intake_queue, form_responses, give_take] = await Promise.all([rows(env, 'contacts'), rows(env, 'intake_queue'), rows(env, 'form_responses'), rows(env, 'give_take')]);
  const rec = (list: Array<{ record: Record<string, unknown> }>) => list.map((r) => r.record);
  return { contacts: rec(contacts), intake_queue: rec(intake_queue), form_responses: rec(form_responses), give_take: rec(give_take) };
}

const ids = (list: TestMatch[], tab: TestMatch['tab']) => list.filter((m) => m.tab === tab).map((m) => m.id);

export async function onRequestPost({ request, env: bound }: { request: Request; env: CommunityEnv }) {
  const refused = doorGate(request, bound);
  if (refused) return refused;
  const env = tracked(bound);
  let body: Record<string, unknown>;
  try { body = await request.json() as Record<string, unknown>; } catch { return json({ ok: false, error_code: 'invalid_json' }, { status: 400 }); }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return json({ ok: false, error_code: 'invalid_json' }, { status: 400 });
  const { targets, errors } = parseTestTargets(body.targets);
  if (errors.length) return json({ ok: false, error_code: 'bad_targets', errors }, { status: 400 });
  const apply = body.apply === true;
  if (apply && body.confirm !== CONFIRM_WORDS) return json({ ok: false, error_code: 'confirm_required', message: `Send confirm: "${CONFIRM_WORDS}" to delete.` }, { status: 400 });
  const includeFlagged = body.include_flagged_test === true;
  try {
    await prepare(env);
    const { clear, kept } = matchNamedTestEntries(await readAll(env), targets, { includeFlagged });
    if (!apply) return json({ ok: true, dry_run: true, clear, kept });
    const deleted = await deleteRecords(env, {
      contactIds: ids(clear, 'contacts'), intakeIds: ids(clear, 'intake_queue'),
      responseIds: ids(clear, 'form_responses'), gtIds: ids(clear, 'give_take')
    });
    if (deleted.contacts) clearMemberCountCache(env.GOOGLE_SHEET_ID);
    const after = await readAll(env);
    const still = clear.filter((m) => {
      const key = { contacts: 'contact_id', intake_queue: 'intake_id', form_responses: 'response_id', give_take: 'gt_id' }[m.tab];
      return after[m.tab].some((r) => String(r[key] ?? '').trim() === m.id);
    });
    console.log('community test entries cleared', JSON.stringify({ deleted, still: still.length }));
    return json({ ok: still.length === 0, dry_run: false, deleted, verified_gone: still.length === 0, still, clear, kept }, { status: still.length ? 500 : 200 });
  } catch (error) {
    return storeUnavailable(error, env);
  }
}

export async function onRequest() {
  return json({ ok: false, error_code: 'method_not_allowed' }, { status: 405 });
}
