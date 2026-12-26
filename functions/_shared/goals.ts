/**
 * The 2027 goal wall on joinwestpeek.com/nye (Scooter, 24 Dec 2026): every submission becomes a
 * community member (a `contacts` row) with the goal on that record, plus one `goals_2027` row that
 * the "2027 Goals" view and the public wall read. The second opt-in and the optional "Tell us more"
 * answers sit in `goals_2027_extras`, one row per goal. The door is functions/api/intake/goals-2027.ts
 * (server to server, shared secret); the partners' view is functions/api/goals-2027.ts (sign-in).
 *
 * The public wall only ever gets the goal, the role and the city, never a name, an email or a record.
 */
import { s, truthy } from './community';
import { append, rows, update, type CommunityEnv } from './communityStore';
import { clearMemberCountCache } from './memberCountCache';
import { createMissingTabs, type SheetTab } from './sheets';
import { GOAL_WALL_TAG } from './introScoring';
import { upsertSiteFormContact } from './siteFormIntake';

export const GOALS_TAB = 'goals_2027';
// A tab of its own: a tab's header row is checked exactly, so goals_2027's never changes.
export const GOAL_EXTRAS_TAB = 'goals_2027_extras';
export const GOALS_TABS: readonly SheetTab[] = [GOALS_TAB, GOAL_EXTRAS_TAB, 'goals_2027_wants', 'goals_2027_offers'];
export const GOALS_FORM = GOAL_WALL_TAG;
export const GOAL_MAX = 180;

/** 'shown' floats on the wall; 'held' was not screened (counted, seen only by its author); 'hidden' was taken off by a partner. */
export type WallStatus = 'shown' | 'held' | 'hidden';

const DESCRIPTORS: Record<string, string> = {
  creative: 'A creative',
  entrepreneur: 'An entrepreneur',
  professional: 'A professional',
  student: 'A student',
  investor: 'An investor',
  // An earlier version of the page offered this and let the role be left blank.
  'community member': 'A community member'
};

// The optional answers after a goal is on the wall, with the longest value the page accepts.
const DETAIL_LIMITS = { work: 120, linkedin: 240, instagram: 60, website: 240 } as const;

type Row = Record<string, unknown>;

export function prepareGoals(env: CommunityEnv) {
  return createMissingTabs(env, GOALS_TABS);
}

/** What the wall says under a goal: role and city, "A creative in Brooklyn". Never a name (Scooter,
 * 24 Dec 2026), including one typed into the wall-name box an earlier version of the page had. */
export function wallLabel(record: Row) {
  const who = DESCRIPTORS[s(record.describe).toLowerCase()] || DESCRIPTORS['community member'];
  const city = s(record.city);
  return city ? `${who} in ${city}` : who;
}

export const wallCard = (record: Row) => ({ goal_id: s(record.goal_id), goal: s(record.goal), label: wallLabel(record) });

/** The wall's numbers and each card's two marks. */
export function offerCounts(goals: Row[], offers: Row[], includeTest: boolean) {
  const counted = new Set(goals.filter((g) => s(g.wall_status) !== 'hidden' && (includeTest || !truthy(g.test))).map((g) => s(g.goal_id)));
  const approved = offers.filter((o) => s(o.status) === 'approved' && counted.has(s(o.goal_id)) && (includeTest || !truthy(o.test)));
  const matched = approved.filter((o) => s(o.matched) === 'yes');
  return { approved_offers: approved.length, matches: matched.length, matchedGoals: new Set(matched.map((o) => s(o.goal_id))) };
}

/** The public wall: newest first, the newest `perRole` of EACH role, so the site's role filter never
 *  loses a role to busier ones. A partner's "hidden" leaves the count too; "held" is counted only.
 *  `offers` adds two numbers and two yes/no marks per card, never anything about a person. */
export function wallView(records: Row[], includeTest: boolean, offers: Row[] = [], perRole = 40) {
  const { approved_offers, matches, matchedGoals } = offerCounts(records, offers, includeTest);
  const counted = records.filter((r) => s(r.wall_status) !== 'hidden' && (includeTest || !truthy(r.test)));
  const taken = new Map<string, number>();
  const goals = counted.filter((r) => s(r.wall_status) === 'shown').reverse()
    .filter((r) => {
      // The role as the wall words it, which is what the site filters on.
      const role = DESCRIPTORS[s(r.describe).toLowerCase()] || DESCRIPTORS['community member'];
      taken.set(role, (taken.get(role) || 0) + 1);
      return taken.get(role)! <= perRole;
    })
    .map((r) => ({ ...wallCard(r), open_to_intros: s(r.intro_opt_in) === 'yes', matched: matchedGoals.has(s(r.goal_id)) }));
  return { count: counted.length, goals, approved_offers, matches };
}

const cut = (value: unknown, max: number) => s(value).replace(/\s+/g, ' ').trim().slice(0, max);

export function readGoal(payload: Row) {
  const goal = {
    name: cut(payload.name, 80),
    email: cut(payload.email, 140).toLowerCase(),
    city: cut(payload.city, 40),
    describe: DESCRIPTORS[cut(payload.describe, 40).toLowerCase()] ? cut(payload.describe, 40).toLowerCase() : '',
    goal: cut(payload.goal, GOAL_MAX),
    intro_opt_in: truthy(payload.intro_opt_in),
    offer_help: truthy(payload.offer_help),
    test: payload.test === true || truthy(payload.test)
  };
  const missing = (['name', 'email', 'city', 'goal'] as const).find((key) => !goal[key]);
  if (missing) return { ok: false as const, error_code: `missing_${missing}` };
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(goal.email)) return { ok: false as const, error_code: 'invalid_email' };
  return { ok: true as const, goal };
}

