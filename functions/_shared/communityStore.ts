/**
 * Forms and Give and Take, the I/O half: the master network sheet's `forms`, `form_responses` and
 * `give_take` tabs, plus the Intake Queue item each answer, ask and offer also gets ("Answers land
 * in the Network OS review queue, next to the people and introductions already there").
 * Every decision lives in community.ts; this file only reads and writes.
 */

import { appendRecord, batchReadPhysicalRows, COMMUNITY_TABS, createMissingTabs, deletePhysicalRows, readTabPhysicalRows, updateRecordByRowNumber, type RuntimeEnv, type SheetTab } from './sheets';
import { answerText, dueForDeletion, s, truthy, type Answer, type Row } from './community';
import { json } from './json';
import { requireAuthenticatedUser, type AuthEnv } from './auth';
import { checkSiteFormSecret } from './siteFormContact';

export type CommunityEnv = RuntimeEnv & AuthEnv & { WP_NETWORK_OS_INTAKE_SECRET?: string; WP_NETWORK_OS_INTAKE_ALLOWED_ORIGINS?: string };
export type Physical = { rowNumber: number; record: Row };

/** The three tabs exist (made on first use when the sheet predates them); then read them. */
export async function prepare(env: RuntimeEnv) {
  await createMissingTabs(env, COMMUNITY_TABS);
}

export async function rows(env: RuntimeEnv, tab: SheetTab): Promise<Physical[]> {
  return (await readTabPhysicalRows(env, tab)).map((row) => ({ rowNumber: row.rowNumber, record: row.record as Row }));
}

export function findRow(list: Physical[], key: string, value: string) {
  return value ? list.find((row) => s(row.record[key]) === value) : undefined;
}

export async function append(env: RuntimeEnv, tab: SheetTab, record: Row) {
  await appendRecord(env, tab, record);
  return record;
}

