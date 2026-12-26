/**
 * /nye, next version (Scooter, 25 Dec 2026): what would help most, "I can help with that", his approval,
 * the one message to the goal owner, their yes or not now, and the Matched mark. The doors are
 * functions/api/intake/goals-2027.ts (server to server) and functions/api/goals-2027.ts (sign-in).
 *
 * Nothing here ever introduces two people. The only email is one message to the goal owner, sent when a
 * partner presses the button, and it carries no email address. The public wall gets two numbers and two
 * yes/no marks, never a name or an address.
 */
import { s, truthy } from './community';
import { append, rows, update, type CommunityEnv } from './communityStore';
import { gmailAccess, gmailSend, sha256Hex, type GmailEnv, type SendGuard } from './gmailSend';
import { GOALS_FORM, GOALS_TAB, prepareGoals } from './goals';
import { upsertSiteFormContact } from './siteFormIntake';

export const WANTS_TAB = 'goals_2027_wants';
export const OFFERS_TAB = 'goals_2027_offers';
export const WANTS: Record<string, string> = { workshop: 'A workshop on it', mastermind: 'A mastermind group around it', dinner: 'A dinner with the right people', pitch: 'Pitching it at a competition' };
export const WAYS: Record<string, string> = { intro: 'Make an introduction', feedback: 'Give honest feedback', call: 'Share their experience on a call', advice: 'Offer advice' };
export const REPLY_PAGE = 'https://joinwestpeek.com/nye/reply';

type Row = Record<string, unknown>;
export type OfferEnv = CommunityEnv & GmailEnv & { INTRO_SEND_GUARD?: SendGuard };
type Refusal = { ok: false; status: number; error_code: string };

const cut = (value: unknown, max: number) => s(value).replace(/\s+/g, ' ').trim().slice(0, max);
const picked = (value: unknown, choices: Record<string, string>) => Array.isArray(value) ? Object.keys(choices).filter((key) => value.includes(key)) : [];
// The same shapes the site refuses: an address, a phone number or a link in words the goal owner will read.
const CONTACT = /@|(?:\+?\d[\s().-]*){7,}|https?:\/\/|www\./i;
const refuse = (status: number, error_code: string): Refusal => ({ ok: false, status, error_code });

/** The goal a sender proves is theirs: the reference only they were given, and their email. */
async function ownGoal(env: CommunityEnv, payload: Row, submissionId: string) {
  const email = cut(payload.email, 140).toLowerCase();
  return (await rows(env, GOALS_TAB)).find((r) => s(r.record.submission_id) === submissionId && email && s(r.record.email).toLowerCase() === email);
}

/** "What would help most with yours?" One row per goal, written over; also on the member record. */
export async function saveWants(env: CommunityEnv, payload: Row, submissionId: string) {
  const wants = picked(payload.wants, WANTS);
  const topic = cut(payload.topic, 300);
  if (!wants.length && !topic) return refuse(400, 'missing_wants');
  await prepareGoals(env);
  const goal = await ownGoal(env, payload, submissionId);
  if (!goal) return refuse(404, 'goal_not_found');
  const goalId = s(goal.record.goal_id);
  const now = new Date().toISOString();
  const values = { wants: wants.join(','), topic };
  const row = (await rows(env, WANTS_TAB)).find((r) => s(r.record.goal_id) === goalId);
  if (row) await update(env, WANTS_TAB, row, { ...row.record, ...values, updated_at: now });
  else await append(env, WANTS_TAB, { goal_id: goalId, created_at: now, updated_at: now, ...values });
  const test = truthy(goal.record.test);
  await upsertSiteFormContact(env, {
    email: s(goal.record.email), name: s(goal.record.name), host: s(goal.record.host), form: GOALS_FORM, submission_id: submissionId,
    what_would_help: wants.map((key) => WANTS[key]).join(', '), workshop_or_podcast_topic: topic
  }, { isProof: false, runId: '', testId: '' }, { newContactTags: [...(test ? ['TEST'] : []), 'no-intros'], onlyUpdateTagged: test ? 'TEST' : '' });
  return { ok: true as const, result: 'wants_saved' };
}

