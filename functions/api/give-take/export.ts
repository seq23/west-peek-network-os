/** GET /api/give-take/export?kind=ask|offer|all  "Export: let me export the gives and the asks at any time." CSV, formula-safe. */
import { giveTakeCsv } from '../../_shared/community';
import { csvResponse, json, operator, prepare, rows, storeUnavailable, type CommunityEnv } from '../../_shared/communityStore';

export async function onRequestGet({ request, env }: { request: Request; env: CommunityEnv }) {
  const user = await operator(request, env);
  if (user instanceof Response) return user;
  const kind = new URL(request.url).searchParams.get('kind') || 'all';
  if (kind !== 'ask' && kind !== 'offer' && kind !== 'all') return json({ ok: false, error: 'kind must be ask, offer or all.' }, { status: 400 });
  try {
    await prepare(env);
    const all = (await rows(env, 'give_take')).map((r) => r.record);
    const label = kind === 'ask' ? 'asks' : kind === 'offer' ? 'gives' : 'asks-and-gives';
    return csvResponse(`give-and-take-${label}-${new Date().toISOString().slice(0, 10)}.csv`, giveTakeCsv(all, kind));
  } catch (error) {
    return storeUnavailable(error);
  }
}
