/**
 * Forms and Give and Take, the I/O half: the master network sheet's `forms`, `form_responses` and
 * `give_take` tabs, plus the Intake Queue item each answer, ask and offer also gets ("Answers land
 * in the Network OS review queue, next to the people and introductions already there").
 * Every decision lives in community.ts; this file only reads and writes.
 */

import { appendRecord, appendRecords, COMMUNITY_TABS, createMissingTabs, deleteChosenRows, readTabPhysicalRows, SheetsChangeError, TAB_HEADERS, type PhysicalRow, type RuntimeEnv, type SheetTab, type TabRows } from './sheets';
import { answerText, dueForDeletion, latestById, s, truthy, type Answer, type Row } from './community';
import { json } from './json';
import { requireAuthenticatedUser, type AuthEnv } from './auth';
import { checkSiteFormSecret } from './siteFormContact';

export type CommunityEnv = RuntimeEnv & AuthEnv & { WP_NETWORK_OS_INTAKE_SECRET?: string; WP_NETWORK_OS_INTAKE_ALLOWED_ORIGINS?: string };
export type Physical = { rowNumber: number; record: Row };

/** The three tabs exist (made on first use when the sheet predates them); then read them. */
export async function prepare(env: RuntimeEnv) {
  await createMissingTabs(env, COMMUNITY_TABS);
}

// Forms, answers and asks are never rewritten in place: a change is a new row, and the newest row of an
// id is the record. A row written by position can land on someone else's once a row above it is deleted.
const VERSION_ID: Partial<Record<SheetTab, string>> = { forms: 'form_id', form_responses: 'response_id', give_take: 'gt_id' };

/** The id a row typed by hand (no id) takes once it is changed: the same words always give the same id. */
function typedKey(record: Row) {
  const words = JSON.stringify(Object.keys(record).sort().filter((key) => s(record[key])).map((key) => [key, s(record[key])]));
  let a = 0x811c9dc5;
  let b = 0x01000193;
  for (let i = 0; i < words.length; i += 1) {
    a = Math.imul(a ^ words.charCodeAt(i), 16777619);
    b = Math.imul(b ^ words.charCodeAt(i), 2246822519);
  }
  return `typed_${(a >>> 0).toString(16).padStart(8, '0')}${(b >>> 0).toString(16).padStart(8, '0')}`;
}

/** Each row's id in this tab: its own, or for a row typed without one and changed since, its typed id. */
function idsIn(tab: SheetTab, list: Physical[]) {
  const column = VERSION_ID[tab]!;
  const typed = new Set(list.map((row) => s(row.record[column])).filter((id) => id.startsWith('typed_')));
  return (row: Physical) => {
    const id = s(row.record[column]);
    if (id || !typed.size) return id;
    const key = typedKey(row.record);
    return typed.has(key) ? key : '';
  };
}

const writtenAt = (record: Row) => Date.parse(s(record.updated_at) || s(record.created_at)) || 0;
const filled = (row: Physical) => Object.values(row.record).some((value) => s(value));

/** The newest row of each id. A row typed by hand and never changed stands on its own. */
function currentRows(tab: SheetTab, list: Physical[]): Physical[] {
  const id = idsIn(tab, list);
  return latestById(list.filter(filled).map((row) => ({ key: id(row) || `row ${row.rowNumber}`, updated_at: row.record.updated_at, created_at: row.record.created_at, row })), 'key')
    .map((entry) => entry.row);
}

export async function rows(env: RuntimeEnv, tab: SheetTab): Promise<Physical[]> {
  const list = (await readTabPhysicalRows(env, tab)).map((row) => ({ rowNumber: row.rowNumber, record: row.record as Row }));
  return VERSION_ID[tab] ? currentRows(tab, list) : list;
}

export function findRow(list: Physical[], key: string, value: string) {
  return value ? list.find((row) => s(row.record[key]) === value) : undefined;
}

export async function append(env: RuntimeEnv, tab: SheetTab, record: Row) {
  await appendRecord(env, tab, record);
  return record;
}

/**
 * Change forms, answers or asks by adding their new rows, all in one write. The tab is then read again:
 * if one of them was deleted or changed by someone else in the meantime, these rows are taken out again
 * and the change is refused. `from` is the row the change was made from. Returns the records written.
 */