/** A helper's offer, saved waiting for a partner. Only on a goal on the wall whose owner is open to introductions. */
export async function saveOffer(env: CommunityEnv, payload: Row, submissionId: string) {
  const name = cut(payload.name, 80);
  const email = cut(payload.email, 140).toLowerCase();
  const note = cut(payload.note, 500);
  const ways = picked(payload.ways, WAYS);
  if (!name) return refuse(400, 'missing_name');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return refuse(400, 'invalid_email');
  if (!ways.length) return refuse(400, 'missing_ways');
  if (CONTACT.test(name) || CONTACT.test(note)) return refuse(400, 'contact_in_offer');
  await prepareGoals(env);
  const goalId = s(payload.goal_id);
  const goal = goalId ? (await rows(env, GOALS_TAB)).find((r) => s(r.record.goal_id) === goalId) : undefined;
  if (!goal || s(goal.record.wall_status) !== 'shown') return refuse(404, 'goal_not_found');
  if (s(goal.record.intro_opt_in) !== 'yes') return refuse(409, 'not_open');
  const offers = (await rows(env, OFFERS_TAB)).map((r) => r.record);
  // A retry, or the same person offering again while the first still stands, is one offer.
  if (offers.some((o) => s(o.submission_id) === submissionId || (s(o.goal_id) === goalId && s(o.helper_email) === email && s(o.status) !== 'declined'))) {
    return { ok: true as const, result: 'duplicate_ignored' };
  }
  const now = new Date().toISOString();
  await append(env, OFFERS_TAB, {
    offer_id: `offer_${Date.now()}_${crypto.randomUUID().slice(0, 8)}`, created_at: now, updated_at: now, submission_id: submissionId, goal_id: goalId,
    helper_name: name, helper_email: email, ways: ways.join(','), note, suspect: payload.suspect === true ? 'yes' : '', status: 'pending',
    test: payload.test === true || truthy(payload.test) ? 'true' : ''
  });
  return { ok: true as const, result: 'offer_saved' };
}

/** The goal owner's answer. The one-time token is the only key; only its hash is stored. */
export async function saveReply(env: CommunityEnv, payload: Row) {
  const answer = s(payload.answer);
  if (answer !== 'yes' && answer !== 'not_now') return refuse(400, 'invalid_answer');
  const token = s(payload.token);
  if (!/^[A-Za-z0-9_-]{16,200}$/.test(token)) return refuse(404, 'offer_not_found');
  await prepareGoals(env);
  const hash = await sha256Hex(token);
  const row = (await rows(env, OFFERS_TAB)).find((r) => s(r.record.reply_token_hash) === hash && s(r.record.status) === 'approved');
  if (!row) return refuse(404, 'offer_not_found');
  if (s(row.record.owner_reply)) return refuse(409, 'already_answered');
  const now = new Date().toISOString();
  await update(env, OFFERS_TAB, row, { ...row.record, owner_reply: answer, replied_at: now, updated_at: now });
  return { ok: true as const, result: 'reply_saved' };
}

/** The words the goal owner gets. No email address, the helper's first name only. */
export function ownerMessage(goal: Row, offer: Row, sender: string, token: string) {
  const clean = (value: unknown) => s(value).replace(/\S*@\S*/g, '[removed]');
  const first = (value: unknown) => clean(value).split(/\s+/)[0] || 'there';
  const helper = first(offer.helper_name);
  const signed: Record<string, string> = { scooter: 'Scooter', sequoia: 'Sequoia' };
  // After the #, so the token never reaches a server log; the reply page reads it from there.
  const link = (answer: string) => `${REPLY_PAGE}#token=${token}&answer=${answer}`;
  return {
    subject: 'Someone wants to help with your 2027 goal',
    body: [
      `Hi ${first(goal.name)},`,
      '',
      'Someone saw your goal on the 2027 wall and offered to help:',
      `"${clean(goal.goal)}"`,
      '',
      `${helper} offered to:`,
      ...s(offer.ways).split(',').filter((key) => WAYS[key]).map((key) => `- ${WAYS[key]}`),
      ...(s(offer.note) ? ['', `${helper}'s note: "${clean(offer.note)}"`] : []),
      '',
      'Would you like an introduction?',
      `Yes: ${link('yes')}`,
      `Not now: ${link('not_now')}`,
      '',
      'Nothing happens unless you say yes. If you do, I will introduce you myself.',
      '',
      signed[sender.split('@')[0].toLowerCase()] || 'West Peek'
    ].join('\n')
  };
}

/** An offer as the partners' view shows it: never the token's hash. */
export function offerForPartner(offer: Row, goal: Row | undefined, sender: string) {
  const { offer_id, goal_id, created_at, helper_name, helper_email, ways, note, suspect, status, owner_reply, sent_at, send_error, matched, test } = offer;
  const unsent = s(status) !== 'declined' && !s(sent_at);
  return {
    offer_id: s(offer_id), goal_id: s(goal_id), created_at: s(created_at), helper_name: s(helper_name), helper_email: s(helper_email),
    ways: s(ways).split(',').filter((key) => WAYS[key]).map((key) => WAYS[key]), note: s(note), suspect: s(suspect) === 'yes', status: s(status),
    owner_reply: s(owner_reply), sent_at: s(sent_at), send_error: s(send_error), matched: s(matched) === 'yes', test: truthy(test),
    owner_name: s(goal?.name), owner_email: s(goal?.email), goal: s(goal?.goal),
    preview: unsent && goal ? ownerMessage(goal, offer, sender, 'their-private-link') : null
  };
}

