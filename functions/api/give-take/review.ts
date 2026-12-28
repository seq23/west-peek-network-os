/**
 * POST /api/give-take/review  { gt_id, action, … }  a reviewer's decision on one ask (or an offer on it):
 *   approve { public_words, business_only_confirmed: true } · decline · take_down · reassign { reviewer }
 *   introduce { offer_id, both_said_yes: true, intro_note } · decline_offer { offer_id }
 * The rules are reviewGiveTake() in community.ts. Introductions are made by hand (Scooter: "by hand
 * for launch. No automatic anonymous relay"): this records that it happened; it sends nothing.
 */
import { reviewGiveTake, s } from '../../_shared/community';
import { addVersions, findRow, json, operator, prepare, rows, storeUnavailable, type CommunityEnv } from '../../_shared/communityStore';

export async function onRequestPost({ request, env }: { request: Request; env: CommunityEnv }) {
  const user = await operator(request, env);
  if (user instanceof Response) return user;
  let body: Record<string, unknown>;
  try { body = await request.json() as Record<string, unknown>; } catch { return json({ ok: false, error: 'Send JSON.' }, { status: 400 }); }
  try {
    await prepare(env);
    const all = await rows(env, 'give_take');
    const ask = findRow(all, 'gt_id', s(body.gt_id));
    if (!ask || s(ask.record.kind) !== 'ask') return json({ ok: false, error: 'That ask no longer exists. Reload Give & Take.' }, { status: 404 });
    if (s(body.expected_updated_at) && s(body.expected_updated_at) !== s(ask.record.updated_at)) return json({ ok: false, error: 'Someone else changed this ask since you opened it. Reload, then decide again.', error_code: 'STALE_ASK' }, { status: 409 });
    const offers = all.filter((r) => s(r.record.kind) === 'offer');
    const decided = reviewGiveTake(ask.record, offers.map((r) => r.record), body, user.email, new Date().toISOString());
    if (!decided.ok) return json({ ok: false, error: decided.error }, { status: 400 });
    const changes = [];
    if (decided.offer) {
      const offerRow = findRow(offers, 'gt_id', s(decided.offer.gt_id));
      if (!offerRow) return json({ ok: false, error: 'That offer no longer exists. Reload Give & Take.' }, { status: 404 });
      changes.push({ from: offerRow, record: decided.offer });
    }
    if (decided.ask !== ask.record) changes.push({ from: ask, record: decided.ask });
    // The offer and its ask are written together, or not at all.
    await addVersions(env, 'give_take', changes);
    return json({ ok: true, status: s(decided.ask.status), offer_status: decided.offer ? s(decided.offer.status) : undefined });
  } catch (error) {
    return storeUnavailable(error);
  }
}
