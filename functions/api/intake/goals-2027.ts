/**
 * The joinwestpeek.com/nye door (server to server, shared secret, no session).
 *   GET  [?include_test=1]  ->  { ok, count, helping: true,
 *                                 goals: [{ goal_id, goal, label, need?, open_to_intros, matched }] }   the public wall (need: open goals only)
 *   POST { submission_id, host, name, email, city, describe, goal, need, intro_opt_in,
 *          offer_help, wall_status, test }  ->  { ok, card: { goal_id, goal, label }, wall_status }
 *   POST { kind: 'details', submission_id, email, next_step, pain_point, industry, work, linkedin, instagram, website }  ->  { ok }
 *   POST { kind: 'wants', submission_id, email, wants: [], ways: [] }  ->  { ok }
 *   POST { kind: 'offer', submission_id, host, goal_id, ref, email, test }  ->  { ok }   one tap; the helper is the goal `ref` names
 * The POST saves the guest as a community member with the goal on that record (_shared/goals.ts);
 * the rest is _shared/goalOffers.ts. A failed save is a 503 and never "ok". Nothing here sends email.
 */
import { s } from '../../_shared/community';
import { doorGate, json, storeUnavailable, tracked, type CommunityEnv } from '../../_shared/communityStore';
import { OFFERS_TAB, saveOffer, saveWants } from '../../_shared/goalOffers';
import { ACTIONS_TAB, GOALS_TAB, NEED_TOLD_TAB, NEEDS_TAB, readGoalTabs, saveGoal, saveGoalDetails, wallView } from '../../_shared/goals';
import { SITE_FORM_SUBMISSION_ID_HEADER } from '../../_shared/siteFormContact';

export async function onRequestPost({ request, env: bound }: { request: Request; env: CommunityEnv }) {
  const refused = doorGate(request, bound);
  if (refused) return refused;
  const env = tracked(bound);
  let payload: Record<string, unknown>;
  try { payload = await request.json() as Record<string, unknown>; } catch { return json({ ok: false, error_code: 'invalid_json' }, { status: 400 }); }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return json({ ok: false, error_code: 'invalid_json' }, { status: 400 });
  const submissionId = s(payload.submission_id) || s(request.headers.get(SITE_FORM_SUBMISSION_ID_HEADER));
  if (!submissionId) return json({ ok: false, error_code: 'missing_submission_id' }, { status: 400 });
  try {
    const kinds: Record<string, () => Promise<{ ok: true; result: string } | { ok: false; status: number; error_code: string }>> = {
      details: () => saveGoalDetails(env, payload, submissionId),
      wants: () => saveWants(env, payload, submissionId),
      offer: () => saveOffer(env, payload, submissionId)
    };
    const kind = s(payload.kind);
    if (kind) {
      if (!Object.hasOwn(kinds, kind)) return json({ ok: false, error_code: 'unknown_kind' }, { status: 400 });
      const done = await kinds[kind]();
      if (!done.ok) return json({ ok: false, error_code: done.error_code }, { status: done.status });
      return json({ ok: true, result: done.result });
    }
    const saved = await saveGoal(env, payload, submissionId);
    if (!saved.ok) return json({ ok: false, error_code: saved.error_code }, { status: saved.status });
    return json({ ok: true, result: saved.result, card: saved.card, wall_status: saved.wall_status });
  } catch (error) {
    return storeUnavailable(error, env);
  }
}

export async function onRequestGet({ request, env }: { request: Request; env: CommunityEnv }) {
  const refused = doorGate(request, env);
  if (refused) return refused;
  try {
    // A wall that cannot read its hides answers "could not be read", never an unfiltered list.
    const tabs = await readGoalTabs(env, [GOALS_TAB, OFFERS_TAB, NEEDS_TAB, NEED_TOLD_TAB, ACTIONS_TAB]);
    const [records, offers, needs, told, actions] = [GOALS_TAB, OFFERS_TAB, NEEDS_TAB, NEED_TOLD_TAB, ACTIONS_TAB].map((tab) => tabs[tab as keyof typeof tabs].map((r) => r.record));
    return json({ ok: true, ...wallView(records, actions, new URL(request.url).searchParams.get('include_test') === '1', offers, needs, told) });
  } catch (error) {
    return storeUnavailable(error);
  }
}

export async function onRequest() {
  return json({ ok: false, error_code: 'method_not_allowed' }, { status: 405 });
}
