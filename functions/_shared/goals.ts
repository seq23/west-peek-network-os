/**
 * The 2027 goal wall on joinwestpeek.com/nye (Scooter, 24 Dec 2026): every submission becomes a
 * community member (a `contacts` row) with the goal on that record, plus one `goals_2027` row that
 * the "2027 Goals" view and the public wall read. The second opt-in and the optional "Tell us more"
 * answers sit in `goals_2027_extras`, one row per goal. The door is functions/api/intake/goals-2027.ts
 * (server to server, shared secret); the partners' view is functions/api/goals-2027.ts (sign-in).
 *
 * The public wall only ever gets the goal, the role and the city, never a name, an email or a record.
 */
import { s, truthy, latestById } from './community';
import { append, type CommunityEnv, type Physical, isHideMarker } from './communityStore';
import { clearMemberCountCache } from './memberCountCache';
import { batchReadPhysicalRows, createMissingTabs, type SheetTab } from './sheets';
import { GOAL_WALL_TAG } from './introScoring';
import { CONTACT_MATCH_ONLY, upsertSiteFormContact } from './siteFormIntake';

export const GOALS_TAB = 'goals_2027';
// A tab of its own: a tab's header row is checked exactly, so goals_2027's never changes.
export const GOAL_EXTRAS_TAB = 'goals_2027_extras';
// The question answers, one row per goal (the /nye flow of 25 Dec 2026).
export const WANTS_TAB = 'goals_2027_wants';
/** "What specifically do you need help with most". */
export const NEEDS_TAB = 'goals_2027_needs';
// Goals whose sender was told, on the form, that their need shows on the wall (Scooter, 27 Dec 2026: show it
// to everyone). A row here is the only way a need shows for a goal not open to introductions: the older form
// told a guest it showed only if they ticked that box. A tab of its own, for the same header-row reason.
export const NEED_TOLD_TAB = 'goals_2027_need_told';
// Hide and put-back are lines added here, never a write on a goal row: Sheets writes by row NUMBER, and a row
// removed above slides everyone up. Not in GOALS_TABS: no page load creates it, so a tab that is missing
// (not yet added, renamed, deleted) is an error, never "nothing was hidden".
export const ACTIONS_TAB = 'goals_2027_actions';
export const GOALS_TABS: readonly SheetTab[] = [GOALS_TAB, GOAL_EXTRAS_TAB, WANTS_TAB, NEEDS_TAB, NEED_TOLD_TAB, 'goals_2027_help_offers'];
export const GOALS_FORM = GOAL_WALL_TAG;
export const GOAL_MAX = 180;
export const NEED_MAX = 180;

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
// Kept with the other question answers: goals_2027_extras is live and its header row never changes.
const QUESTION_LIMITS = { next_step: 200, pain_point: 200, industry: 200 } as const;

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

const lineTime = (line: Row) => Date.parse(s(line.at));

/** The newest line per thing, whatever order the tab is in. Only the word `on` turns it on, and only with a
 *  time that can be read; on a tie, or for an "off" line whose time cannot be read, off wins. */
function newest(lines: Row[], keyOf: (line: Row) => string, on: string) {
  const latest = new Map<string, { on: boolean; at: number }>();
  for (const line of lines) {
    const key = keyOf(line);
    if (!key) continue;
    const isOn = s(line.action) === on;
    const time = lineTime(line);
    // An "on" line with no readable time is no line at all: it must not lift a hide kept in the goals tab.
    if (isOn && Number.isNaN(time)) continue;
    const at = Number.isNaN(time) ? Infinity : time;
    const seen = latest.get(key);
    if (!seen || at > seen.at || (at === seen.at && !isOn)) latest.set(key, { on: isOn, at });
  }
  return latest;
}

/** What the actions tab says about each goal. A line with an offer_id is about an offer, not the goal. */
const wallActions = (actions: Row[]) => new Map<string, WallStatus>(
  [...newest(actions, (line) => (s(line.offer_id) ? '' : s(line.goal_id)), 'shown')].map(([id, now]) => [id, now.on ? 'shown' : 'hidden']));

/** Each offer with its Matched mark as the lines have it. An offer with no line keeps its own cell. */
export function withMarks(offers: Row[], actions: Row[]) {
  const marks = newest(actions, (line) => s(line.offer_id), 'matched');
  return offers.map((offer) => {
    const now = marks.get(s(offer.offer_id));
    return now ? { ...offer, matched: now.on ? 'yes' : '' } : offer;
  });
}

