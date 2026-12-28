/**
 * The "2027 Goals" view (signed-in partners only).
 *   GET  ->  { ok, goals: [...], offers: [...] }   everyone who submitted and every offer of help, newest first
 *   POST { offer_id, matched: true | false }       the partner's own Matched mark on one offer
 *   POST { goal_id, wall_status: "shown" | "hidden" }   put a goal on the public wall or take it off
 */
import { s, truthy } from '../_shared/community';
import { json, operator, storeUnavailable, tracked, type CommunityEnv } from '../_shared/communityStore';
import { batchReadPhysicalRows } from '../_shared/sheets';
import { labels, offerForPartner, OFFERS_TAB, setMatched, WANTS } from '../_shared/goalOffers';
import { ACTIONS_TAB, byGoal, GOAL_EXTRAS_TAB, GOALS_TAB, NEEDS_TAB, onePerGoal, prepareGoals, setWallStatus, typedGoals, WANTS_TAB, wallLabel, withMarks } from '../_shared/goals';

export async function onRequestGet({ request, env }: { request: Request; env: CommunityEnv }) {
  const user = await operator(request, env);
  if (user instanceof Response) return user;
  try {
    await prepareGoals(env);
    // One read for all six: every press on this page reloads the list, out of the guests' 60 reads a minute.
    const tabs = await batchReadPhysicalRows(env, [GOAL_EXTRAS_TAB, WANTS_TAB, NEEDS_TAB, ACTIONS_TAB, OFFERS_TAB, GOALS_TAB]);
    const records = (tab: keyof typeof tabs) => tabs[tab].map((r) => r.record);
    const extras = byGoal(records(GOAL_EXTRAS_TAB));
    const answers = byGoal(records(WANTS_TAB));
    const needs = byGoal(records(NEEDS_TAB));
    const actions = records(ACTIONS_TAB);
    const offers = withMarks(records(OFFERS_TAB), actions);
    const sheet = records(GOALS_TAB);
    const listed = onePerGoal(sheet, actions);
    const byId = new Map(listed.map((r) => [s(r.goal_id), r]));
    const goals = listed.map((record) => {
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

export async function onRequestPost({ request, env: bound }: { request: Request; env: CommunityEnv }) {
  const user = await operator(request, bound);
  if (user instanceof Response) return user;
  const env = tracked(bound);
  let body: Record<string, unknown>;
  try { body = await request.json() as Record<string, unknown>; } catch { return json({ ok: false, error: 'Nothing was changed.' }, { status: 400 }); }
  try {
    if (body?.offer_id !== undefined) {
      if (typeof body.matched !== 'boolean') return json({ ok: false, error: 'Nothing was changed.' }, { status: 400 });
      const marked = await setMatched(env, user.email, s(body.offer_id), body.matched);
      if (marked === 'gone') return json({ ok: false, error: 'That offer is no longer there. Reload the list.' }, { status: 404 });
      if (marked === 'unconfirmed') return json({ ok: false, error: 'That mark could not be confirmed. Check this offer in the list and try again.', error_code: 'MATCH_UNCONFIRMED' }, { status: 409 });
      return json({ ok: true, message: body.matched ? 'Marked Matched. Their card on the wall says so.' : 'Matched mark removed.' });
    }
    const status = s(body?.wall_status);
    if (status !== 'shown' && status !== 'hidden') return json({ ok: false, error: 'Choose show or hide.' }, { status: 400 });
    const done = await setWallStatus(env, s(body.goal_id), status, user.email);
    if (done === 'gone') return json({ ok: false, error: 'That goal is no longer there. Reload the list.' }, { status: 404 });
    if (done === 'unconfirmed') return json({ ok: false, error: 'That change could not be confirmed. Check this goal in the list and try again.', error_code: 'WALL_UNCONFIRMED' }, { status: 409 });
    return json({ ok: true, wall_status: status });
  } catch (error) {
    return storeUnavailable(error, env);
  }
}

export async function onRequest() {
  return json({ ok: false, error: 'method_not_allowed' }, { status: 405 });
}
