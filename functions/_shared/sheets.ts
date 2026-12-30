import { serializeCell } from './sheetCell';
import { json } from './json';
import { GOOGLE_PRIVATE_KEY_INVALID_FORMAT, isGooglePrivateKeyFormatError, signGoogleServiceAccountJwt } from './googlePrivateKey';

export interface RuntimeEnv {
  GOOGLE_SHEET_ID?: string;
  GOOGLE_SERVICE_ACCOUNT_EMAIL?: string;
  GOOGLE_PRIVATE_KEY?: string;
  // Set when a request starts to keep track (communityStore `tracked`): true once any row has been written,
  // so a later failure is never answered with "Nothing was changed".
  written?: { any: boolean };
}

const PROOF_HEADERS = ['proof_run_id', 'proof_test_id', 'proof_fixture', 'proof_status', 'proof_created_at', 'proof_expires_at', 'proof_cleaned_at', 'proof_cleanup_run_id'] as const;

export const TAB_HEADERS = {
  intake_queue: ['intake_id', 'created_at', 'updated_at', 'source', 'capture_type', 'captured_by', 'source_user_email', 'source_file_name', 'source_file_type', 'gmail_message_id', 'gmail_thread_id', 'gmail_rfc_message_id', 'gmail_ingestion_key', 'source_mailbox', 'source_trigger', 'trigger_intent', 'person_type', 'deal_flow_prospect', 'deal_context', 'raw_text', 'email_subject', 'email_from', 'email_to', 'email_date', 'parsed_name', 'parsed_email', 'parsed_phone', 'parsed_company', 'parsed_title', 'parsed_website', 'parsed_notes', 'parsed_owner', 'parsed_touch', 'parsed_priority', 'parsed_due', 'parsed_needs_touch', 'extracted_text', 'transcript_text', 'missing_fields', 'ai_summary', 'ai_confidence', 'internal_data_trace', 'human_review_required', 'execution_allowed', 'review_status', 'reviewed_by', 'reviewed_at', 'converted_contact_id', 'attached_contact_id', 'dismiss_reason', 'event_id', 'event_name', 'event_slug', 'profile_id', 'database_write_status', 'profile_capture_intake_id', 'ai_persona', 'network_intake', 'follow_up_guaranteed', 'investment_decision', ...PROOF_HEADERS],
  contacts: ['contact_id', 'created_at', 'updated_at', 'status', 'full_name', 'email', 'company', 'person_type', 'deal_flow_prospect', 'relationship_type', 'relationship_owner', 'priority', 'tags', 'context_summary', 'dealflow_relevance', 'founder_relevance', 'touch_needed', 'touch_status', 'created_by', 'updated_by', ...PROOF_HEADERS],
  approvals: ['approval_id', 'created_at', 'updated_at', 'approval_type', 'source_entity_type', 'source_entity_id', 'requested_by', 'assigned_to', 'relationship_owner', 'status', 'risk_level', 'suggested_payload', 'approved_by', 'approved_at', 'rejected_by', 'rejected_at', ...PROOF_HEADERS],
  notifications: ['notification_id', 'created_at', 'updated_at', 'recipient_email', 'notification_type', 'channel', 'subject', 'body_preview', 'entity_type', 'entity_id', 'priority', 'status', 'sent_at', 'read_at', 'resolved_at', 'failure_reason', ...PROOF_HEADERS],
  ai_suggestions: ['suggestion_id', 'created_at', 'updated_at', 'suggestion_type', 'source_entity_type', 'source_entity_id', 'confidence', 'status', 'suggested_payload', 'reasoning_summary', 'reviewed_by', 'reviewed_at', 'applied_entity_type', 'applied_entity_id', 'created_by_agent', ...PROOF_HEADERS],
  relationship_touches: ['touch_id', 'created_at', 'updated_at', 'contact_id', 'contact_email', 'recipient_name', 'recipient_email', 'company', 'owner', 'reason', 'priority', 'due_date', 'status', 'method', 'card_type', 'card_title', 'draft_message', 'email_subject', 'email_body', 'approval_required', 'execution_allowed', 'internal_data_trace', 'created_by', 'updated_by', 'fulfillment_mode', 'fulfillment_status', 'vendor_name', 'vendor_url', 'vendor_fit', 'vendor_note', 'external_order_id', 'sent_at', 'fulfillment_notes', ...PROOF_HEADERS],
  introductions: ['intro_id', 'created_at', 'updated_at', 'status', 'mode', 'requester_email', 'person_a_id', 'person_a_name', 'person_a_email', 'person_a_company', 'person_a_external', 'person_b_id', 'person_b_name', 'person_b_email', 'person_b_company', 'need_text', 'match_score', 'ai_confidence', 'rationale', 'rationale_a', 'rationale_b', 'etiquette', 'draft_subject', 'draft_body', 'ask_first_subject', 'ask_first_body', 'approval_id', 'approved_by', 'approved_at', 'sent_at', 'sent_from', 'gmail_message_id', 'gmail_thread_id', 'permission_sent_at', 'permission_confirmed_at', 'permission_confirmed_by', 'send_error', 'decline_reason', 'dismissed_reason', 'touch_id_a', 'touch_id_b', 'internal_data_trace', 'created_by', 'updated_by', ...PROOF_HEADERS],
  oauth_tokens: ['token_id', 'created_at', 'updated_at', 'provider', 'user_email', 'scope', 'token_type', 'expires_in', 'encrypted_payload', 'encryption_iv', 'encryption_algorithm', 'status', ...PROOF_HEADERS],
  events: ['event_id', 'created_at', 'updated_at', 'event_name', 'event_slug', 'event_date', 'location', 'owner_email', 'status', 'notes', 'public_form_enabled', 'public_form_url', ...PROOF_HEADERS],
  event_attendees: ['event_attendee_id', 'event_id', 'event_name', 'event_slug', 'created_at', 'updated_at', 'public_name', 'public_email', 'public_company', 'public_title', 'public_phone', 'public_linkedin', 'public_interest', 'private_context', 'private_voice_transcript', 'ai_summary', 'review_status', 'confidence', 'missing_fields', 'source_type', 'created_by', 'source_intake_id', 'consent_follow_up', ...PROOF_HEADERS],
  provider_replay_guard: ['replay_id', 'created_at', 'provider', 'signature_hash', 'submitted_at', 'source_ip', 'status', ...PROOF_HEADERS],
  forms: ['form_id', 'created_at', 'updated_at', 'slug', 'title', 'intro', 'kind', 'status', 'questions_json', 'published_at', 'closed_at', 'created_by', 'updated_by', ...PROOF_HEADERS],
  form_responses: ['response_id', 'created_at', 'updated_at', 'form_id', 'form_slug', 'form_title', 'form_updated_at', 'submission_id', 'host', 'name', 'email', 'answers_json', 'newsletter', 'email_confirmed_at', 'intake_id', 'test', 'delete_requested_at', 'delete_requested_by', ...PROOF_HEADERS],
  goals_2027: ['goal_id', 'created_at', 'updated_at', 'submission_id', 'contact_id', 'host', 'name', 'email', 'city', 'describe', 'goal', 'wall_name', 'intro_opt_in', 'wall_status', 'test', ...PROOF_HEADERS],
  goals_2027_extras: ['goal_id', 'created_at', 'updated_at', 'offer_help', 'work', 'linkedin', 'instagram', 'website', ...PROOF_HEADERS],
  goals_2027_wants: ['goal_id', 'created_at', 'updated_at', 'wants', 'ways', 'next_step', 'pain_point', 'industry', ...PROOF_HEADERS],
  goals_2027_needs: ['goal_id', 'created_at', 'updated_at', 'need', ...PROOF_HEADERS],
  goals_2027_need_told: ['goal_id', 'created_at', 'updated_at', 'told', ...PROOF_HEADERS],
  goals_2027_help_offers: ['offer_id', 'created_at', 'updated_at', 'submission_id', 'goal_id', 'helper_goal_id', 'goal_owner_name', 'goal', 'need', 'helper_name', 'helper_email', 'how_they_can_help', 'matched', 'matched_at', 'matched_by', 'test', ...PROOF_HEADERS],
  goals_2027_actions: ['action_id', 'goal_id', 'offer_id', 'action', 'at', 'by', ...PROOF_HEADERS],
  give_take: ['gt_id', 'created_at', 'updated_at', 'kind', 'public_id', 'ask_public_id', 'status', 'name', 'email', 'words', 'public_words', 'help_kind', 'share_consent_at', 'newsletter', 'email_confirmed_at', 'reviewer', 'reviewed_by', 'reviewed_at', 'business_only_confirmed', 'both_said_yes_at', 'introduced_at', 'intro_note', 'ended_at', 'intake_id', 'host', 'submission_id', 'test', ...PROOF_HEADERS]
} as const;