/** A time later than every line this press could see for one thing, so two isolates a few milliseconds apart never tie. */
export const lineAfter = (lines: Row[]) => new Date(Math.max(Date.now(), ...lines.map(lineTime).filter(Number.isFinite).map((time) => time + 1))).toISOString();

/** A side tab has one newer row per change; the newest speaks for the goal. */
export const byGoal = (records: Row[]) => new Map(latestById(records, 'goal_id').map((record) => [s(record.goal_id), record]));

/** One row per goal, with where it stands now: every reader of wall_status comes through here. A goal with no
 *  line keeps what its rows say, so a goal hidden before the actions tab stays hidden. One 'hidden' row of a
 *  goal_id (a hide's marker, or one of two rows left by a double save) speaks for the goal. A row with no
 *  goal_id is not a goal (blanked or half typed), and neither is a marker. */
export function onePerGoal(records: Row[], actions: Row[]) {
  const byId = new Map<string, Row>();
  const hidden = new Set<string>();
  for (const record of records) {
    const id = s(record.goal_id);
    if (s(record.wall_status) === 'hidden') hidden.add(id);
    if (id && !isHideMarker(record) && (!byId.has(id) || s(record.wall_status) === 'hidden')) byId.set(id, record);
  }
  const latest = wallActions(actions);
  return [...byId].map(([id, record]) => {
    const now = latest.get(id) || (hidden.has(id) ? 'hidden' : undefined);
    return now ? { ...record, wall_status: now } : record;
  });
}

const digest = async (text: string) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))]
  .slice(0, 12).map((b) => b.toString(16).padStart(2, '0')).join('');

/** A goal somebody typed straight into the sheet has no goal_id: it is never on the wall or counted, and only
 *  the partners' list shows it, until one of them hides it. Its key is made from what the row says, so nothing
 *  is written into the row. */
export async function typedGoals(records: Row[], actions: Row[]) {
  const status = wallActions(actions);
  const typed = await Promise.all(records.filter((r) => !s(r.goal_id) && s(r.goal))
    .map(async (r) => ({ ...r, goal_id: `typed_${await digest(JSON.stringify([r.email, r.name, r.goal, r.created_at]))}`, typed: true })));
  // The same words typed twice are one card.
  return [...new Map(typed.map((r) => [r.goal_id, r])).values()].filter((r) => status.get(r.goal_id) !== 'hidden');
}

/** The public wall: newest first, the newest `perRole` of EACH role, open to introductions or not, so
 *  neither the role filter nor the helper's list loses a card to busier ones. A partner's "hidden" leaves
 *  the count too; "held" is counted only. `offers` adds one Matched mark per card, never a person. */
export function wallView(records: Row[], actions: Row[], includeTest: boolean, offers: Row[] = [], needs: Row[] = [], told: Row[] = [], perRole = 40) {
  const needOf = byGoal(needs);
  const wasTold = new Set(told.filter((t) => truthy(t.told)).map((t) => s(t.goal_id)));
  const matched = new Set(withMarks(offers, actions).filter((o) => truthy(o.matched) && (includeTest || !truthy(o.test))).map((o) => s(o.goal_id)));
  const counted = onePerGoal(records, actions).filter((r) => s(r.wall_status) !== 'hidden' && (includeTest || !truthy(r.test)));
  const taken = new Map<string, number>();
  const goals = counted.filter((r) => s(r.wall_status) === 'shown').reverse()
    .filter((r) => {
      // The role as the wall words it, which is what the site filters on.
      const group = `${DESCRIPTORS[s(r.describe).toLowerCase()] || DESCRIPTORS['community member']}|${s(r.intro_opt_in) === 'yes'}`;
      taken.set(group, (taken.get(group) || 0) + 1);
      return taken.get(group)! <= perRole;
    })
    .map((r) => {
      const open = s(r.intro_opt_in) === 'yes';
      // Ticking the box was the older form's yes to showing it; otherwise only the marker says they were told.
      const need = open || wasTold.has(s(r.goal_id)) ? s(needOf.get(s(r.goal_id))?.need) : '';
      return { ...wallCard(r), need, open_to_intros: open, matched: matched.has(s(r.goal_id)) };
    });
  return { count: counted.length, goals, helping: true };
}