export async function addVersions(env: RuntimeEnv, tab: SheetTab, changes: Array<{ from: Physical; record: Row }>): Promise<Row[]> {
  if (!changes.length) return [];
  const column = VERSION_ID[tab]!;
  const ours = changes.map(({ from, record }) => ({
    ...record,
    [column]: s(from.record[column]) || typedKey(from.record),
    // Always later than the row it replaces, even on a server whose clock runs behind.
    updated_at: new Date(Math.max(Date.now(), writtenAt(from.record) + 1)).toISOString()
  }) as Row);
  const { records: written } = await appendRecords(env, tab, ours);
  // Ours are the rows that read as Google said it stored them: it rewrites some values ("true" comes back
  // "TRUE"), so what was sent is not what is read.
  const isOurs = (record: Row) => written.some((mine) => TAB_HEADERS[tab].every((header) => s(record[header]) === s((mine as Row)[header])));
  try {
    const after = (await readTabPhysicalRows(env, tab)).map((row) => ({ rowNumber: row.rowNumber, record: row.record as Row }));
    const id = idsIn(tab, after);
    const clash = changes.some(({ from }, index) => {
      const others = after.filter((row) => id(row) === ours[index][column] && !isOurs(row.record));
      return !others.length || others.some((row) => writtenAt(row.record) > writtenAt(from.record));
    });
    if (!clash) return ours;
    await deleteChosenRows(env, [tab], (snapshot) => ({ [tab]: (snapshot[tab] || []).filter((row) => isOurs(row.record)) }));
  } catch (error) {
    // Our rows are in the sheet, and whether they should stay could not be settled.
    throw new SheetsChangeError('SHEETS_UNCONFIRMED', error instanceof Error ? error.message : String(error));
  }
  throw new SheetsChangeError('SHEETS_CHANGED_ELSEWHERE', tab);
}

/** The person's form answers or Give and Take words as one Intake Queue item, waiting for review. */
export function intakeRow(input: { intakeId: string; now: string; source: 'site_form_answers' | 'give_and_take'; captureType: string; subject: string; trigger: string; name: string; email: string; lines: string[]; test: boolean; newsletter: string }) {
  const raw = [input.test ? 'TEST ENTRY (preview test, not a real person)' : '', ...input.lines, `Newsletter box: ${input.newsletter === 'yes' ? 'ticked' : 'not ticked'}`].filter(Boolean).join('\n');
  return {
    intake_id: input.intakeId, created_at: input.now, updated_at: input.now,
    source: input.source, capture_type: input.captureType, captured_by: 'joinwestpeek.com', source_user_email: input.email,
    source_trigger: input.trigger, trigger_intent: 'relationship_routing', person_type: 'unknown', deal_flow_prospect: 'unknown',
    raw_text: raw, email_subject: input.subject, email_from: input.email,
    parsed_name: input.name, parsed_email: input.email, parsed_notes: raw.slice(0, 1000),
    ai_summary: input.subject, human_review_required: 'true', execution_allowed: 'false', review_status: 'pending_human_review',
    internal_data_trace: JSON.stringify([{ stage: input.source, status: 'passed', detail: 'kept for review; no contact made and nothing sent' }])
  };
}

export function answerLines(answers: Answer[]) {
  return answers.map((a) => `${a.label}: ${answerText(a.value) || '(left blank)'}`);
}

/**
 * Delete whole rows, with their Intake Queue items. The rows are chosen by what they say, from one read
 * made just before the one write that removes them (deleteChosenRows). Contacts are never touched:
 * "Keep the person's contact in the network list."
 */
type Mine = (record: Row) => boolean;
type Pick = {
  responseIds?: string[]; gtIds?: string[]; intakeIds?: string[]; contactIds?: string[]; formIds?: string[]; goalIds?: string[]; offerIds?: string[];
  // A row chosen by what it says itself: the only way a row with no id (typed by hand) is ever deleted.
  responseRow?: Mine; gtRow?: Mine; offerRow?: Mine;
  // When given, it alone says which goal rows go; goalIds then picks only what hangs off them.
  goalRow?: Mine;
  // Which goals are theirs, decided on the rows as they stand at the delete (pickGoals).
  goalsOf?: (record: Row) => boolean | null;
  // Delete whatever the retention rules say is due at this time, decided on the rows as they stand.
  retentionAt?: string;
};
// A blank id names no row: matched, it would take every row typed without one, other people's too.
const named = (ids?: string[]) => new Set((ids || []).map((id) => s(id)).filter(Boolean));