/**
 * The three tabs Forms and Give and Take keep (Scooter, 28 Nov 2026). They are NEW tabs: a sheet
 * that predates them simply does not have them yet, so `createMissingTabs` makes each one that is
 * absent, with its exact header row, before the first read. A tab that exists but holds no cell at
 * all (made by hand, or a create whose header write failed) gets the same header row: on 10 Dec 2026
 * give_take and form_responses had no header and every Forms and Give and Take call answered 503.
 * A tab with any value in it is never written — wrong headers still fail closed with
 * SHEETS_SCHEMA_MISMATCH.
 */
export const COMMUNITY_TABS = ['forms', 'form_responses', 'give_take'] as const satisfies readonly SheetTabName[];
type SheetTabName = keyof typeof TAB_HEADERS;

export type SheetTab = keyof typeof TAB_HEADERS;

type TokenCache = { token: string; expiresAt: number; cacheKey: string };
let serviceAccountTokenCache: TokenCache | null = null;
const recentlyValidatedHeaders = new Map<string, number>();

export function assertSheetsConfigured(env: RuntimeEnv) {
  const missing = ['GOOGLE_SHEET_ID', 'GOOGLE_SERVICE_ACCOUNT_EMAIL', 'GOOGLE_PRIVATE_KEY'].filter((key) => !env[key as keyof RuntimeEnv]);
  if (missing.length) throw new Error(`Google Sheets runtime is not configured. Missing: ${missing.join(', ')}`);
}

export async function appendRecord(env: RuntimeEnv, tab: SheetTab, record: Record<string, unknown>) {
  const { records, ...out } = await appendRecords(env, tab, [record]);
  return { ...out, record: records[0] };
}

/** Several rows of one tab in ONE write: all of them are added, or none. Nothing already there is touched. */
export async function appendRecords(env: RuntimeEnv, tab: SheetTab, records: Record<string, unknown>[]) {
  assertSheetsConfigured(env);
  const token = await getServiceAccountToken(env);
  await validateTabHeaders(env, token, tab);
  const headers = TAB_HEADERS[tab];
  const values = records.map((record) => {
    const unknownKeys = Object.keys(record).filter((key) => !headers.includes(key as never));
    if (unknownKeys.length) throw new Error(`SHEETS_ROW_MAPPING_FAILED:${tab}:unknown_keys:${unknownKeys.join(',')}`);
    const row = headers.map((header) => serializeCell(record[header]));
    if (row.length !== headers.length) throw new Error(`SHEETS_ROW_MAPPING_FAILED:${tab}:row_length`);
    return row;
  });
  // Column A only: Google adds the row beside the last block of cells it finds in this range. With A:ZZ
  // and one blank row in the tab, that block can start mid-row, so each new row landed 16 columns further
  // right, where nothing reads it (28 Dec 2026).
  const range = encodeURIComponent(`${tab}!A:A`);
  const response = await sheetsFetch(env, token, `values/${range}:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS&includeValuesInResponse=true`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ values })
  });
  const text = await response.text().catch(() => '');
  if (!response.ok) throw new Error(`SHEETS_APPEND_FAILED:${tab}:${response.status}:${text}`);
  if (env.written) env.written.any = true;
  let payload: { updates?: { updatedRange?: string; updatedData?: { values?: string[][] } } };
  // Google accepted the rows; an answer cut off on the way back leaves them unconfirmed, not unwritten.
  try { payload = JSON.parse(text); } catch { throw new Error(`SHEETS_READBACK_STALE:${tab}:unreadable_answer`); }
  const updatedRange = payload.updates?.updatedRange || '';
  const rowNumber = Number(updatedRange.match(/!(?:[A-Z]+)(\d+):/)?.[1] || updatedRange.match(/!(?:[A-Z]+)(\d+)/)?.[1] || 0);
  if (!rowNumber) throw new Error(`SHEETS_READBACK_STALE:${tab}:missing_updated_range`);
  if (!/!A\d+(?::|$)/.test(updatedRange)) throw new Error(`SHEETS_APPEND_SHIFTED:${tab}:${updatedRange}`);
  const readback = records.map((record, index) => writtenRow(tab, record, payload.updates?.updatedData?.values?.[index]));
  return { ...payload, row_number: rowNumber, records: readback };
}