const cut = (value: unknown, max: number) => s(value).replace(/\s+/g, ' ').trim().slice(0, max);

export function readGoal(payload: Row) {
  const goal = {
    name: cut(payload.name, 80),
    email: cut(payload.email, 140).toLowerCase(),
    city: cut(payload.city, 40),
    describe: DESCRIPTORS[cut(payload.describe, 40).toLowerCase()] ? cut(payload.describe, 40).toLowerCase() : '',
    goal: cut(payload.goal, GOAL_MAX),
    need: cut(payload.need, NEED_MAX),
    need_public: truthy(payload.need_public),
    intro_opt_in: truthy(payload.intro_opt_in),
    offer_help: truthy(payload.offer_help),
    test: payload.test === true || truthy(payload.test)
  };
  const missing = (['name', 'email', 'city', 'goal'] as const).find((key) => !goal[key]);
  if (missing) return { ok: false as const, error_code: `missing_${missing}` };
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(goal.email)) return { ok: false as const, error_code: 'invalid_email' };
  return { ok: true as const, goal };
}

/** Sheets refused the read itself (a tab missing, or a header changed), as opposed to being busy or down. */
const unreadable = (error: unknown) => /^SHEETS_SCHEMA_MISMATCH|^Google Sheets batch read failed: 400/.test(error instanceof Error ? error.message : '');

/** Every tab one step looks at, in ONE read (Google allows 60 reads a minute). The goal tabs are made
 *  only when that read finds one missing or blank, so an ordinary save spends nothing on checking. */
/** `spare` names side tabs that must never cost a member their own row: one whose header was changed
 *  is read as empty, and writing to it still fails. `contacts` is only ever its match columns. */
export async function readGoalTabs(env: CommunityEnv, tabs: readonly SheetTab[], spare: readonly SheetTab[] = []) {
  try {
    return await batchReadPhysicalRows(env, tabs, [], CONTACT_MATCH_ONLY);
  } catch (error) {
    if (!unreadable(error)) throw error;
    await createMissingTabs(env, GOALS_TABS, { recheck: true });
    return batchReadPhysicalRows(env, tabs, spare, CONTACT_MATCH_ONLY);
  }
}

/** One goal's answers on a side tab. A change is a newer row, so no row is ever written over; `known` is that
 *  tab as this request just read it. */
export async function saveGoalRow(env: CommunityEnv, tab: SheetTab, goalId: string, values: Row, known: Physical[]) {
  const row = byGoal(known.map((r) => r.record)).get(goalId);
  if (row && Object.entries(values).every(([key, value]) => s(row[key]) === s(value))) return;
  const now = new Date().toISOString();
  await append(env, tab, { ...row, goal_id: goalId, created_at: s(row?.created_at) || now, updated_at: now, ...values });
}

/** The need, then the marker: a marker that fails to save leaves the need off the wall, never on it. */
async function saveNeed(env: CommunityEnv, goalId: string, goal: { need: string; need_public: boolean }, needs: Physical[], told: Physical[]) {
  if (!goal.need) return;
  await saveGoalRow(env, NEEDS_TAB, goalId, { need: goal.need }, needs);
  if (goal.need_public) await saveGoalRow(env, NEED_TOLD_TAB, goalId, { told: 'yes' }, told);
}

/** The goal a sender proves is theirs: the reference only they were given, AND their email. */
export function ownGoal(goals: Physical[], emailValue: unknown, reference: string) {
  const email = cut(emailValue, 140).toLowerCase();
  if (!email || !reference) return undefined;
  return goals.find((r) => s(r.record.submission_id) === reference && s(r.record.email).toLowerCase() === email);
}

/** One goal_id for one submission_id, so a retry after a failed save finds its own side rows. */
const goalIdOf = async (submissionId: string) => `goal_${await digest(submissionId)}`;

/** The member, then the need and its marker, then the goal row: a goal is never on the sheet without the
 *  need sent with it. A retry with the same submission_id returns the first row. */