const emailOf = (record: Row) => s(record.email).toLowerCase();

/**
 * The rows `matched` picks, plus every other row of the same id (an older version would otherwise come
 * back as the record). A row of that id under another email is somebody else's and stays.
 */
function withVersions(tab: SheetTab, list: Physical[], matched: (row: Physical, id: string) => boolean) {
  const id = idsIn(tab, list);
  const hit = new Set(list.filter((row) => matched(row, id(row))));
  const emails = new Map<string, Set<string>>();
  for (const row of hit) if (id(row)) emails.set(id(row), (emails.get(id(row)) || new Set()).add(emailOf(row.record)));
  return list.filter((row) => hit.has(row) || (emails.has(id(row)) && (tab === 'forms' || !emailOf(row.record) || emails.get(id(row))!.has(emailOf(row.record)))));
}

async function deleteMatching(env: RuntimeEnv, pick: Pick) {
  const responseIds = named(pick.responseIds);
  const gtIds = named(pick.gtIds);
  const contactIds = named(pick.contactIds);
  const formIds = named(pick.formIds);
  const offerIds = named(pick.offerIds);
  const intakeIds = named(pick.intakeIds);
  const goalIds = named(pick.goalIds);
  // One id on rows that say both "theirs" and "not theirs": nothing hanging off it can be told apart.
  const shared = new Set<string>();

  const goals = Boolean(goalIds.size || pick.goalRow || pick.goalsOf);
  const sides = Boolean(goalIds.size || pick.goalsOf);
  const offers = Boolean(sides || offerIds.size || pick.offerRow);
  const tabs: SheetTab[] = ['form_responses', 'give_take', 'intake_queue'];
  if (sides) tabs.push('goals_2027_extras', 'goals_2027_wants');
  if (offers) tabs.push('goals_2027_need_told', 'goals_2027_needs', 'goals_2027_help_offers');
  if (goals) tabs.push('goals_2027');
  if (contactIds.size) tabs.push('contacts');
  if (formIds.size || pick.retentionAt) tabs.push('forms');

  const choose = (snapshot: TabRows): TabRows => {
    const list = (tab: SheetTab) => (snapshot[tab] || []) as Physical[];
    const blankDue = new Set<Physical>();
    if (pick.retentionAt) {
      const forms = currentRows('forms', list('forms')).map((r) => r.record);
      const responses = currentRows('form_responses', list('form_responses'));
      const giveTake = currentRows('give_take', list('give_take'));
      const due = dueForDeletion(forms, responses.map((r) => r.record), giveTake.map((r) => r.record), pick.retentionAt);
      for (const id of due.responseIds.filter(Boolean)) responseIds.add(id);
      for (const id of due.gtIds.filter(Boolean)) gtIds.add(id);
      // A due row typed by hand has no id: it goes by its own dates, and takes no other blank row with it.
      for (const r of responses) if (!s(r.record.response_id) && dueForDeletion(forms, [r.record], [], pick.retentionAt).responseIds.length) blankDue.add(r);
      for (const r of giveTake) if (!s(r.record.gt_id) && dueForDeletion(forms, [], [r.record], pick.retentionAt).gtIds.length) blankDue.add(r);
    }
    const out: TabRows = {};
    const take = (tab: SheetTab, found: Physical[]) => { out[tab] = found as PhysicalRow[]; };
    take('form_responses', withVersions('form_responses', list('form_responses'), (r, id) => responseIds.has(id) || blankDue.has(r) || Boolean(pick.responseRow?.(r.record))));
    take('give_take', withVersions('give_take', list('give_take'), (r, id) => gtIds.has(id) || blankDue.has(r) || Boolean(pick.gtRow?.(r.record))));
    for (const row of [...out.form_responses!, ...out.give_take!]) if (s(row.record.intake_id)) intakeIds.add(s(row.record.intake_id));
    take('intake_queue', list('intake_queue').filter((r) => intakeIds.has(s(r.record.intake_id))));

    let goalRow = pick.goalRow || ((record: Row) => goalIds.has(s(record.goal_id)));
    if (pick.goalsOf) {
      const picked = pickGoals(list('goals_2027'), pick.goalsOf);
      for (const id of picked.goalIds) goalIds.add(id);
      for (const id of picked.shared) shared.add(id);
      goalRow = picked.goalRow;
    }
    const hangs = (r: Physical) => goalIds.has(s(r.record.goal_id)) && !shared.has(s(r.record.goal_id));
    for (const tab of ['goals_2027_extras', 'goals_2027_wants', 'goals_2027_need_told', 'goals_2027_needs'] as const) take(tab, list(tab).filter(hangs));
    // An offer goes with its goal, or on its own (a helper's removal, or a TEST offer).
    take('goals_2027_help_offers', list('goals_2027_help_offers').filter((r) => hangs(r) || offerIds.has(s(r.record.offer_id)) || Boolean(pick.offerRow?.(r.record))));
    take('goals_2027', goals ? list('goals_2027').filter((r) => goalRow(r.record)) : []);
    // Only the named-test-entry clear (contacts) and the retention proof (its own TEST forms) pass these.
    take('contacts', list('contacts').filter((r) => contactIds.has(s(r.record.contact_id))));
    take('forms', withVersions('forms', list('forms'), (_row, id) => formIds.has(id)));
    return out;
  };

  const { deleted, snapshot } = await deleteChosenRows(env, tabs, choose);
  const gone = (tab: SheetTab) => (deleted[tab] || []) as Physical[];
  // One answer, ask or form counts once, however many rows its versions took.
  const answers = (tab: SheetTab) => {
    const id = idsIn(tab, gone(tab));
    return new Set(gone(tab).map((row) => id(row) || JSON.stringify(row.record))).size;
  };
  const out: Record<string, number> = { form_responses: answers('form_responses'), give_take: answers('give_take'), intake_queue: gone('intake_queue').length };
  if (goalIds.size) out.goals_2027_extras = gone('goals_2027_extras').length;
  if (goalIds.size || offerIds.size || pick.offerRow) {
    out.goals_2027_needs = gone('goals_2027_needs').length;
    out.goals_2027_help_offers = gone('goals_2027_help_offers').length;
  }
  if (goalIds.size || pick.goalRow) out.goals_2027 = gone('goals_2027').filter((row) => !isHideMarker(row.record)).length;
  if (contactIds.size) out.contacts = gone('contacts').length;
  if (formIds.size) out.forms = answers('forms');

  // Rows that carry a deleted id under another email: they stayed, so name them.
  const spared = (['form_responses', 'give_take'] as const).flatMap((tab) => {
    const id = idsIn(tab, [...gone(tab), ...((snapshot[tab] || []) as Physical[])]);
    const ids = new Set(gone(tab).map(id).filter(Boolean));
    return ((snapshot[tab] || []) as Physical[]).filter((row) => ids.has(id(row))).map((row) => `${tab} row ${row.rowNumber}`);
  });
  return { out, snapshot, shared, spared };
}