/** One cell, on a row number this request has just read. No other cell is written. */
export async function updateCell(env: RuntimeEnv, tab: SheetTab, rowNumber: number, header: string, value: string) {
  assertSheetsConfigured(env);
  const column = TAB_HEADERS[tab].indexOf(header as never) + 1;
  if (!Number.isInteger(rowNumber) || rowNumber < 2 || !column) throw new Error(`SHEETS_ROW_MAPPING_FAILED:${tab}:invalid_cell`);
  const token = await getServiceAccountToken(env);
  await validateTabHeaders(env, token, tab);
  const at = `${columnName(column)}${rowNumber}`;
  const response = await sheetsFetch(env, token, `values/${encodeURIComponent(`${tab}!${at}:${at}`)}?valueInputOption=USER_ENTERED`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ values: [[serializeCell(value)]] })
  });
  if (!response.ok) throw new Error(`SHEETS_UPDATE_FAILED:${tab}:${response.status}:${await response.text()}`);
  if (env.written) env.written.any = true;
}

/** The row as Google says it now stands, from the write's own answer. No answer, or another row's: the write is unproven. */
function writtenRow(tab: SheetTab, record: Record<string, unknown>, written: string[] | undefined) {
  const readback = rowToObject([...TAB_HEADERS[tab]], written || []);
  const uniqueKey = TAB_HEADERS[tab][0];
  if (!written || serializeCell(readback[uniqueKey]) !== serializeCell(record[uniqueKey])) {
    throw new Error(`SHEETS_READBACK_STALE:${tab}:${uniqueKey}`);
  }
  return readback;
}

const createdTabsChecked = new Map<string, number>();

/** Create each listed tab that does not exist yet, with exactly its contract headers. Additive only. */
export async function createMissingTabs(env: RuntimeEnv, tabs: readonly SheetTab[], { recheck = false } = {}) {
  assertSheetsConfigured(env);
  const cacheKey = `${env.GOOGLE_SHEET_ID}:${tabs.join(',')}`;
  if (!recheck && Date.now() - (createdTabsChecked.get(cacheKey) || 0) < 10 * 60_000) return { created: [] as string[] };
  const token = await getServiceAccountToken(env);
  const metadataResponse = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${env.GOOGLE_SHEET_ID}?fields=sheets.properties`, { headers: { Authorization: `Bearer ${token}` } });
  if (!metadataResponse.ok) throw new Error(`SHEETS_METADATA_READ_FAILED:${metadataResponse.status}:${await metadataResponse.text()}`);
  const metadata = await metadataResponse.json() as { sheets?: Array<{ properties?: { title?: string } }> };
  const existing = new Set((metadata.sheets || []).map((sheet) => sheet.properties?.title));
  const missing = tabs.filter((tab) => !existing.has(tab));
  if (missing.length) {
    const create = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${env.GOOGLE_SHEET_ID}:batchUpdate`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ requests: missing.map((tab) => ({ addSheet: { properties: { title: tab, gridProperties: { frozenRowCount: 1, columnCount: TAB_HEADERS[tab].length } } } })) })
    });
    if (!create.ok) throw new Error(`SHEETS_CREATE_TABS_FAILED:${create.status}:${await create.text()}`);
  }
  const empty = await emptyTabs(env, token, tabs.filter((tab) => existing.has(tab)));
  for (const tab of [...missing, ...empty]) {
    const headers = TAB_HEADERS[tab];
    const headerRange = encodeURIComponent(`${tab}!A1:${columnName(headers.length)}1`);
    const write = await sheetsFetch(env, token, `values/${headerRange}?valueInputOption=RAW`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ values: [headers] }) });
    if (!write.ok) throw new Error(`SHEETS_CREATE_TABS_HEADER_FAILED:${tab}:${write.status}:${await write.text()}`);
    recentlyValidatedHeaders.delete(`${env.GOOGLE_SHEET_ID}:${tab}`);
  }
  createdTabsChecked.set(cacheKey, Date.now());
  return { created: missing as string[], headed: empty as string[] };
}

/**
 * The tabs among `tabs` that hold nothing in any cell. Row 1 is read first; only a tab whose row 1
 * is blank is then read whole, so a tab with data below a blank row 1 is not empty (left to fail
 * closed). Both reads cover every column (a row range and a bare tab name, not A:ZZ) and ask for
 * formulas, because a formula that shows "" reads as a blank cell by its displayed value. A read
 * that fails throws: unknown is never "empty".
 */
async function emptyTabs(env: RuntimeEnv, token: string, tabs: readonly SheetTab[]) {
  const blank = (rows: unknown[][] | undefined) => !(rows || []).some((row) => (row || []).some((cell) => String(cell ?? '').trim() !== ''));
  const firstRows = await batchGetEntered(env, token, tabs.map((tab) => `'${tab}'!1:1`));
  const rowOneBlank = tabs.filter((_, index) => blank(firstRows[index]));
  const whole = await batchGetEntered(env, token, rowOneBlank.map((tab) => `'${tab}'`));
  return rowOneBlank.filter((_, index) => blank(whole[index]));
}

/** What was entered in each range: a formula comes back as its text, never as what it displays. */
async function batchGetEntered(env: RuntimeEnv, token: string, ranges: readonly string[]) {
  if (!ranges.length) return [] as string[][][];
  const params = new URLSearchParams({ valueRenderOption: 'FORMULA' });
  for (const range of ranges) params.append('ranges', range);
  const response = await sheetsFetch(env, token, `values:batchGet?${params.toString()}`);
  if (!response.ok) throw new Error(`SHEETS_EMPTY_TAB_READ_FAILED:${response.status}:${await response.text()}`);
  const payload = await response.json() as { valueRanges?: Array<{ values?: string[][] }> };
  if (!Array.isArray(payload.valueRanges) || payload.valueRanges.length !== ranges.length) throw new Error('SHEETS_EMPTY_TAB_READ_FAILED:ranges');
  return payload.valueRanges.map((range) => range.values || []);
}

export async function readTab(env: RuntimeEnv, tab: SheetTab, options: { ensureHeaders?: boolean } = {}) {
  assertSheetsConfigured(env);
  const token = await getServiceAccountToken(env);
  if (options.ensureHeaders !== false) await validateTabHeaders(env, token, tab);
  const range = encodeURIComponent(`${tab}!A:ZZ`);
  const response = await sheetsFetch(env, token, `values/${range}`);
  if (!response.ok) throw new Error(`Google Sheets read failed for ${tab}: ${response.status} ${await response.text()}`);
  const payload = await response.json() as { values?: string[][] };
  return rowsToObjects(payload.values || []);
}