export type OfferAction = 'approve' | 'decline' | 'send' | 'matched';
export const OFFER_ACTIONS: readonly OfferAction[] = ['approve', 'decline', 'send', 'matched'];
type Done = { ok: true; message: string } | { ok: false; status: number; error: string };

/** A partner's button on one offer. */
export async function actOnOffer(env: OfferEnv, user: string, offerId: string, action: OfferAction): Promise<Done> {
  const no = (error: string, status = 409): Done => ({ ok: false, status, error });
  await prepareGoals(env);
  const row = offerId ? (await rows(env, OFFERS_TAB)).find((r) => s(r.record.offer_id) === offerId) : undefined;
  if (!row) return no('That offer is no longer there. Reload the list.', 404);
  const offer = row.record;
  const status = s(offer.status);
  const now = new Date().toISOString();
  const save = (values: Row) => update(env, OFFERS_TAB, row, { ...offer, ...values, updated_at: now });

  if (action === 'approve') {
    if (status !== 'pending') return no('Only a waiting offer can be approved. Reload the list.');
    await save({ status: 'approved', decided_by: user });
    return { ok: true, message: 'Approved. Nothing has been sent yet.' };
  }
  if (action === 'decline') {
    if (status === 'declined' || s(offer.sent_at)) return no('This offer was already sent or declined. Reload the list.');
    await save({ status: 'declined', decided_by: user });
    return { ok: true, message: 'Declined. Nobody is told.' };
  }
  if (action === 'matched') {
    if (s(offer.owner_reply) !== 'yes' || s(offer.matched) === 'yes') return no('Mark Matched after they say yes and you have sent the introduction.');
    await save({ matched: 'yes', matched_at: now });
    return { ok: true, message: 'Marked Matched. The wall shows it.' };
  }

  if (status !== 'approved') return no('Approve the offer first.');
  if (s(offer.sent_at)) return no('This offer was already sent.');
  const goal = (await rows(env, GOALS_TAB)).find((r) => s(r.record.goal_id) === s(offer.goal_id))?.record;
  if (!goal || s(goal.intro_opt_in) !== 'yes') return no('That goal is gone or is not open to introductions.');
  if (truthy(offer.test) && !truthy(goal.test)) return no('This is a TEST offer on a real person\'s goal, so it is not sent.');
  const to = s(goal.email);
  if (!/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(to)) return no('The goal owner has no usable email address.');
  if (!env.INTRO_SEND_GUARD) return no('In-app sending is not configured: the durable send guard is missing.', 503);
  const gmail = await gmailAccess(env, user);
  if (!gmail.ok) return no(gmail.error, gmail.status);

  const claimId = `goal-offer:${offerId}`;
  const fingerprint = await sha256Hex(claimId);
  const guard = env.INTRO_SEND_GUARD.get(env.INTRO_SEND_GUARD.idFromName(claimId));
  const claim = await guard.fetch(new Request('https://intro-send-guard/claim', { method: 'POST', body: JSON.stringify({ action: 'claim', fingerprint }) }));
  if (!claim.ok) return no('This send has already been attempted. Check your Gmail Sent folder before doing anything else.');
  const token = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  // The link works before the message leaves: a failed write here means nothing was sent.
  try {
    await save({ reply_token_hash: await sha256Hex(token) });
  } catch {
    return no('Nothing was sent: the sheet could not be written. This offer cannot be sent from here now, so write to them yourself or decline it.', 503);
  }
  const stored = { ...offer, reply_token_hash: await sha256Hex(token) };
  const mail = ownerMessage(goal, offer, user, token);
  try {
    const result = await gmailSend(gmail.accessToken, { from: user, to: [to], subject: mail.subject, messageId: `<wpn-${offerId.replace(/[^a-zA-Z0-9.-]/g, '')}@westpeek.ventures>`, body: mail.body });
    await guard.fetch(new Request('https://intro-send-guard/complete', { method: 'POST', body: JSON.stringify({ action: 'complete', fingerprint, result }) }));
  } catch {
    await update(env, OFFERS_TAB, row, { ...stored, send_error: 'Gmail did not confirm. Check your Sent folder; this cannot be retried from here.', updated_at: now }).catch(() => undefined);
    return no('Send outcome is uncertain. Check your Gmail Sent folder; this cannot be retried from here.', 503);
  }
  try {
    await update(env, OFFERS_TAB, row, { ...stored, sent_at: now, sent_by: user, updated_at: now });
  } catch {
    return no('Gmail sent the message, but the sheet did not record it. Do not send it again.', 503);
  }
  return { ok: true, message: `Sent to ${s(goal.name)}.` };
}