export async function deleteRecords(env: RuntimeEnv, pick: Pick) {
  return (await deleteMatching(env, pick)).out;
}

/** Per sheet, so a preview sheet and the production sheet each keep their own 6-hour clock. */
const lastRetention = new Map<string, { at: number; result: Record<string, unknown> }>();

/**
 * Carry out the retention rules: answers 24 months after their form closed (or 30 days after
 * "Delete answers"), asks and offers 12 months after they ended. Run whenever Forms or Give and
 * Take is opened, on every joinwestpeek.com door call (retentionQuietly), at most every 6 hours
 * per server and sheet, and on "Run retention now"; returns what it did.
 */
export async function runRetention(env: RuntimeEnv, options: { force?: boolean; now?: string } = {}) {
  const key = s(env.GOOGLE_SHEET_ID);
  const last = lastRetention.get(key);
  if (!options.force && last && Date.now() - last.at < 6 * 3600_000) return last.result;
  const now = options.now || new Date().toISOString();
  const [forms, responses, giveTake] = await Promise.all([rows(env, 'forms'), rows(env, 'form_responses'), rows(env, 'give_take')]);
  const due = dueForDeletion(forms.map((r) => r.record), responses.map((r) => r.record), giveTake.map((r) => r.record), now);
  // What goes is decided again at the delete, on the rows as they stand then: an Undo made meanwhile wins.
  const deleted = due.responseIds.length || due.gtIds.length ? await deleteRecords(env, { retentionAt: now }) : { form_responses: 0, give_take: 0, intake_queue: 0 };
  const result = { checked_at: now, checked: { forms: forms.length, form_responses: responses.length, give_take: giveTake.length }, deleted };
  lastRetention.set(key, { at: Date.now(), result });
  return result;
}