/**
 * Only the named columns of a tab, as physical rows (row 2 onward), without reading the rest.
 *
 * The site-form door used to read every cell of `contacts` (A:ZZ, ~4,800 rows) to find one email;
 * the caller gave up after 5 s and the row was never written (79 of 141 site-form submissions,
 * 10 Nov - 9 Dec 2026). Headers are validated first, so a column's letter is its contract position.
 */
export async function readTabColumns(env: RuntimeEnv, tab: SheetTab, columns: readonly string[]) {
  assertSheetsConfigured(env);
  const token = await getServiceAccountToken(env);
  await validateTabHeaders(env, token, tab);
  const headers = TAB_HEADERS[tab] as readonly string[];
  const params = new URLSearchParams();
  for (const column of columns) {
    const index = headers.indexOf(column);
    if (index < 0) throw new Error(`SHEETS_ROW_MAPPING_FAILED:${tab}:unknown_column:${column}`);
    const letter = columnName(index + 1);
    params.append('ranges', `${tab}!${letter}2:${letter}`);
  }
  params.set('majorDimension', 'COLUMNS');
  const response = await sheetsFetch(env, token, `values:batchGet?${params.toString()}`);
  if (!response.ok) throw new Error(`Google Sheets column read failed for ${tab}: ${response.status} ${await response.text()}`);
  const payload = await response.json() as { valueRanges?: Array<{ values?: string[][] }> };
  if (!Array.isArray(payload.valueRanges) || payload.valueRanges.length !== columns.length) {
    throw new Error(`SHEETS_READBACK_STALE:${tab}:column_ranges`);
  }
  const cells = payload.valueRanges.map((range) => range.values?.[0] || []);
  const length = Math.max(0, ...cells.map((column) => column.length));
  return Array.from({ length }, (_, index) => ({
    rowNumber: index + 2,
    record: Object.fromEntries(columns.map((column, k) => [column, String(cells[k][index] ?? '')])) as Record<string, string>
  }));
}

/** One physical row as a full record (headers validated), or null when the row is empty. */
export async function readRowRecord(env: RuntimeEnv, tab: SheetTab, rowNumber: number) {
  assertSheetsConfigured(env);
  if (!Number.isInteger(rowNumber) || rowNumber < 2) throw new Error(`SHEETS_ROW_MAPPING_FAILED:${tab}:invalid_row_number`);
  const token = await getServiceAccountToken(env);
  await validateTabHeaders(env, token, tab);
  const range = encodeURIComponent(`${tab}!A${rowNumber}:ZZ${rowNumber}`);
  const response = await sheetsFetch(env, token, `values/${range}`);
  if (!response.ok) throw new Error(`Google Sheets row read failed for ${tab}: ${response.status} ${await response.text()}`);
  const payload = await response.json() as { values?: string[][] };
  const row = payload.values?.[0];
  return row && row.length ? rowToObject([...TAB_HEADERS[tab]], row) : null;
}

export async function readTabPhysicalRows(env: RuntimeEnv, tab: SheetTab) {
  assertSheetsConfigured(env);
  const token = await getServiceAccountToken(env);
  const range = encodeURIComponent(`${tab}!A:ZZ`);
  const response = await sheetsFetch(env, token, `values/${range}`);
  if (!response.ok) throw new Error(`Google Sheets physical-row read failed for ${tab}: ${response.status} ${await response.text()}`);
  const payload = await response.json() as { values?: string[][] };
  const values = payload.values || [];
  const [header = [], ...rows] = values;
  assertHeaderArray(tab, header);

  return rows.map((row, index) => ({
    rowNumber: index + 2,
    record: rowToObject(header, row)
  }));
}

/** A change refused because the rows moved or someone else got there first, or one that cannot be proven either way. */
export type SheetsChangeCode = 'SHEETS_ROWS_MOVED' | 'SHEETS_CHANGED_ELSEWHERE' | 'SHEETS_UNCONFIRMED';

export class SheetsChangeError extends Error {
  code: SheetsChangeCode;

  constructor(code: SheetsChangeCode, detail: string) {
    super(`${code}:${detail}`);
    this.code = code;
  }
}

export type PhysicalRow = { rowNumber: number; record: Record<string, string> };
export type TabRows = Partial<Record<SheetTab, PhysicalRow[]>>;

const DELETE_MARK = 'wp_delete_generation';
const DELETE_MARK_FIRST = 1_000_000_000;
const DELETE_MARKS_KEPT = 50;
const DELETE_PASSES = 3;

type Marks = {
  sheets?: Array<{ properties?: { sheetId?: number; title?: string } }>;
  developerMetadata?: Array<{ metadataId?: number; metadataKey?: string }>;
};

async function readMarks(env: RuntimeEnv, token: string) {
  const response = await sheetsFetch(env, token, '?fields=sheets.properties,developerMetadata');
  if (!response.ok) throw new Error(`Google Sheets metadata read failed: ${response.status} ${await response.text()}`);
  const payload = await response.json() as Marks;
  const marks = (payload.developerMetadata || []).filter((mark) => mark.metadataKey === DELETE_MARK).map((mark) => Number(mark.metadataId || 0));
  return { sheets: payload.sheets || [], marks };
}

/** What a row is, wherever it sits: its id, or for a row typed without one, everything it says. */
function rowIdentity(tab: SheetTab, record: Record<string, string>) {
  return String(record[TAB_HEADERS[tab][0]] || '').trim() || JSON.stringify(record);
}

function tally(keys: string[]) {
  const counts = new Map<string, number>();
  for (const key of keys) counts.set(key, (counts.get(key) || 0) + 1);
  return counts;
}

/** After a delete: every row that was not chosen must still be there, and every chosen row gone. */
function assertRightRowsWent(tab: SheetTab, before: PhysicalRow[], chosen: PhysicalRow[], after: PhysicalRow[]) {
  const picked = new Set(chosen.map((row) => row.rowNumber));
  const stayed = tally(after.map((row) => rowIdentity(tab, row.record)));
  for (const row of before) {
    if (picked.has(row.rowNumber) || !Object.values(row.record).some((value) => String(value).trim())) continue;
    const identity = rowIdentity(tab, row.record);
    const left = stayed.get(identity) || 0;
    if (!left) throw new SheetsChangeError('SHEETS_UNCONFIRMED', `${tab}:a_row_that_was_not_chosen_is_missing`);
    stayed.set(identity, left - 1);
  }
  // Word for word, so a newer row of the same id added meanwhile is not mistaken for the old one.
  const was = tally(before.map((row) => JSON.stringify(row.record)));
  const taken = tally(chosen.map((row) => JSON.stringify(row.record)));
  const left = tally(after.map((row) => JSON.stringify(row.record)));
  for (const [words, count] of taken) {
    if ((left.get(words) || 0) > (was.get(words) || 0) - count) throw new SheetsChangeError('SHEETS_UNCONFIRMED', `${tab}:a_chosen_row_is_still_there`);
  }
}

