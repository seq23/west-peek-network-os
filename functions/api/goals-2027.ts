/**
 * The "2027 Goals" view (signed-in partners only).
 *   GET  ->  { ok, goals: [...], offers: [...] }   everyone who submitted and every offer of help, newest first
 *   POST { offer_id, action: "approve" | "decline" | "send" | "matched" }   one offer (_shared/goalOffers.ts)
 *   POST { goal_id, wall_status: "shown" | "hidden" }   put a goal on the public wall or take it off
 */
import { s } from '../_shared/community';
import { json, operator, rows, storeUnavailable, type CommunityEnv } from '../_shared/communityStore';
import { actOnOffer, offerForPartner, OFFER_ACTIONS, OFFERS_TAB, WANTS, WANTS_TAB, type OfferAction, type OfferEnv } from '../_shared/goalOffers';
import { GOAL_EXTRAS_TAB, GOALS_TAB, prepareGoals, setWallStatus, wallLabel } from '../_shared/goals';

export async function onRequestGet({ request, env }: { request: Request; env: CommunityEnv }) {
  const user = await operator(request, env);
  if (user instanceof Response) return user;
  try {
    await prepareGoals(env);
    const extras = new Map((await rows(env, GOAL_EXTRAS_TAB)).map((r) => [s(r.record.goal_id), r.record]));
    const wanted = new Map((await rows(env, WANTS_TAB)).map((r) => [s(r.record.goal_id), r.record]));
    const offers = (await rows(env, OFFERS_TAB)).map((r) => r.record);
    const records = (await rows(env, GOALS_TAB)).map((r) => r.record);
    const byId = new Map(records.map((r) => [s(r.goal_id), r]));
    const goals = records.map((record) => {
      const id = s(record.goal_id);
      const { offer_help = '', work = '', linkedin = '', instagram = '', website = '' } = extras.get(id) || {};
      const wants = s(wanted.get(id)?.wants).split(',').filter((key) => WANTS[key]).map((key) => WANTS[key]);
      const matched = offers.some((o) => s(o.goal_id) === id && s(o.matched) === 'yes');
      return { ...record, offer_help, work, linkedin, instagram, website, wants, topic: s(wanted.get(id)?.topic), matched, label: wallLabel(record) };
    }).reverse();
    return json({ ok: true, goals, offers: offers.map((o) => offerForPartner(o, byId.get(s(o.goal_id)), user.email)).reverse() });
  } catch (error) {
    return storeUnavailable(error);
  }
}

export async function onRequestPost({ request, env }: { request: Request; env: OfferEnv }) {
  const user = await operator(request, env);
  if (user instanceof Response) return user;
  let body: Record<string, unknown>;
  try { body = await request.json() as Record<string, unknown>; } catch { return json({ ok: false, error: 'Nothing was changed.' }, { status: 400 }); }
  const action = s(body?.action) as OfferAction;
  if (action) {
    if (!OFFER_ACTIONS.includes(action)) return json({ ok: false, error: 'Nothing was changed.' }, { status: 400 });
    try {
      const done = await actOnOffer(env, user.email, s(body.offer_id), action);
      if (!done.ok) return json({ ok: false, error: done.error }, { status: done.status });
      return json({ ok: true, message: done.message });
    } catch (error) {
      return storeUnavailable(error);
    }
  }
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