/**
 * The retention rules, run from the doors joinwestpeek.com calls on every form page load, answer and
 * board read, so deletion happens on its dates with nobody opening Network OS and no scheduler.
 * Throttled like runRetention. A failure is logged and never fails the door: the person's answer is
 * still saved, and the next call tries again (the throttle is only set on success).
 */
export async function retentionQuietly(env: RuntimeEnv) {
  try {
    // Untracked: a retention delete says nothing about whether this request's own save happened.
    await runRetention({ ...env, written: undefined });
  } catch (error) {
    console.error('community retention', JSON.stringify({ detail: (error instanceof Error ? error.message : String(error)).slice(0, 300) }));
  }
}

const GOAL_TABS_2027: SheetTab[] = ['goals_2027', 'goals_2027_extras', 'goals_2027_wants', 'goals_2027_needs', 'goals_2027_need_told', 'goals_2027_help_offers'];

/**
 * Which goals to delete. `theirs` reads one row: true it says it is theirs, false it says it is not,
 * null it does not say. A goal_id also carried by a row that says "not theirs" is shared: its side rows
 * prove nothing, so only the rows that say "theirs" themselves go.
 */
function pickGoals(goals: Physical[], theirs: (record: Row) => boolean | null) {
  const idsSaying = (answer: boolean) => new Set(goals.filter((r) => theirs(r.record) === answer).map((r) => s(r.record.goal_id)).filter(Boolean));
  const yes = idsSaying(true);
  const no = idsSaying(false);
  // One id on rows that say both: only the rows that say "theirs" go, and the rest are named.
  const shared = new Set([...yes].filter((id) => no.has(id)));
  const own = new Set([...yes].filter((id) => !no.has(id)));
  const goalRow: Mine = (record) => theirs(record) === true || (theirs(record) === null && own.has(s(record.goal_id)));
  return { shared, goalIds: [...own], goalRow };
}

/** What a hide adds to goals_2027: the goal_id and 'hidden', nothing about the person. It is not a goal. */
export const isHideMarker = (record: Row) => s(record.wall_status) === 'hidden' && !['submission_id', 'email', 'name', 'goal'].some((key) => s(record[key]));

/** The goal rows a delete kept because nothing proves whose they are, named for a hand check. */
function keptForHandCheck(tabs: TabRows, shared: Set<string>, noOwner?: (tab: SheetTab, record: Record<string, string>) => boolean) {
  return GOAL_TABS_2027.flatMap((tab) => (tabs[tab] || [])
    .filter((r) => Object.values(r.record).some((value) => s(value)) && (shared.has(s(r.record.goal_id)) || noOwner?.(tab, r.record)))
    .map((r) => `${tab} row ${r.rowNumber}${s(r.record.name) ? ` (${s(r.record.name)})` : ''}`));
}

/** Every TEST entry (the end-to-end test's fake answers, asks and offers), with its intake items. */
export async function clearTestEntries(env: RuntimeEnv) {
  await createMissingTabs(env, GOAL_TABS_2027);
  const test: Mine = (record) => truthy(record.test);
  const { out, snapshot, shared, spared } = await deleteMatching(env, { goalsOf: (record) => truthy(record.test), offerRow: test, responseRow: test, gtRow: test });
  return { ...out, kept: [...spared, ...keptForHandCheck(snapshot, shared)] };
}