/** One extras row per goal: written over, never doubled. */
async function saveExtras(env: CommunityEnv, goalId: string, values: Row) {
  const now = new Date().toISOString();
  const row = (await rows(env, GOAL_EXTRAS_TAB)).find((r) => s(r.record.goal_id) === goalId);
  if (row) await update(env, GOAL_EXTRAS_TAB, row, { ...row.record, ...values, updated_at: now });
  else await append(env, GOAL_EXTRAS_TAB, { goal_id: goalId, created_at: now, updated_at: now, ...values });
}

/** Save the member first, then the goal row. A retry with the same submission_id returns the first row. */
export async function saveGoal(env: CommunityEnv, payload: Row, submissionId: string) {
  const read = readGoal(payload);
  if (!read.ok) return { ok: false as const, status: 400, error_code: read.error_code };
  await prepareGoals(env);
  const goals = await rows(env, GOALS_TAB);
  const seen = goals.find((r) => s(r.record.submission_id) === submissionId);
  if (seen) {
    // A retry after the second write failed still records the second opt-in.
    if (read.goal.offer_help) await saveExtras(env, s(seen.record.goal_id), { offer_help: 'yes' });
    return { ok: true as const, result: 'duplicate_ignored', card: wallCard(seen.record), wall_status: s(seen.record.wall_status) };
  }

  const { goal } = read;
  const host = s(payload.host).toLowerCase();
  // Either box is a yes to being introduced. With neither, a NEW member is tagged 'no-intros' (introScoring.ts skips it).
  // A TEST submission is tagged too and never rewrites someone's real record.
  const newContactTags = [...(goal.test ? ['TEST'] : []), ...(goal.test || !(goal.intro_opt_in || goal.offer_help) ? ['no-intros'] : [])];
  const contact = await upsertSiteFormContact(env, {
    email: goal.email, name: goal.name, host, form: GOALS_FORM, submission_id: submissionId,
    goal_2027: goal.goal, city: goal.city, describes_themselves_as: goal.describe, open_to_intros: goal.intro_opt_in ? 'yes' : 'no', offers_to_help: goal.offer_help ? 'yes' : 'no'
  }, { isProof: false, runId: '', testId: '' }, { newContactTags, onlyUpdateTagged: goal.test ? 'TEST' : '' });
  if (contact.result === 'created') clearMemberCountCache(env.GOOGLE_SHEET_ID);

  const now = new Date().toISOString();
  const record = {
    goal_id: `goal_${Date.now()}_${crypto.randomUUID().slice(0, 8)}`, created_at: now, updated_at: now,
    submission_id: submissionId, contact_id: contact.contact_id, host, name: goal.name, email: goal.email, city: goal.city,
    describe: goal.describe, goal: goal.goal, wall_name: '', intro_opt_in: goal.intro_opt_in ? 'yes' : 'no',
    // Fail closed: only an explicit "shown" from the site's screen puts a goal in front of others.
    wall_status: s(payload.wall_status) === 'shown' ? 'shown' : 'held',
    test: goal.test ? 'true' : ''
  };
  await append(env, GOALS_TAB, record);
  if (goal.offer_help) await saveExtras(env, record.goal_id, { offer_help: 'yes' });
  return { ok: true as const, result: contact.result, card: wallCard(record), wall_status: record.wall_status };
}

/** The optional "Tell us more" answers. They go on the member record and the partners' view, never the wall. */
export async function saveGoalDetails(env: CommunityEnv, payload: Row, submissionId: string) {
  const email = cut(payload.email, 140).toLowerCase();
  const details: Record<string, string> = {};
  for (const [key, max] of Object.entries(DETAIL_LIMITS)) {
    const value = cut(payload[key], max);
    if (value) details[key] = value;
  }
  if (!Object.keys(details).length) return { ok: false as const, status: 400, error_code: 'missing_details' };
  await prepareGoals(env);
  // Only the guest who sent the goal holds its submission_id (the wall never shows it), and the email must match too.
  const row = (await rows(env, GOALS_TAB)).find((r) => s(r.record.submission_id) === submissionId && s(r.record.email).toLowerCase() === email);
  if (!row) return { ok: false as const, status: 404, error_code: 'goal_not_found' };
  await saveExtras(env, s(row.record.goal_id), details);
  const test = truthy(row.record.test);
  await upsertSiteFormContact(env, {
    email, name: s(row.record.name), host: s(row.record.host), form: GOALS_FORM, submission_id: submissionId,
    work_or_school: details.work, linkedin: details.linkedin, instagram: details.instagram, personal_website: details.website
  }, { isProof: false, runId: '', testId: '' }, { newContactTags: [...(test ? ['TEST'] : []), 'no-intros'], onlyUpdateTagged: test ? 'TEST' : '' });
  return { ok: true as const, result: 'details_saved' };
}

export async function setWallStatus(env: CommunityEnv, goalId: string, status: 'shown' | 'hidden') {
  await prepareGoals(env);
  const row = (await rows(env, GOALS_TAB)).find((r) => s(r.record.goal_id) === goalId);
  if (!row) return false;
  await update(env, GOALS_TAB, row, { ...row.record, wall_status: status, updated_at: new Date().toISOString() });
  return true;
}
