/**
 * GET /api/intake/give-take/board — { ok, asks: [{ id, ask, help, approved }] }
 * Approved asks, approved words only: never a name, an email, an offer or a reviewer. TEST asks
 * appear on a branch preview, or when the caller asks with ?include_test=1 (only a joinwestpeek.com
 * preview does: the fake-entry run). The production site never asks, so its board has no TEST ask.
 */
import { boardIncludesTest, boardRows } from '../../../_shared/community';
import { doorGate, json, prepare, retentionQuietly, rows, storeUnavailable, type CommunityEnv } from '../../../_shared/communityStore';

export async function onRequestGet({ request, env }: { request: Request; env: CommunityEnv }) {
  const refused = doorGate(request, env);
  if (refused) return refused;
  try {
    await prepare(env);
    await retentionQuietly(env);
    const all = (await rows(env, 'give_take')).map((r) => r.record);
    return json({ ok: true, asks: boardRows(all, boardIncludesTest(new URL(request.url))) }, { headers: { 'cache-control': 'no-store' } });
  } catch (error) {
    return storeUnavailable(error);
  }
}
