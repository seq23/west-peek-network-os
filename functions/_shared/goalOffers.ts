/**
 * /nye (Scooter, 25 Dec 2026, evening flow): the tap-only questions, the one-tap "I can help"
 * and his Matched mark. The doors are functions/api/intake/goals-2027.ts (server to server) and
 * functions/api/goals-2027.ts (sign-in).
 *
 * Nothing here sends any email or introduces anyone: an offer is a flagged row on the goals sheet and
 * the 2027 Goals screen, and the partner writes every introduction by hand.
 */
import { s, truthy } from './community';
import { append, type CommunityEnv } from './communityStore';
import { ACTIONS_TAB, GOALS_FORM, GOALS_TAB, NEEDS_TAB, onePerGoal, ownGoal, prepareGoals, readGoalTabs, saveGoalRow, WANTS_TAB, byGoal, lineAfter } from './goals';
import { batchReadPhysicalRows } from './sheets';
import { upsertSiteFormContact } from './siteFormIntake';

export const OFFERS_TAB = 'goals_2027_help_offers';
export const WANTS: Record<string, string> = { workshop: 'A workshop on it', mastermind: 'A mastermind group around it', dinner: 'A dinner with the right people', pitch: 'Pitching it at a competition' };
export const WAYS: Record<string, string> = { intro: 'Make an introduction', feedback: 'Give honest feedback', call: 'Share their experience on a call', advice: 'Offer advice' };

type Row = Record<string, unknown>;
type Refusal = { ok: false; status: number; error_code: string };
const refuse = (status: number, error_code: string): Refusal => ({ ok: false, status, error_code });

const picked = (value: unknown, choices: Record<string, string>) => Array.isArray(value) ? Object.keys(choices).filter((key) => value.includes(key)) : [];
export const labels = (keys: unknown, choices: Record<string, string>) => s(keys).split(',').filter((key) => choices[key]).map((key) => choices[key]);

/** Step one, tap only: what would help most with theirs, and how they could help someone else. */
export async function saveWants(env: CommunityEnv, payload: Row, submissionId: string) {
  const wants = picked(payload.wants, WANTS);
  const ways = picked(payload.ways, WAYS);
  if (!wants.length && !ways.length) return refuse(400, 'missing_wants');
  const tabs = await readGoalTabs(env, [GOALS_TAB, WANTS_TAB]);
  const goal = ownGoal(tabs[GOALS_TAB], payload.email, submissionId);
  if (!goal) return refuse(404, 'goal_not_found');
  await saveGoalRow(env, WANTS_TAB, s(goal.record.goal_id), { wants: wants.join(','), ways: ways.join(',') }, tabs[WANTS_TAB]);
  const test = truthy(goal.record.test);
  const { contacts } = await batchReadPhysicalRows(env, ['contacts']);
  await upsertSiteFormContact(env, {
    email: s(goal.record.email), name: s(goal.record.name), host: s(goal.record.host), form: GOALS_FORM, submission_id: submissionId,
    what_would_help: labels(wants.join(','), WANTS).join(', ') || undefined, how_they_can_help: labels(ways.join(','), WAYS).join(', ') || undefined
  }, { isProof: false, runId: '', testId: '' }, { newContactTags: [...(test ? ['TEST'] : []), 'no-intros'], onlyUpdateTagged: test ? 'TEST' : '', contacts });
  return { ok: true as const, result: 'wants_saved' };
}

/**
 * "I can help", one tap. The helper is whoever holds their own goal's reference AND email,
 * so their name, address and ways come from that record and nothing a caller types is carried.
 */