/** "When someone emails asking to be removed": every answer, ask and offer from that address. */
export async function removePerson(env: RuntimeEnv, email: string) {
  const address = email.trim().toLowerCase();
  await createMissingTabs(env, GOAL_TABS_2027);
  const from: Mine = (record) => emailOf(record) === address;
  const { out, snapshot, shared, spared } = await deleteMatching(env, {
    goalsOf: (record) => (s(record.email) ? from(record) : null),
    offerRow: (record) => s(record.helper_email).toLowerCase() === address,
    responseRow: from, gtRow: from
  });
  // No email, or (on a side tab) no goal_id: it cannot be told whose the row is, so it stays.
  const noOwner = (tab: SheetTab, record: Record<string, string>) => (tab === 'goals_2027' ? !s(record.email) && !isHideMarker(record)
    : !s(record.goal_id) && !s(record.helper_email));
  return { ...out, kept: [...spared, ...keptForHandCheck(snapshot, shared, noOwner)] };
}

/**
 * The signed-in operator, or a 401 Response. Every Forms and Give and Take screen API goes through
 * this as well as the middleware, so a route can never be reached by a missing middleware entry.
 */
export async function operator(request: Request, env: AuthEnv): Promise<{ email: string } | Response> {
  try {
    const user = await requireAuthenticatedUser(request, env);
    return { email: user.email };
  } catch {
    return json({ ok: false, error: 'Sign in to Network OS first.' }, { status: 401 });
  }
}

/** A request that keeps count of its own writes, so a failure after one is never "Nothing was changed". */
export const tracked = <T extends RuntimeEnv>(env: T): T => ({ ...env, written: { any: false } });

// A write that may have happened: refused with a server fault, unanswered, or answered with something unexpected.
const WRITE_IN_DOUBT = /SHEETS_READBACK_STALE|SHEETS_APPEND_SHIFTED|SHEETS_WRITE_NO_ANSWER|SHEETS_(APPEND|UPDATE)_FAILED:\w+:5/;

/** A Sheets failure in plain words, never a stack. Pass the `tracked` env where a request writes more than once. */
export function storeUnavailable(error: unknown, env?: RuntimeEnv) {
  const detail = error instanceof Error ? error.message : String(error);
  console.error('community store', JSON.stringify({ detail: detail.slice(0, 300) }));
  const answer = (status: number, error_code: string, message: string) => json({ ok: false, error: message, error_code }, { status });
  const code = error instanceof SheetsChangeError ? error.code : '';
  if (code === 'SHEETS_CHANGED_ELSEWHERE') return answer(409, code, 'Someone else changed or deleted this at the same moment, so your change was not made. Refresh and try again.');
  if (code === 'SHEETS_ROWS_MOVED') return answer(409, code, 'Nothing was deleted: the sheet changed while this was running (someone else may have been deleting). Refresh, check the list and try again.');
  if (code === 'SHEETS_UNCONFIRMED' || env?.written?.any || WRITE_IN_DOUBT.test(detail)) {
    return answer(503, 'SHEETS_UNCONFIRMED', 'The master network sheet did not confirm this. Some or all of it may have been saved or deleted. Refresh and check before trying again.');
  }
  if (/429|RATE_LIMIT|RESOURCE_EXHAUSTED/.test(detail)) return answer(429, 'SHEETS_BUSY', 'Google Sheets is busy. Wait a minute and try again.');
  if (/not configured/i.test(detail)) return answer(503, 'SHEETS_NOT_CONFIGURED', 'This Network OS has no Google Sheet connected, so nothing can be read or saved here.');
  return answer(503, 'SHEETS_UNAVAILABLE', 'Could not reach the master network sheet. Nothing was changed. Try again in a minute.');
}

export function csvResponse(name: string, body: string) {
  return new Response(`﻿${body}`, { headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="${name}"`, 'cache-control': 'no-store' } });
}

export { json };

/**
 * The joinwestpeek.com doors' gate: the same shared secret and header the site-form door uses
 * (`x-wp-network-os-intake-secret`, WP_NETWORK_OS_INTAKE_SECRET). No session: lead.js calls them
 * server to server. Returns a refusal Response, or null to go on.
 */
export function doorGate(request: Request, env: CommunityEnv): Response | null {
  const verdict = checkSiteFormSecret(request.headers, env);
  if (verdict.ok) return null;
  return json({ ok: false, error_code: verdict.error_code, message: verdict.message }, { status: verdict.status });
}