export async function saveGoal(env: CommunityEnv, payload: Row, submissionId: string) {
  const read = readGoal(payload);
  if (!read.ok) return { ok: false as const, status: 400, error_code: read.error_code };
  // The actions tab rides in the same read, but never costs a member their save: unread, `actions` is unknown.
  const list: SheetTab[] = [GOALS_TAB, GOAL_EXTRAS_TAB, NEEDS_TAB, NEED_TOLD_TAB, 'contacts'];
  let tabs: Awaited<ReturnType<typeof batchReadPhysicalRows>>;
  let actions: Physical[] | null = null;
  try {
    tabs = await batchReadPhysicalRows(env, [...list, ACTIONS_TAB], [], CONTACT_MATCH_ONLY);
    actions = tabs[ACTIONS_TAB];
  } catch (error) {
    if (!unreadable(error)) throw error;
    console.error('goal save read without wall actions', String(error).slice(0, 300));
    tabs = await readGoalTabs(env, list, [GOAL_EXTRAS_TAB, NEEDS_TAB, NEED_TOLD_TAB]);
  }
  const seen = tabs[GOALS_TAB].find((r) => s(r.record.submission_id) === submissionId);
  if (seen) {
    // A retry after the second write failed still records the second opt-in.
    if (read.goal.offer_help) await saveGoalRow(env, GOAL_EXTRAS_TAB, s(seen.record.goal_id), { offer_help: 'yes' }, tabs[GOAL_EXTRAS_TAB]);
    await saveNeed(env, s(seen.record.goal_id), read.goal, tabs[NEEDS_TAB], tabs[NEED_TOLD_TAB]);
    // Where it stands now. Actions unread: "held" (seen only by its author), never "shown".
    const now = actions && onePerGoal(tabs[GOALS_TAB].map((r) => r.record), actions.map((r) => r.record)).find((r) => s(r.goal_id) === s(seen.record.goal_id));
    return { ok: true as const, result: 'duplicate_ignored', card: wallCard(seen.record), wall_status: now ? s(now.wall_status) : 'held' };
  }

  const { goal } = read;
  const host = s(payload.host).toLowerCase();
  // Either box is a yes to being introduced. With neither, a NEW member is tagged 'no-intros' (introScoring.ts skips it).
  // A TEST submission is tagged too and never rewrites someone's real record.
  const newContactTags = [...(goal.test ? ['TEST'] : []), ...(goal.test || !(goal.intro_opt_in || goal.offer_help) ? ['no-intros'] : [])];
  const contact = await upsertSiteFormContact(env, {
    email: goal.email, name: goal.name, host, form: GOALS_FORM, submission_id: submissionId,
    goal_2027: goal.goal, city: goal.city, describes_themselves_as: goal.describe, open_to_intros: goal.intro_opt_in ? 'yes' : 'no', offers_to_help: goal.offer_help ? 'yes' : 'no'
  }, { isProof: false, runId: '', testId: '' }, { newContactTags, onlyUpdateTagged: goal.test ? 'TEST' : '', contacts: tabs.contacts });
  if (contact.result === 'created') clearMemberCountCache(env.GOOGLE_SHEET_ID);

  const now = new Date().toISOString();
  const record = {
    goal_id: await goalIdOf(submissionId), created_at: now, updated_at: now,
    submission_id: submissionId, contact_id: contact.contact_id, host, name: goal.name, email: goal.email, city: goal.city,
    describe: goal.describe, goal: goal.goal, wall_name: '', intro_opt_in: goal.intro_opt_in ? 'yes' : 'no',
    // Fail closed: only an explicit "shown" from the site's screen puts a goal in front of others.
    wall_status: s(payload.wall_status) === 'shown' ? 'shown' : 'held',
    test: goal.test ? 'true' : ''
  };
  // What an earlier try of this submission already saved is not saved twice.
  await saveNeed(env, record.goal_id, goal, tabs[NEEDS_TAB], tabs[NEED_TOLD_TAB]);
  await append(env, GOALS_TAB, record);
  if (goal.offer_help) await saveGoalRow(env, GOAL_EXTRAS_TAB, record.goal_id, { offer_help: 'yes' }, tabs[GOAL_EXTRAS_TAB]);
  return { ok: true as const, result: contact.result, card: wallCard(record), wall_status: record.wall_status };
}