/**
 * Delete the rows `choose` picks from a fresh read of `tabs`, and only those.
 *
 * The Sheets API deletes rows by position, never by what they say. So the delete and a numbered marker
 * go in ONE batchUpdate (all of it applies or none): the marker's id is the next one after the marker
 * read BEFORE the rows, so if another delete ran in between, the id is taken and Google refuses the lot.
 * The tabs are then read again. A row that was not chosen and is gone, or a chosen row still there,
 * means the delete landed somewhere else, and that is reported. Rows newly matching are deleted in the
 * next pass. Rows are removed, never emptied, so no blank row is left behind.
 *
 * Not covered: a person sorting or removing rows by hand, or a row added above the target (possible only
 * where the tab has a row with a blank first column above it), in the one request between the read and
 * the write. That is reported afterwards, not prevented; the sheet's version history restores the row.
 */
export async function deleteChosenRows(env: RuntimeEnv, tabs: readonly SheetTab[], choose: (snapshot: TabRows) => TabRows) {
  assertSheetsConfigured(env);
  const token = await getServiceAccountToken(env);
  const deleted: TabRows = {};
  let previous: { snapshot: TabRows; chosen: TabRows } | null = null;
  try {
    for (let pass = 0; ; pass += 1) {
      const { sheets, marks } = await readMarks(env, token);
      const snapshot: TabRows = await batchReadPhysicalRows(env, tabs);
      if (previous) for (const tab of tabs) assertRightRowsWent(tab, previous.snapshot[tab] || [], previous.chosen[tab] || [], snapshot[tab] || []);
      const chosen = choose(snapshot);
      const picked = tabs.filter((tab) => chosen[tab]?.length);
      if (!picked.length) return { deleted, snapshot };
      if (pass === DELETE_PASSES) throw new SheetsChangeError('SHEETS_UNCONFIRMED', `${picked.join(',')}:rows_still_there`);

      const next = Math.max(DELETE_MARK_FIRST, ...marks) + 1;
      const requests: unknown[] = [
        { createDeveloperMetadata: { developerMetadata: { metadataId: next, metadataKey: DELETE_MARK, metadataValue: String(next), location: { spreadsheet: true }, visibility: 'DOCUMENT' } } },
        ...marks.filter((mark) => mark <= next - DELETE_MARKS_KEPT).map((mark) => ({ deleteDeveloperMetadata: { dataFilter: { developerMetadataLookup: { metadataId: mark } } } }))
      ];
      for (const tab of picked) {
        const sheetId = sheets.find((sheet) => sheet.properties?.title === tab)?.properties?.sheetId;
        if (!Number.isInteger(sheetId)) throw new Error(`Google Sheets tab metadata not found for ${tab}.`);
        // Bottom-up, so one row's removal never moves the next one.
        for (const row of [...chosen[tab]!].sort((a, b) => b.rowNumber - a.rowNumber)) {
          requests.push({ deleteDimension: { range: { sheetId, dimension: 'ROWS', startIndex: row.rowNumber - 1, endIndex: row.rowNumber } } });
        }
      }

      const response = await sheetsFetch(env, token, ':batchUpdate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ requests }) });
      if (!response.ok) {
        const detail = `${response.status} ${await response.text()}`;
        if (response.status === 400) throw new SheetsChangeError('SHEETS_ROWS_MOVED', detail);
        if (response.status >= 500) throw new SheetsChangeError('SHEETS_UNCONFIRMED', detail);
        throw new Error(`Google Sheets physical row deletion failed: ${detail}`);
      }
      if (env.written) env.written.any = true;
      for (const tab of picked) deleted[tab] = [...(deleted[tab] || []), ...chosen[tab]!];
      previous = { snapshot, chosen };
    }
  } catch (error) {
    // After a pass has removed rows, or with no answer to a write, "nothing changed" would be a guess.
    const detail = error instanceof Error ? error.message : String(error);
    if (error instanceof SheetsChangeError && error.code === 'SHEETS_UNCONFIRMED') throw error;
    if (previous || detail.startsWith('SHEETS_WRITE_NO_ANSWER')) throw new SheetsChangeError('SHEETS_UNCONFIRMED', detail);
    throw error;
  }
}


export async function ensureMinimumPhysicalRows(env: RuntimeEnv, tab: SheetTab, minimumRows = 1000) {
  assertSheetsConfigured(env);
  if (!Number.isInteger(minimumRows) || minimumRows < 2) throw new Error(`Invalid minimum row count: ${minimumRows}`);
  const token = await getServiceAccountToken(env);
  const metadataResponse = await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${env.GOOGLE_SHEET_ID}?includeGridData=false&fields=sheets.properties`,
    { headers: { Authorization: `Bearer ${token}` } }
  );
  if (!metadataResponse.ok) throw new Error(`Google Sheets metadata read failed: ${metadataResponse.status} ${await metadataResponse.text()}`);
  const metadata = await metadataResponse.json() as { sheets?: Array<{ properties?: { sheetId?: number; title?: string; gridProperties?: { rowCount?: number } } }> };
  const sheet = metadata.sheets?.find((candidate) => candidate.properties?.title === tab);
  const sheetId = sheet?.properties?.sheetId;
  const rowCount = Number(sheet?.properties?.gridProperties?.rowCount || 0);
  if (!Number.isInteger(sheetId) || rowCount < 1) throw new Error(`Google Sheets tab metadata not found for ${tab}.`);
  if (rowCount >= minimumRows) return { rows_added: 0, row_count_before: rowCount, row_count_after: rowCount };

  const rowsToAdd = minimumRows - rowCount;
  const response = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${env.GOOGLE_SHEET_ID}:batchUpdate`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ requests: [{ appendDimension: { sheetId, dimension: 'ROWS', length: rowsToAdd } }] })
  });
  if (!response.ok) throw new Error(`Google Sheets row-capacity restore failed for ${tab}: ${response.status} ${await response.text()}`);
  return { rows_added: rowsToAdd, row_count_before: rowCount, row_count_after: minimumRows };
}

