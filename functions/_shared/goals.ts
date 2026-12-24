/**
 * The 2027 goal wall on joinwestpeek.com/nye (Scooter, 24 Dec 2026): every submission becomes a
 * community member (a `contacts` row) with the goal on that record, plus one `goals_2027` row that
 * the "2027 Goals" view and the public wall read. The door is functions/api/intake/goals-2027.ts
 * (server to server, shared secret); the partners' view is functions/api/goals-2027.ts (sign-in).
 *
 * The public wall only ever gets the goal and a chosen label, never an email or a full record.
 */
import { s, truthy } from './community';
import { append, rows, update, type CommunityEnv } from './communityStore';
import { clearMemberCountCache } from './memberCountCache';
import { createMissingTabs, type SheetTab } from './sheets';
import { upsertSiteFormContact } from './siteFormIntake';

export const GOALS_TAB = 'goals_2027';
export const GOALS_TABS: readonly SheetTab[] = [GOALS_TAB];
export const GOALS_FORM = 'nye-2027-goals';
export const GOAL_MAX = 180;

/** 'shown' floats on the wall; 'held' was not screened (counted, seen only by its author); 'hidden' was taken off by a partner. */
export type WallStatus = 'shown' | 'held' | 'hidden';

const DESCRIPTORS: Record<string, string> = {
  creative: 'A creative',
  entrepreneur: 'An entrepreneur',
  professional: 'A professional',
  'community member': 'A community member'
};

type Row = Record<string, unknown>;

export function prepareGoals(env: CommunityEnv) {
  return createMissingTabs(env, GOALS_TABS);
}

/** What the wall says under a goal: the name the guest chose, or "A creative in Brooklyn". */
export function wallLabel(record: Row) {
  const chosen = s(record.wall_name);
  if (chosen) return chosen;
  const who = DESCRIPTORS[s(record.describe).toLowerCase()] || DESCRIPTORS['community member'];
  const city = s(record.city);
  return city ? `${who} in ${city}` : who;
}

export const wallCard = (record: Row) => ({ goal_id: s(record.goal_id), goal: s(record.goal), label: wallLabel(record) });

/** The public wall: newest first. A partner's "hidden" leaves the count too; "held" is counted only. */
export function wallView(records: Row[], includeTest: boolean, limit = 40) {
  const counted = records.filter((r) => s(r.wall_status) !== 'hidden' && (includeTest || !truthy(r.test)));
  const goals = counted.filter((r) => s(r.wall_status) === 'shown').reverse().slice(0, limit).map(wallCard);
  return { count: counted.length, goals };
}

export function readGoal(payload: Row) {
  const cut = (value: unknown, max: number) => s(value).replace(/\s+/g, ' ').trim().slice(0, max);
  const goal = {
    name: cut(payload.name, 80),
    email: cut(payload.email, 140).toLowerCase(),
    city: cut(payload.city, 40),
    describe: DESCRIPTORS[cut(payload.describe, 40).toLowerCase()] ? cut(payload.describe, 40).toLowerCase() : '',
    goal: cut(payload.goal, GOAL_MAX),
    wall_name: cut(payload.wall_name, 40),
    intro_opt_in: truthy(payload.intro_opt_in),
    test: payload.test === true || truthy(payload.test)
  };
  const missing = (['name', 'email', 'city', 'goal'] as const).find((key) => !goal[key]);
  if (missing) return { ok: false as const, error_code: `missing_${missing}` };
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(goal.email)) return { ok: false as const, error_code: 'invalid_email' };
  return { ok: true as const, goal };
}

/** Save the member first, then the goal row. A retry with the same submission_id returns the first row. */
export async function saveGoal(env: CommunityEnv, payload: Row, submissionId: string) {
  const read = readGoal(payload);
  if (!read.ok) return { ok: false as const, status: 400, error_code: read.error_code };
  await prepareGoals(env);
  const goals = await rows(env, GOALS_TAB);
  const seen = goals.find((r) => s(r.record.submission_id) === submissionId);
  if (seen) return { ok: true as const, result: 'duplicate_ignored', card: wallCard(seen.record), wall_status: s(seen.record.wall_status) };

  const { goal } = read;
  const host = s(payload.host).toLowerCase();
  // Without a yes to introductions a NEW member is tagged 'no-intros' (introScoring.ts skips it).
  // A TEST submission is tagged too and never rewrites someone's real record.
  const newContactTags = [...(goal.test ? ['TEST'] : []), ...(goal.test || !goal.intro_opt_in ? ['no-intros'] : [])];
  const contact = await upsertSiteFormContact(env, {
    email: goal.email, name: goal.name, host, form: GOALS_FORM, submission_id: submissionId,
    goal_2027: goal.goal, city: goal.city, describes_themselves_as: goal.describe, open_to_intros: goal.intro_opt_in ? 'yes' : 'no'
  }, { isProof: false, runId: '', testId: '' }, { newContactTags, onlyUpdateTagged: goal.test ? 'TEST' : '' });
  if (contact.result === 'created') clearMemberCountCache(env.GOOGLE_SHEET_ID);

  const now = new Date().toISOString();
  const record = {
    goal_id: `goal_${Date.now()}_${crypto.randomUUID().slice(0, 8)}`, created_at: now, updated_at: now,
    submission_id: submissionId, contact_id: contact.contact_id, host, name: goal.name, email: goal.email, city: goal.city,
    describe: goal.describe, goal: goal.goal, wall_name: goal.wall_name, intro_opt_in: goal.intro_opt_in ? 'yes' : 'no',
    // Fail closed: only an explicit "shown" from the site's screen puts a goal in front of others.
    wall_status: s(payload.wall_status) === 'shown' ? 'shown' : 'held',
    test: goal.test ? 'true' : ''
  };
  await append(env, GOALS_TAB, record);
  return { ok: true as const, result: contact.result, card: wallCard(record), wall_status: record.wall_status };
}

export async function setWallStatus(env: CommunityEnv, goalId: string, status: 'shown' | 'hidden') {
  await prepareGoals(env);
  const row = (await rows(env, GOALS_TAB)).find((r) => s(r.record.goal_id) === goalId);
  if (!row) return false;
  await update(env, GOALS_TAB, row, { ...row.record, wall_status: status, updated_at: new Date().toISOString() });
  return true;
}