/** The optional "Tell us more" answers. They go on the member record and the partners' view, never the wall. */
export async function saveGoalDetails(env: CommunityEnv, payload: Row, submissionId: string) {
  const given = (limits: Record<string, number>) => Object.fromEntries(Object.entries(limits).map(([key, max]) => [key, cut(payload[key], max)]).filter(([, value]) => value));
  const details: Record<string, string> = given(DETAIL_LIMITS);
  const questions: Record<string, string> = given(QUESTION_LIMITS);
  if (!Object.keys(details).length && !Object.keys(questions).length) return { ok: false as const, status: 400, error_code: 'missing_details' };
  const tabs = await readGoalTabs(env, [GOALS_TAB, GOAL_EXTRAS_TAB, WANTS_TAB, 'contacts'], [GOAL_EXTRAS_TAB, WANTS_TAB]);
  // Only the guest who sent the goal holds its submission_id (the wall never shows it), and the email must match too.
  const row = ownGoal(tabs[GOALS_TAB], payload.email, submissionId);
  if (!row) return { ok: false as const, status: 404, error_code: 'goal_not_found' };
  if (Object.keys(details).length) await saveGoalRow(env, GOAL_EXTRAS_TAB, s(row.record.goal_id), details, tabs[GOAL_EXTRAS_TAB]);
  if (Object.keys(questions).length) await saveGoalRow(env, WANTS_TAB, s(row.record.goal_id), questions, tabs[WANTS_TAB]);
  const test = truthy(row.record.test);
  await upsertSiteFormContact(env, {
    email: s(row.record.email).toLowerCase(), name: s(row.record.name), host: s(row.record.host), form: GOALS_FORM, submission_id: submissionId,
    next_step: questions.next_step, pain_point: questions.pain_point, industry: questions.industry,
    work_or_school: details.work, linkedin: details.linkedin, instagram: details.instagram, personal_website: details.website
  }, { isProof: false, runId: '', testId: '' }, { newContactTags: [...(test ? ['TEST'] : []), 'no-intros'], onlyUpdateTagged: test ? 'TEST' : '', contacts: tabs.contacts });
  return { ok: true as const, result: 'details_saved' };
}

/**
 * Put a goal on the wall or take it off: one line added to the actions tab. A hide also adds a marker row to
 * the goals tab, first, so an emptied actions tab still hides it. Both are added rows, never a write to a row
 * number: rows that move in between cannot put the hide on another goal.
 * 'changed' only when a fresh read says so. A failure before any write throws (nothing changed); after that
 * it is 'unconfirmed'.
 */
export async function setWallStatus(env: CommunityEnv, goalId: string, status: 'shown' | 'hidden', by: string): Promise<'changed' | 'gone' | 'unconfirmed'> {
  await prepareGoals(env);
  // One read for the goals and their lines, and one more to check: partners share the guests' 60 a minute.
  const read = async () => {
    const tabs = await batchReadPhysicalRows(env, [GOALS_TAB, ACTIONS_TAB]);
    const rows = tabs[GOALS_TAB].filter((r) => goalId && s(r.record.goal_id) === goalId);
    return { rows, sheet: tabs[GOALS_TAB].map((r) => r.record), lines: tabs[ACTIONS_TAB].map((r) => r.record) };
  };
  const before = await read();
  const goals = (rows: typeof before.rows) => rows.filter((r) => !isHideMarker(r.record));
  const isHidden = (rows: typeof before.rows) => rows.some((r) => s(r.record.wall_status) === 'hidden');
  const found = goals(before.rows);
  if (!found.length && !(await typedGoals(before.sheet, [])).some((r) => r.goal_id === goalId)) return 'gone';
  const at = lineAfter(before.lines.filter((l) => s(l.goal_id) === goalId && !s(l.offer_id)));
  try {
    // A typed row has no goal_id to mark: its line alone hides it.
    if (status === 'hidden' && found.length && !isHidden(before.rows)) {
      const now = new Date().toISOString();
      // `test` goes with it, so Clear TEST entries takes the marker with its goal.
      await append(env, GOALS_TAB, { goal_id: goalId, created_at: now, updated_at: now, wall_status: 'hidden', test: s(found[0].record.test) });
    }
    await append(env, ACTIONS_TAB, { action_id: `act_${crypto.randomUUID()}`, goal_id: goalId, action: status, at, by });
    const after = await read();
    // A goal deleted during the press is not reported as hidden.
    const marked = status === 'shown' || !found.length || (goals(after.rows).length > 0 && isHidden(after.rows));
    if (marked && wallActions(after.lines).get(goalId) === status) return 'changed';
  } catch (error) {
    console.error('wall status', JSON.stringify({ goalId, detail: String(error).slice(0, 300) }));
  }
  return 'unconfirmed';
}