export async function compactBlankPhysicalRows(env: RuntimeEnv, tab: SheetTab) {
  assertSheetsConfigured(env);
  const token = await getServiceAccountToken(env);
  const metadataResponse = await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${env.GOOGLE_SHEET_ID}?includeGridData=false&fields=sheets.properties`,
    { headers: { Authorization: `Bearer ${token}` } }
  );
  if (!metadataResponse.ok) throw new Error(`Google Sheets metadata read failed: ${metadataResponse.status} ${await metadataResponse.text()}`);
  const metadata = await metadataResponse.json() as { sheets?: Array<{ properties?: { sheetId?: number; title?: string; gridProperties?: { rowCount?: number } } }> };
  const sheet = metadata.sheets?.find((candidate) => candidate.properties?.title === tab);
  const sheetId = sheet?.properties?.sheetId;
  const rowCount = Number(sheet?.properties?.gridProperties?.rowCount || 0);
  if (!Number.isInteger(sheetId) || rowCount < 1) throw new Error(`Google Sheets tab metadata not found for ${tab}.`);

  const range = encodeURIComponent(`${tab}!A:ZZ`);
  const valuesResponse = await sheetsFetch(env, token, `values/${range}`);
  if (!valuesResponse.ok) throw new Error(`Google Sheets physical-row read failed for ${tab}: ${valuesResponse.status} ${await valuesResponse.text()}`);
  const payload = await valuesResponse.json() as { values?: string[][] };
  const values = payload.values || [];
  const header = values[0] || [];
  assertHeaderArray(tab, header);

  const nonBlankRows = new Set<number>();
  for (let index = 1; index < values.length; index += 1) {
    if ((values[index] || []).some((cell) => String(cell || '').trim() !== '')) nonBlankRows.add(index + 1);
  }
  const blankRows: number[] = [];
  for (let rowNumber = 2; rowNumber <= rowCount; rowNumber += 1) {
    if (!nonBlankRows.has(rowNumber)) blankRows.push(rowNumber);
  }
  if (!blankRows.length) return { deleted: 0, remaining_nonblank_rows: nonBlankRows.size, row_count_before: rowCount, row_count_after: rowCount };

  const ranges: Array<{ startIndex: number; endIndex: number }> = [];
  let start = blankRows[0];
  let previous = blankRows[0];
  for (const rowNumber of blankRows.slice(1)) {
    if (rowNumber === previous + 1) { previous = rowNumber; continue; }
    ranges.push({ startIndex: start - 1, endIndex: previous });
    start = previous = rowNumber;
  }
  ranges.push({ startIndex: start - 1, endIndex: previous });
  ranges.sort((a, b) => b.startIndex - a.startIndex);
  const requests = ranges.map((range) => ({ deleteDimension: { range: { sheetId, dimension: 'ROWS', ...range } } }));
  const response = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${env.GOOGLE_SHEET_ID}:batchUpdate`, {
    method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ requests })
  });
  if (!response.ok) throw new Error(`Google Sheets blank-row compaction failed for ${tab}: ${response.status} ${await response.text()}`);
  return { deleted: blankRows.length, remaining_nonblank_rows: nonBlankRows.size, row_count_before: rowCount, row_count_after: rowCount - blankRows.length };
}

/** Several tabs in ONE read, each record with its physical row number. Every header row is checked.
 * A tab named in `only` is read as its header row and those columns, never whole (its records hold
 * just those); every other tab is read whole. */
export async function batchReadPhysicalRows(env: RuntimeEnv, tabs: readonly SheetTab[], spare: readonly SheetTab[] = [], only: Partial<Record<SheetTab, readonly string[]>> = {}) {
  assertSheetsConfigured(env);
  const token = await getServiceAccountToken(env);
  const params = new URLSearchParams();
  for (const tab of tabs) {
    const columns = only[tab];
    if (!columns) { params.append('ranges', `${tab}!A:ZZ`); continue; }
    params.append('ranges', `${tab}!A1:ZZ1`);
    for (const column of columns) {
      const index = (TAB_HEADERS[tab] as readonly string[]).indexOf(column);
      if (index < 0) throw new Error(`SHEETS_ROW_MAPPING_FAILED:${tab}:unknown_column:${column}`);
      const letter = columnName(index + 1);
      params.append('ranges', `${tab}!${letter}2:${letter}`);
    }
  }
  const response = await sheetsFetch(env, token, `values:batchGet?${params.toString()}`);
  if (!response.ok) throw new Error(`Google Sheets batch read failed: ${response.status} ${await response.text()}`);
  const payload = await response.json() as { valueRanges?: Array<{ range?: string; values?: string[][] }> };
  const out: Partial<Record<SheetTab, Array<{ rowNumber: number; record: Record<string, string> }>>> = {};
  let next = 0;
  for (const tab of tabs) {
    const columns = only[tab];
    // Answers come back in the order asked: a whole tab is one, a projected tab its header and columns.
    const ranges = payload.valueRanges?.slice(next, next += columns ? columns.length + 1 : 1) || [];
    const [header = [], ...rows] = ranges[0]?.values || [];
    try {
      assertHeaderArray(tab, header);
    } catch (error) {
      if (!spare.includes(tab)) throw error;
      // Read as empty. Unchecked again, so a write to it reads the header first and is refused.
      recentlyValidatedHeaders.delete(`${env.GOOGLE_SHEET_ID}:${tab}`);
      out[tab] = [];
      continue;
    }
    // Checked just now: the writes that follow need no header read of their own.
    recentlyValidatedHeaders.set(`${env.GOOGLE_SHEET_ID}:${tab}`, Date.now());
    if (!columns) {
      out[tab] = rows.map((row, at) => ({ rowNumber: at + 2, record: rowToObject(header, row) }));
      continue;
    }
    if (ranges.length !== columns.length + 1) throw new Error(`SHEETS_READBACK_STALE:${tab}:column_ranges`);
    const cells = ranges.slice(1).map((range) => range.values || []);
    const length = Math.max(0, ...cells.map((column) => column.length));
    out[tab] = Array.from({ length }, (_, at) => ({
      rowNumber: at + 2,
      record: Object.fromEntries(columns.map((column, k) => [column, String(cells[k][at]?.[0] ?? '')])) as Record<string, string>
    }));
  }
  return out as Record<SheetTab, Array<{ rowNumber: number; record: Record<string, string> }>>;
}

