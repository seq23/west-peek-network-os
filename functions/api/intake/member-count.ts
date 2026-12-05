/**
 * GET /api/intake/member-count — { ok, count }
 *
 * Scooter, 1 Dec 2026: "The Join button should read 'Join the other X community members' with a
 * live count that goes up every time someone joins. How many real members are in Network OS today?
 * Use the real number." joinwestpeek.com reads this server to server (join-west-peek-main
 * functions/_lib/network-os.mjs fetchMemberCount) with the shared door secret, and keeps it 60
 * seconds at its edge.
 *
 * The number is the network list (`contacts`), one per address, without archived or merged rows,
 * proof fixtures or test entries (memberCount in community.ts). Only the number leaves: never a
 * name, an address or a row. Kept 60 seconds per server and sheet, so a busy homepage reads the
 * sheet at most once a minute; a new member shows within a minute.
 */
import { memberCount } from '../../_shared/community';
import { doorGate, json, rows, storeUnavailable, type CommunityEnv } from '../../_shared/communityStore';
import { getCachedMemberCount, setCachedMemberCount } from '../../_shared/memberCountCache';

export async function onRequestGet({ request, env }: { request: Request; env: CommunityEnv }) {
  const refused = doorGate(request, env);
  if (refused) return refused;
  const hit = getCachedMemberCount(env.GOOGLE_SHEET_ID);
  if (hit !== null) return json({ ok: true, count: hit }, { headers: { 'cache-control': 'no-store' } });
  try {
    const count = memberCount((await rows(env, 'contacts')).map((r) => r.record));
    // An empty list is not a number to show on the homepage: the site keeps its plain label.
    if (count < 1) return json({ ok: false, error_code: 'no_members' }, { status: 503, headers: { 'cache-control': 'no-store' } });
    setCachedMemberCount(env.GOOGLE_SHEET_ID, count);
    return json({ ok: true, count }, { headers: { 'cache-control': 'no-store' } });
  } catch (error) {
    return storeUnavailable(error);
  }
}

export async function onRequest() {
  return json({ ok: false, error_code: 'method_not_allowed' }, { status: 405 });
}
