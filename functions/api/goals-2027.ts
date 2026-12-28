/**
 * The "2027 Goals" view (signed-in partners only).
 *   GET  ->  { ok, goals: [...], offers: [...] }   everyone who submitted and every offer of help, newest first
 *   POST { offer_id, matched: true | false }       the partner's own Matched mark on one offer
 *   POST { goal_id, wall_status: "shown" | "hidden" }   put a goal on the public wall or take it off
 */
import { s, truthy } from '../_shared/community';
import { json, operator, rows, storeUnavailable, type CommunityEnv } from '../_shared/communityStore';
import { labels, offerForPartner, OFFERS_TAB, setMatched, WANTS } from '../_shared/goalOffers';
import { ACTIONS_TAB, byGoal, GOAL_EXTRAS_TAB, GOALS_TAB, NEEDS_TAB, onePerGoal, prepareGoals, setWallStatus, typedGoals, WANTS_TAB, wallLabel, withMarks } from '../_shared/goals';

export async function onRequestGet({ request, env }: { request: Request; env: CommunityEnv }) {
  const user = await operator(request, env);
  if (user instanceof Response) return user;
  try {
    await prepareGoals(env);
    const extras = byGoal((await rows(env, GOAL_EXTRAS_TAB)).map((r) => r.record));
    const answers = byGoal((await rows(env, WANTS_TAB)).map((r) => r.record));
    const needs = byGoal((await rows(env, NEEDS_TAB)).map((r) => r.record));
    const actions = (await rows(env, ACTIONS_TAB)).map((r) => r.record);
    const offers = withMarks((await rows(env, OFFERS_TAB)).map((r) => r.record), actions);
    const sheet = (await rows(env, GOALS_TAB)).map((r) => r.record);
    const records = onePerGoal(sheet, actions);
    const byId = new Map(records.map((r) => [s(r.goal_id), r]));
    const goals = records.map((record) => {
      const id = s(record.goal_id);
      const { offer_help = '', work = '', linkedin = '', instagram = '', website = '' } = extras.get(id) || {};
      const { wants = '', ways = '', next_step = '', pain_point = '', industry = '' } = answers.get(id) || {};
      const matched = offers.some((o) => s(o.goal_id) === id && truthy(o.matched));
      return { ...record, need: s(needs.get(id)?.need), offer_help, work, linkedin, instagram, website, next_step, pain_point, industry, wants: labels(wants, WANTS), matched, label: wallLabel(record) };
    }).reverse();
    // Rows typed by hand have no goal_id: listed first, so a partner sees them.
    const typed = (await typedGoals(sheet, actions)).map((record) => ({ ...record, need: '', offer_help: '', wants: [], matched: false, label: '' })).reverse();
    return json({ ok: true, goals: [...typed, ...goals], offers: offers.map((o) => offerForPartner(o, byId.get(s(o.goal_id)), answers.get(s(o.helper_goal_id)), needs.get(s(o.goal_id)))).reverse() });
  } catch (error) {
    return storeUnavailable(error);
  }
}

export async function onRequestPost({ request, env }: { request: Request; env: CommunityEnv }) {
  const user = await operator(request, env);
  if (user instanceof Response) return user;
  let body: Record<string, unknown>;
  try { body = await request.json() as Record<string, unknown>; } catch { return json({ ok: false, error: 'Nothing was changed.' }, { status: 400 }); }
  try {
    if (body?.offer_id !== undefined) {
      if (typeof body.matched !== 'boolean') return json({ ok: false, error: 'Nothing was changed.' }, { status: 400 });
      if (!await setMatched(env, user.email, s(body.offer_id), body.matched)) return json({ ok: false, error: 'That offer is no longer there. Reload the list.' }, { status: 404 });
      return json({ ok: true, message: body.matched ? 'Marked Matched. Their card on the wall says so.' : 'Matched mark removed.' });
    }
    const status = s(body?.wall_status);
    if (status !== 'shown' && status !== 'hidden') return json({ ok: false, error: 'Choose show or hide.' }, { status: 400 });
    const done = await setWallStatus(env, s(body.goal_id), status, user.email);
    if (done === 'gone') return json({ ok: false, error: 'That goal is no longer there. Reload the list.' }, { status: 404 });
    if (done === 'unconfirmed') return json({ ok: false, error: 'That change could not be confirmed. Check this goal in the list and try again.', error_code: 'WALL_UNCONFIRMED' }, { status: 409 });
    return json({ ok: true, wall_status: status });
  } catch (error) {
    return storeUnavailable(error);
  }
}

export async function onRequest() {
  return json({ ok: false, error: 'method_not_allowed' }, { status: 405 });
}