export async function batchReadTabs(env: RuntimeEnv, tabs: SheetTab[]) {
  const read = await batchReadPhysicalRows(env, tabs);
  return Object.fromEntries(tabs.map((tab) => [tab, read[tab].map((row) => row.record)])) as Record<SheetTab, Array<Record<string, unknown>>>;
}

async function validateTabHeaders(env: RuntimeEnv, token: string, tab: SheetTab) {
  const cacheKey = `${env.GOOGLE_SHEET_ID}:${tab}`;
  const cachedAt = recentlyValidatedHeaders.get(cacheKey) || 0;
  if (Date.now() - cachedAt < 60_000) return;

  const expected = [...TAB_HEADERS[tab]];
  const headerRange = encodeURIComponent(`${tab}!A1:ZZ1`);
  const read = await sheetsFetch(env, token, `values/${headerRange}`);
  if (!read.ok) throw new Error(`SHEETS_HEADER_READ_FAILED:${tab}:${read.status}:${await read.text()}`);
  const payload = await read.json() as { values?: string[][] };
  const actual = (payload.values?.[0] || []).map((value) => String(value || '').trim());
  const duplicates = actual.filter((value, index) => value && actual.indexOf(value) !== index);
  const missing = expected.filter((header) => !actual.includes(header));
  const unexpected = actual.filter((header) => header && !expected.includes(header as never));
  const moved = expected.filter((header, index) => actual[index] !== header);

  if (actual.length !== expected.length || missing.length || unexpected.length || moved.length || duplicates.length) {
    throw new Error(`SHEETS_SCHEMA_MISMATCH:${tab}:${JSON.stringify({ expected_count: expected.length, actual_count: actual.length, missing, unexpected, moved, duplicates })}`);
  }
  recentlyValidatedHeaders.set(cacheKey, Date.now());
}

export async function validateSheetSchema(env: RuntimeEnv, tabs: SheetTab[] = Object.keys(TAB_HEADERS) as SheetTab[]) {
  assertSheetsConfigured(env);
  const token = await getServiceAccountToken(env);
  const results: Array<{ tab: SheetTab; ok: true; fingerprint: string }> = [];
  for (const tab of tabs) {
    await validateTabHeaders(env, token, tab);
    results.push({ tab, ok: true, fingerprint: await sha256Hex(TAB_HEADERS[tab].join('\n')) });
  }
  return results;
}

export async function resetSheetWorkbook(env: RuntimeEnv) {
  assertSheetsConfigured(env);
  const token = await getServiceAccountToken(env);
  const metadataResponse = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${env.GOOGLE_SHEET_ID}?fields=sheets.properties`, { headers: { Authorization: `Bearer ${token}` } });
  if (!metadataResponse.ok) throw new Error(`SHEETS_METADATA_READ_FAILED:${metadataResponse.status}:${await metadataResponse.text()}`);
  const metadata = await metadataResponse.json() as { sheets?: Array<{ properties?: { sheetId?: number; title?: string } }> };

  // Phase 1: create every missing tab before any values API call touches it.
  const addRequests = (Object.keys(TAB_HEADERS) as SheetTab[])
    .filter((tab) => !metadata.sheets?.some((sheet) => sheet.properties?.title === tab))
    .map((tab) => ({ addSheet: { properties: { title: tab, gridProperties: { frozenRowCount: 1 } } } }));
  if (addRequests.length) {
    const create = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${env.GOOGLE_SHEET_ID}:batchUpdate`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ requests: addRequests })
    });
    if (!create.ok) throw new Error(`SHEETS_RESET_CREATE_TABS_FAILED:${create.status}:${await create.text()}`);
  }

  // Phase 2: re-read metadata, freeze row 1, clear values, and write exact canonical headers.
  const refreshedMetadataResponse = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${env.GOOGLE_SHEET_ID}?fields=sheets.properties`, { headers: { Authorization: `Bearer ${token}` } });
  if (!refreshedMetadataResponse.ok) throw new Error(`SHEETS_METADATA_READ_FAILED:${refreshedMetadataResponse.status}:${await refreshedMetadataResponse.text()}`);
  const refreshedMetadata = await refreshedMetadataResponse.json() as { sheets?: Array<{ properties?: { sheetId?: number; title?: string } }> };
  const propertyRequests: Array<Record<string, unknown>> = [];

  for (const [tab, headers] of Object.entries(TAB_HEADERS) as Array<[SheetTab, readonly string[]]>) {
    const sheetId = refreshedMetadata.sheets?.find((sheet) => sheet.properties?.title === tab)?.properties?.sheetId;
    if (!Number.isInteger(sheetId)) throw new Error(`SHEETS_RESET_TAB_MISSING_AFTER_CREATE:${tab}`);
    propertyRequests.push({
      updateSheetProperties: {
        properties: { sheetId, gridProperties: { frozenRowCount: 1, columnCount: headers.length } },
        fields: 'gridProperties.frozenRowCount,gridProperties.columnCount'
      }
    });
    const range = encodeURIComponent(`${tab}!A:ZZ`);
    const clear = await sheetsFetch(env, token, `values/${range}:clear`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    if (!clear.ok) throw new Error(`SHEETS_RESET_CLEAR_FAILED:${tab}:${clear.status}:${await clear.text()}`);
    const headerRange = encodeURIComponent(`${tab}!A1:${columnName(headers.length)}1`);
    const write = await sheetsFetch(env, token, `values/${headerRange}?valueInputOption=RAW`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ values: [headers] }) });
    if (!write.ok) throw new Error(`SHEETS_RESET_HEADER_FAILED:${tab}:${write.status}:${await write.text()}`);
    recentlyValidatedHeaders.delete(`${env.GOOGLE_SHEET_ID}:${tab}`);
  }

  if (propertyRequests.length) {
    const update = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${env.GOOGLE_SHEET_ID}:batchUpdate`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ requests: propertyRequests })
    });
    if (!update.ok) throw new Error(`SHEETS_RESET_PROPERTIES_FAILED:${update.status}:${await update.text()}`);
  }
  return validateSheetSchema(env);
}

function columnName(count: number) {
  let value = count;
  let output = '';
  while (value > 0) { value -= 1; output = String.fromCharCode(65 + (value % 26)) + output; value = Math.floor(value / 26); }
  return output;
}

