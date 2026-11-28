/**
 * GET /api/intake/give-take/board — { ok, asks: [{ id, ask, help, approved }] }
 * Approved asks, approved words only: never a name, an email, an offer or a reviewer. TEST asks
 * appear only when this Network OS is a branch preview, never on production.
 */
import { boardRows, isPreviewHost } from '../../../_shared/community';
import { doorGate, json, prepare, rows, storeUnavailable, type CommunityEnv } from '../../../_shared/communityStore';

export async function onRequestGet({ request, env }: { request: Request; env: CommunityEnv }) {
  const refused = doorGate(request, env);
  if (refused) return refused;
  try {
    await prepare(env);
    const all = (await rows(env, 'give_take')).map((r) => r.record);
    return json({ ok: true, asks: boardRows(all, isPreviewHost(new URL(request.url).hostname)) }, { headers: { 'cache-control': 'no-store' } });
  } catch (error) {
    return storeUnavailable(error);
  }
}