export async function update(env: RuntimeEnv, tab: SheetTab, row: Physical, record: Row) {
  await updateRecordByRowNumber(env, tab, row.rowNumber, record);
  return record;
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
 * Delete whole rows, with their Intake Queue items. Row numbers are read fresh and deleted
 * bottom-up in one batch per tab, so a delete never shifts the next one. Contacts are never
 * touched: "Keep the person's contact in the network list."
 */
type Mine = (record: Row) => boolean;
type Pick = {
  responseIds?: string[]; gtIds?: string[]; intakeIds?: string[]; contactIds?: string[]; formIds?: string[]; goalIds?: string[]; offerIds?: string[];
  // A row chosen by what it says itself: the only way a row with no id (typed by hand) is ever deleted.
  responseRow?: Mine; gtRow?: Mine; offerRow?: Mine;
  // When given, it alone says which goal rows go; goalIds then picks only what hangs off them.
  goalRow?: Mine;
};
// A blank id names no row: matched, it would take every row typed without one, other people's too.
const named = (ids?: string[]) => new Set((ids || []).map((id) => s(id)).filter(Boolean));

export async function deleteRecords(env: RuntimeEnv, pick: Pick) {
  const responseIds = named(pick.responseIds);
  const gtIds = named(pick.gtIds);
  const contactIds = named(pick.contactIds);
  const formIds = named(pick.formIds);
  const [responses, giveTake, intake] = await Promise.all([rows(env, 'form_responses'), rows(env, 'give_take'), rows(env, 'intake_queue')]);
  const doomedResponses = responses.filter((r) => responseIds.has(s(r.record.response_id)) || pick.responseRow?.(r.record));
  const doomedGt = giveTake.filter((r) => gtIds.has(s(r.record.gt_id)) || pick.gtRow?.(r.record));
  const intakeIds = new Set([...doomedResponses, ...doomedGt].map((r) => s(r.record.intake_id)).concat(pick.intakeIds || []).filter(Boolean));
  const doomedIntake = intake.filter((r) => intakeIds.has(s(r.record.intake_id)));
  if (doomedResponses.length) await deletePhysicalRows(env, 'form_responses', doomedResponses.map((r) => r.rowNumber));
  if (doomedGt.length) await deletePhysicalRows(env, 'give_take', doomedGt.map((r) => r.rowNumber));
  if (doomedIntake.length) await deletePhysicalRows(env, 'intake_queue', doomedIntake.map((r) => r.rowNumber));
  const out: Record<string, number> = { form_responses: doomedResponses.length, give_take: doomedGt.length, intake_queue: doomedIntake.length };
  const goalIds = named(pick.goalIds);
  if (goalIds.size) {
    // Keep the goal discoverable for a retry until its extras are gone.
    const extras = (await rows(env, 'goals_2027_extras')).filter((r) => goalIds.has(s(r.record.goal_id)));
    if (extras.length) await deletePhysicalRows(env, 'goals_2027_extras', extras.map((r) => r.rowNumber));
    out.goals_2027_extras = extras.length;
    const wants = (await rows(env, 'goals_2027_wants')).filter((r) => goalIds.has(s(r.record.goal_id)));
    if (wants.length) await deletePhysicalRows(env, 'goals_2027_wants', wants.map((r) => r.rowNumber));
  }
  // An offer goes with its goal, or on its own (a helper's removal, or a TEST offer).
  const offerIds = named(pick.offerIds);
  if (goalIds.size || offerIds.size || pick.offerRow) {
    const told = (await rows(env, 'goals_2027_need_told')).filter((r) => goalIds.has(s(r.record.goal_id)));
    if (told.length) await deletePhysicalRows(env, 'goals_2027_need_told', told.map((r) => r.rowNumber));
    const needs = (await rows(env, 'goals_2027_needs')).filter((r) => goalIds.has(s(r.record.goal_id)));
    if (needs.length) await deletePhysicalRows(env, 'goals_2027_needs', needs.map((r) => r.rowNumber));
    out.goals_2027_needs = needs.length;
    const doomed = (await rows(env, 'goals_2027_help_offers')).filter((r) => goalIds.has(s(r.record.goal_id)) || offerIds.has(s(r.record.offer_id)) || pick.offerRow?.(r.record));
    if (doomed.length) await deletePhysicalRows(env, 'goals_2027_help_offers', doomed.map((r) => r.rowNumber));
    out.goals_2027_help_offers = doomed.length;
  }
  // The goal row goes last, after everything that hangs off it.
  if (goalIds.size || pick.goalRow) {
    const goalRow = pick.goalRow || ((record: Row) => goalIds.has(s(record.goal_id)));
    const doomed = (await rows(env, 'goals_2027')).filter((r) => goalRow(r.record));
    if (doomed.length) await deletePhysicalRows(env, 'goals_2027', doomed.map((r) => r.rowNumber));
    out.goals_2027 = doomed.length;
  }
  // Only the named-test-entry clear (contacts) and the retention proof (its own TEST forms) pass these.
  if (contactIds.size) {
    const doomed = (await rows(env, 'contacts')).filter((r) => contactIds.has(s(r.record.contact_id)));
    if (doomed.length) await deletePhysicalRows(env, 'contacts', doomed.map((r) => r.rowNumber));
    out.contacts = doomed.length;
  }
  if (formIds.size) {
    const doomed = (await rows(env, 'forms')).filter((r) => formIds.has(s(r.record.form_id)));
    if (doomed.length) await deletePhysicalRows(env, 'forms', doomed.map((r) => r.rowNumber));
    out.forms = doomed.length;
  }
  return out;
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
  const formRows = forms.map((r) => r.record);
  const deleted = due.responseIds.length || due.gtIds.length ? await deleteRecords(env, {
    ...due,
    // A due row typed by hand has no id: it goes by its own dates, and takes no other blank row with it.
    responseRow: (record) => !s(record.response_id) && dueForDeletion(formRows, [record], [], now).responseIds.length > 0,
    gtRow: (record) => !s(record.gt_id) && dueForDeletion(formRows, [], [record], now).gtIds.length > 0
  }) : { form_responses: 0, give_take: 0, intake_queue: 0 };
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
    await runRetention(env);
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

/** The goal rows a delete kept because nothing proves whose they are, named for a hand check. */
async function keptForHandCheck(env: RuntimeEnv, shared: Set<string>, noOwner?: (tab: SheetTab, record: Record<string, string>) => boolean) {
  const tabs = await batchReadPhysicalRows(env, GOAL_TABS_2027);
  return GOAL_TABS_2027.flatMap((tab) => (tabs[tab] || [])
    .filter((r) => Object.values(r.record).some((value) => s(value)) && (shared.has(s(r.record.goal_id)) || noOwner?.(tab, r.record)))
    .map((r) => `${tab} row ${r.rowNumber}${s(r.record.name) ? ` (${s(r.record.name)})` : ''}`));
}

/** Every TEST entry (the end-to-end test's fake answers, asks and offers), with its intake items. */
export async function clearTestEntries(env: RuntimeEnv) {
  await createMissingTabs(env, GOAL_TABS_2027);
  const goals = await rows(env, 'goals_2027');
  const test: Mine = (record) => truthy(record.test);
  const picked = pickGoals(goals, (record) => truthy(record.test));
  const deleted = await deleteRecords(env, { goalIds: picked.goalIds, goalRow: picked.goalRow, offerRow: test, responseRow: test, gtRow: test });
  return { ...deleted, kept: await keptForHandCheck(env, picked.shared) };
}

/** "When someone emails asking to be removed": every answer, ask and offer from that address. */
export async function removePerson(env: RuntimeEnv, email: string) {
  const address = email.trim().toLowerCase();
  await createMissingTabs(env, GOAL_TABS_2027);
  const goals = await rows(env, 'goals_2027');
  const from: Mine = (record) => s(record.email).toLowerCase() === address;
  const picked = pickGoals(goals, (record) => (s(record.email) ? from(record) : null));
  const deleted = await deleteRecords(env, {
    goalIds: picked.goalIds, goalRow: picked.goalRow,
    offerRow: (record) => s(record.helper_email).toLowerCase() === address,
    responseRow: from, gtRow: from
  });
  // No email, or (on a side tab) no goal_id: it cannot be told whose the row is, so it stays.
  const noOwner = (tab: SheetTab, record: Record<string, string>) => (tab === 'goals_2027' ? !s(record.email)
    : !s(record.goal_id) && !s(record.helper_email));
  return { ...deleted, kept: await keptForHandCheck(env, picked.shared, noOwner) };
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

/** A Sheets failure in plain words, never a stack. */
export function storeUnavailable(error: unknown) {
  const detail = error instanceof Error ? error.message : String(error);
  const quota = /429|RATE_LIMIT|RESOURCE_EXHAUSTED/.test(detail);
  const notConfigured = /not configured/i.test(detail);
  const message = quota
    ? 'Google Sheets is busy. Wait a minute and try again.'
    : notConfigured
      ? 'This Network OS has no Google Sheet connected, so nothing can be read or saved here.'
      : 'Could not reach the master network sheet. Nothing was changed. Try again in a minute.';
  console.error('community store', JSON.stringify({ detail: detail.slice(0, 300) }));
  return json({ ok: false, error: message, error_code: quota ? 'SHEETS_BUSY' : notConfigured ? 'SHEETS_NOT_CONFIGURED' : 'SHEETS_UNAVAILABLE' }, { status: quota ? 429 : 503 });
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