export function sheetsUnavailable(error: unknown) {
  if (isGooglePrivateKeyFormatError(error)) {
    return json({
      ok: false,
      error_code: GOOGLE_PRIVATE_KEY_INVALID_FORMAT,
      error: 'Google private key could not be parsed. Re-sync GOOGLE_PRIVATE_KEY from the service account JSON private_key field.',
      setup_required: true
    }, { status: 503 });
  }

  const detail = error instanceof Error ? error.message : 'Google Sheets persistence unavailable.';
  const status = detail.includes('429') || detail.includes('RATE_LIMIT') || detail.includes('RESOURCE_EXHAUSTED') ? 429 : 503;
  return json({ ok: false, error: detail, retry_hint: status === 429 ? 'Google Sheets quota is temporarily exhausted. Wait about 60 seconds before retrying.' : undefined }, { status });
}

/**
 * Who the master network sheet is shared with, read from Google Drive with a read-only metadata
 * scope, so "who can see it" on the Forms and Give and Take screens is a checked fact.
 */
export async function readSheetSharing(env: RuntimeEnv) {
  assertSheetsConfigured(env);
  const now = Math.floor(Date.now() / 1000);
  const jwt = await signGoogleServiceAccountJwt({ iss: env.GOOGLE_SERVICE_ACCOUNT_EMAIL, scope: 'https://www.googleapis.com/auth/drive.metadata.readonly', aud: 'https://oauth2.googleapis.com/token', exp: now + 600, iat: now }, env.GOOGLE_PRIVATE_KEY);
  const tokenResponse = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: jwt }) });
  if (!tokenResponse.ok) throw new Error(`DRIVE_TOKEN_FAILED:${tokenResponse.status}`);
  const { access_token: token } = await tokenResponse.json() as { access_token?: string };
  const response = await fetch(`https://www.googleapis.com/drive/v3/files/${env.GOOGLE_SHEET_ID}/permissions?supportsAllDrives=true&fields=permissions(type,role,emailAddress,domain,displayName)`, { headers: { Authorization: `Bearer ${token}` } });
  if (!response.ok) throw new Error(`DRIVE_PERMISSIONS_READ_FAILED:${response.status}`);
  const payload = await response.json() as { permissions?: Array<{ type?: string; role?: string; emailAddress?: string; domain?: string; displayName?: string }> };
  return (payload.permissions || []).map((p) => ({ type: String(p.type || ''), role: String(p.role || ''), who: String(p.emailAddress || p.domain || (p.type === 'anyone' ? 'Anyone with the link' : p.displayName || '')) }));
}

async function getServiceAccountToken(env: RuntimeEnv): Promise<string> {
  assertSheetsConfigured(env);
  const cacheKey = `${env.GOOGLE_SERVICE_ACCOUNT_EMAIL}:${env.GOOGLE_PRIVATE_KEY?.slice(-40) || ''}`;
  if (serviceAccountTokenCache && serviceAccountTokenCache.cacheKey === cacheKey && Date.now() < serviceAccountTokenCache.expiresAt - 60_000) {
    return serviceAccountTokenCache.token;
  }

  const now = Math.floor(Date.now() / 1000);
  const claim = {
    iss: env.GOOGLE_SERVICE_ACCOUNT_EMAIL,
    scope: 'https://www.googleapis.com/auth/spreadsheets',
    aud: 'https://oauth2.googleapis.com/token',
    exp: now + 3600,
    iat: now
  };
  const jwt = await signGoogleServiceAccountJwt(claim, env.GOOGLE_PRIVATE_KEY);
  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: jwt })
  });
  if (!response.ok) throw new Error(`Google token exchange failed: ${response.status} ${await response.text()}`);
  const payload = await response.json() as { access_token?: string; expires_in?: number };
  if (!payload.access_token) throw new Error('Google token exchange did not return access_token.');
  serviceAccountTokenCache = { token: payload.access_token, expiresAt: Date.now() + Math.max(60, payload.expires_in || 3600) * 1000, cacheKey };
  return payload.access_token;
}

// Google answers these for a passing fault (23 Dec 2026: one 503 UNAVAILABLE failed a whole community pull),
// and 429 once a minute's read quota is used (28 Dec 2026: goal saves shared it with the wall).
const TRANSIENT_READ_STATUSES = new Set([429, 500, 502, 503]);
// Two more tries and no more, about 5 seconds of waiting at the longest: the site stops waiting for a save
// after 20, West Peek OS for the snapshot after 15.
const READ_RETRY_DELAYS_MS = [1000, 2000];
const READ_RETRY_SPREAD_MS = 1000;

/** A GET is retried on a passing fault. A write is never sent twice from here. The last answer is returned as it came. */
async function sheetsFetch(env: RuntimeEnv, token: string, path: string, init: RequestInit = {}) {
  const read = (init.method || 'GET') === 'GET';
  // `?fields=` and `:batchUpdate` hang off the spreadsheet itself, with no slash.
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${env.GOOGLE_SHEET_ID}${/^[?:]/.test(path) ? '' : '/'}${path}`;
  const send = async () => {
    try {
      return await fetch(url, { ...init, headers: { Authorization: `Bearer ${token}`, ...(init.headers || {}) } });
    } catch (error) {
      // A write that got no answer may or may not have happened.
      if (read) throw error;
      throw new Error(`SHEETS_WRITE_NO_ANSWER:${error instanceof Error ? error.message : String(error)}`);
    }
  };
  let response = await send();
  if (!read) return response;
  for (const delay of READ_RETRY_DELAYS_MS) {
    if (!TRANSIENT_READ_STATUSES.has(response.status)) break;
    await response.body?.cancel();
    await new Promise((resolve) => setTimeout(resolve, delay + Math.random() * READ_RETRY_SPREAD_MS));
    response = await send();
  }
  return response;
}

function rowsToObjects(values: string[][]) {
  const [header = [], ...rows] = values;
  return rows.map((row: string[]) => rowToObject(header, row));
}

function rowToObject(header: string[], row: string[]) {
  const record: Record<string, string> = {};

  header.forEach((rawKey: string, index: number) => {
    const key = String(rawKey || '').trim();
    if (!key) return;

    const value = row[index] || '';

    // Historical sheets may contain duplicate headers. Preserve the first
    // populated value instead of allowing a later blank duplicate column
    // to overwrite valid data.
    if (!(key in record) || (!record[key] && value)) {
      record[key] = value;
    }
  });

  return record;
}

function assertHeaderArray(tab: SheetTab, actualRaw: string[]) {
  const expected = [...TAB_HEADERS[tab]];
  const actual = actualRaw.map((value) => String(value || '').trim());
  if (actual.length !== expected.length || expected.some((header, index) => actual[index] !== header)) {
    throw new Error(`SHEETS_SCHEMA_MISMATCH:${tab}`);
  }
}

async function sha256Hex(value: string) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