export async function saveOffer(env: CommunityEnv, payload: Row, submissionId: string) {
  // One read for all four. Trouble reading the need never loses the offer.
  const tabs = await readGoalTabs(env, [GOALS_TAB, OFFERS_TAB, WANTS_TAB, NEEDS_TAB, ACTIONS_TAB], [NEEDS_TAB]);
  const helper = ownGoal(tabs[GOALS_TAB], payload.email, s(payload.ref))?.record;
  if (!helper) return refuse(404, 'helper_not_found');
  const goalId = s(payload.goal_id);
  const goal = goalId ? onePerGoal(tabs[GOALS_TAB].map((r) => r.record), tabs[ACTIONS_TAB].map((r) => r.record)).find((r) => s(r.goal_id) === goalId) : undefined;
  if (!goal || s(goal.wall_status) !== 'shown') return refuse(404, 'goal_not_found');
  const email = s(helper.email).toLowerCase();
  // No offer on your own goal, and none on a goal whose sender did not tick introductions (Scooter, 28 Dec
  // 2026). The page shows no button on those; this is for whoever posts straight here. Blank reads as not ticked.
  if (s(goal.email).toLowerCase() === email || s(goal.intro_opt_in) !== 'yes') return refuse(409, 'not_open');
  const offers = tabs[OFFERS_TAB].map((r) => r.record);
  // A retry, or the same person tapping the same goal again, is one offer.
  if (offers.some((o) => s(o.submission_id) === submissionId || (s(o.goal_id) === goalId && s(o.helper_email).toLowerCase() === email))) {
    return { ok: true as const, result: 'duplicate_ignored' };
  }
  const answers = byGoal(tabs[WANTS_TAB].map((r) => r.record)).get(s(helper.goal_id));
  // What they said they need, so goal, need and helper sit on one row.
  const need = s(byGoal(tabs[NEEDS_TAB].map((r) => r.record)).get(goalId)?.need);
  const now = new Date().toISOString();
  await append(env, OFFERS_TAB, {
    offer_id: `offer_${Date.now()}_${crypto.randomUUID().slice(0, 8)}`, created_at: now, updated_at: now, submission_id: submissionId,
    goal_id: goalId, helper_goal_id: s(helper.goal_id), goal_owner_name: s(goal.name), goal: s(goal.goal), need,
    helper_name: s(helper.name), helper_email: email, how_they_can_help: labels(answers?.ways, WAYS).join(', '),
    test: truthy(payload.test) || truthy(helper.test) ? 'true' : ''
  });
  return { ok: true as const, result: 'offer_saved' };
}

/** One offer as the partners' view shows it. `ways` are the helper's latest answer, else the one saved with the offer. */
export function offerForPartner(offer: Row, goal: Row | undefined, answers: Row | undefined, needed?: Row) {
  const latest = labels(answers?.ways, WAYS);
  return {
    offer_id: s(offer.offer_id), goal_id: s(offer.goal_id), created_at: s(offer.created_at),
    helper_name: s(offer.helper_name), helper_email: s(offer.helper_email),
    ways: latest.length ? latest : s(offer.how_they_can_help).split(', ').filter(Boolean),
    owner_name: s(goal?.name) || s(offer.goal_owner_name), owner_email: s(goal?.email), goal: s(goal?.goal) || s(offer.goal), need: s(offer.need) || s(needed?.need),
    // Read loosely, so "yes" typed straight into the sheet counts too.
    matched: truthy(offer.matched), test: truthy(offer.test)
  };
}

/** The partner's own mark, after they made the introduction by hand, and the undo for a mis-tap: one line added
 *  to the actions tab, so no offer row is written over. */
export async function setMatched(env: CommunityEnv, user: string, offerId: string, matched: boolean) {
  await prepareGoals(env);
  const tabs = await batchReadPhysicalRows(env, [OFFERS_TAB, ACTIONS_TAB]);
  const row = offerId ? tabs[OFFERS_TAB].find((r) => s(r.record.offer_id) === offerId) : undefined;
  if (!row) return 'gone';
  const at = lineAfter(tabs[ACTIONS_TAB].map((r) => r.record).filter((line) => s(line.offer_id) === offerId));
  try {
    await append(env, ACTIONS_TAB, { action_id: `act_${crypto.randomUUID()}`, goal_id: s(row.record.goal_id), offer_id: offerId, action: matched ? 'matched' : 'unmatched', at, by: user });
  } catch (error) {
    // The line may have been saved and only the answer lost.
    console.error('matched mark', JSON.stringify({ offerId, detail: String(error).slice(0, 300) }));
    return 'unconfirmed';
  }
  return 'changed';
}
