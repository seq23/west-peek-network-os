/**
 * The "2027 Goals" view (signed-in partners only).
 *   GET  ->  { ok, goals: [...] }   everyone who submitted, newest first
 *   POST { goal_id, wall_status: "shown" | "hidden" }   put a goal on the public wall or take it off
 */
import { s } from '../_shared/community';
import { json, operator, rows, storeUnavailable, type CommunityEnv } from '../_shared/communityStore';
import { GOAL_EXTRAS_TAB, GOALS_TAB, prepareGoals, setWallStatus, wallLabel } from '../_shared/goals';

export async function onRequestGet({ request, env }: { request: Request; env: CommunityEnv }) {
  const user = await operator(request, env);
  if (user instanceof Response) return user;
  try {
    await prepareGoals(env);
    const extras = new Map((await rows(env, GOAL_EXTRAS_TAB)).map((r) => [s(r.record.goal_id), r.record]));
    const goals = (await rows(env, GOALS_TAB)).map((r) => {
      const { offer_help = '', work = '', linkedin = '', instagram = '', website = '' } = extras.get(s(r.record.goal_id)) || {};
      return { ...r.record, offer_help, work, linkedin, instagram, website, label: wallLabel(r.record) };
    }).reverse();
    return json({ ok: true, goals });
  } catch (error) {
    return storeUnavailable(error);
  }
}

export async function onRequestPost({ request, env }: { request: Request; env: CommunityEnv }) {
  const user = await operator(request, env);
  if (user instanceof Response) return user;
  let body: Record<string, unknown>;
  try { body = await request.json() as Record<string, unknown>; } catch { return json({ ok: false, error: 'Nothing was changed.' }, { status: 400 }); }
  const status = s(body?.wall_status);
  if (status !== 'shown' && status !== 'hidden') return json({ ok: false, error: 'Choose show or hide.' }, { status: 400 });
  try {
    if (!await setWallStatus(env, s(body.goal_id), status)) return json({ ok: false, error: 'That goal is no longer there. Reload the list.' }, { status: 404 });
    return json({ ok: true, wall_status: status });
  } catch (error) {
    return storeUnavailable(error);
  }
}

export async function onRequest() {
  return json({ ok: false, error: 'method_not_allowed' }, { status: 405 });
}
