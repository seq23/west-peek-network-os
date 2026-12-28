import { serializeCell } from './sheetCell';
import { json } from './json';
import { GOOGLE_PRIVATE_KEY_INVALID_FORMAT, isGooglePrivateKeyFormatError, signGoogleServiceAccountJwt } from './googlePrivateKey';

export interface RuntimeEnv {
  GOOGLE_SHEET_ID?: string;
  GOOGLE_SERVICE_ACCOUNT_EMAIL?: string;
  GOOGLE_PRIVATE_KEY?: string;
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
  assertSheetsConfigured(env);
  const token = await getServiceAccountToken(env);
  await validateTabHeaders(env, token, tab);
  const headers = TAB_HEADERS[tab];
  const unknownKeys = Object.keys(record).filter((key) => !headers.includes(key as never));
  if (unknownKeys.length) throw new Error(`SHEETS_ROW_MAPPING_FAILED:${tab}:unknown_keys:${unknownKeys.join(',')}`);
  const row = headers.map((header) => serializeCell(record[header]));
  if (row.length !== headers.length) throw new Error(`SHEETS_ROW_MAPPING_FAILED:${tab}:row_length`);
  const range = encodeURIComponent(`${tab}!A:ZZ`);
  const response = await sheetsFetch(env, token, `values/${range}:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS&includeValuesInResponse=true`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ values: [row] })
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`SHEETS_APPEND_FAILED:${tab}:${response.status}:${text}`);
  const payload = JSON.parse(text) as { updates?: { updatedRange?: string; updatedData?: { values?: string[][] } } };
  const updatedRange = payload.updates?.updatedRange || '';
  const rowNumber = Number(updatedRange.match(/!(?:[A-Z]+)(\d+):/)?.[1] || updatedRange.match(/!(?:[A-Z]+)(\d+)/)?.[1] || 0);
  if (!rowNumber) throw new Error(`SHEETS_READBACK_STALE:${tab}:missing_updated_range`);
  const readback = writtenRow(tab, record, payload.updates?.updatedData);
  return { ...payload, row_number: rowNumber, record: readback };
}

/**
 * Overwrite one existing physical row with a complete record.
 *
 * `appendRecord` is the only write path this module had, so a caller that
 * needed to update a row it had already found (the site-form intake door, which
 * must update rather than duplicate a contact who submits twice) had no way to
 * do it. This is the same contract as `appendRecord` — headers validated,
 * unknown keys refused, the row Google says it wrote compared — applied to a
 * row number rather than the end of the tab.
 */
export async function updateRecordByRowNumber(env: RuntimeEnv, tab: SheetTab, rowNumber: number, record: Record<string, unknown>) {
  assertSheetsConfigured(env);
  if (!Number.isInteger(rowNumber) || rowNumber < 2) throw new Error(`SHEETS_ROW_MAPPING_FAILED:${tab}:invalid_row_number`);
  const token = await getServiceAccountToken(env);
  await validateTabHeaders(env, token, tab);
  const headers = TAB_HEADERS[tab];
  const unknownKeys = Object.keys(record).filter((key) => !headers.includes(key as never));
  if (unknownKeys.length) throw new Error(`SHEETS_ROW_MAPPING_FAILED:${tab}:unknown_keys:${unknownKeys.join(',')}`);
  const row = headers.map((header) => serializeCell(record[header]));
  const writeRange = encodeURIComponent(`${tab}!A${rowNumber}:${columnName(headers.length)}${rowNumber}`);
  const response = await sheetsFetch(env, token, `values/${writeRange}?valueInputOption=USER_ENTERED&includeValuesInResponse=true`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ values: [row] })
  });
  if (!response.ok) throw new Error(`SHEETS_UPDATE_FAILED:${tab}:${response.status}:${await response.text()}`);
  const payload = await response.json() as { updatedData?: { values?: string[][] } };
  return { row_number: rowNumber, record: writtenRow(tab, record, payload.updatedData) };
}

/**
 * Write just these cells, all in one request, so Sheets changes all of them or none. A row is still named
 * by its number, so a caller whose rows can move reads again and checks (goals.ts setWallStatus).
 * RAW: each value reads back exactly as it was sent.
 */
export async function updateCells(env: RuntimeEnv, tab: SheetTab, writes: Array<{ rowNumber: number; values: Record<string, unknown> }>) {
  assertSheetsConfigured(env);
  const token = await getServiceAccountToken(env);
  await validateTabHeaders(env, token, tab);
  const headers = TAB_HEADERS[tab] as readonly string[];
  const data = writes.flatMap(({ rowNumber, values }) => Object.entries(values).map(([key, value]) => {
    const at = headers.indexOf(key);
    if (!Number.isInteger(rowNumber) || rowNumber < 2 || at < 0) throw new Error(`SHEETS_ROW_MAPPING_FAILED:${tab}:${key}:${rowNumber}`);
    const cell = `${columnName(at + 1)}${rowNumber}`;
    return { range: `${tab}!${cell}:${cell}`, values: [[serializeCell(value)]] };
  }));
  const response = await sheetsFetch(env, token, 'values:batchUpdate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ valueInputOption: 'RAW', data })
  });
  if (!response.ok) throw new Error(`SHEETS_UPDATE_FAILED:${tab}:${response.status}:${await response.text()}`);
}

/** The row as Google says it now stands, from the write's own answer. No answer, or another row's: the write is unproven. */
function writtenRow(tab: SheetTab, record: Record<string, unknown>, written: { values?: string[][] } | undefined) {
  const readback = rowToObject([...TAB_HEADERS[tab]], written?.values?.[0] || []);
  const uniqueKey = TAB_HEADERS[tab][0];
  if (!written?.values?.length || serializeCell(readback[uniqueKey]) !== serializeCell(record[uniqueKey])) {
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

export async function deletePhysicalRows(env: RuntimeEnv, tab: SheetTab, rowNumbers: number[]) {
  assertSheetsConfigured(env);
  const uniqueRows = [...new Set(rowNumbers)]
    .filter((rowNumber) => Number.isInteger(rowNumber) && rowNumber >= 2)
    .sort((a, b) => b - a);

  if (!uniqueRows.length) return { deleted: 0 };

  const token = await getServiceAccountToken(env);
  const metadataResponse = await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${env.GOOGLE_SHEET_ID}?fields=sheets.properties`,
    { headers: { Authorization: `Bearer ${token}` } }
  );

  if (!metadataResponse.ok) {
    throw new Error(`Google Sheets metadata read failed: ${metadataResponse.status} ${await metadataResponse.text()}`);
  }

  const metadata = await metadataResponse.json() as {
    sheets?: Array<{ properties?: { sheetId?: number; title?: string } }>;
  };

  const sheet = metadata.sheets?.find((candidate) => candidate.properties?.title === tab);
  const sheetId = sheet?.properties?.sheetId;

  if (!Number.isInteger(sheetId)) {
    throw new Error(`Google Sheets tab metadata not found for ${tab}.`);
  }

  const requests = uniqueRows.map((rowNumber) => ({
    deleteDimension: {
      range: {
        sheetId,
        dimension: 'ROWS',
        startIndex: rowNumber - 1,
        endIndex: rowNumber
      }
    }
  }));

  const response = await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${env.GOOGLE_SHEET_ID}:batchUpdate`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ requests })
    }
  );

  if (!response.ok) {
    throw new Error(`Google Sheets physical row deletion failed for ${tab}: ${response.status} ${await response.text()}`);
  }

  return { deleted: uniqueRows.length };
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

/** Several whole tabs in ONE read, each record with its physical row number. Every header row is checked. */
export async function batchReadPhysicalRows(env: RuntimeEnv, tabs: readonly SheetTab[], spare: readonly SheetTab[] = []) {
  assertSheetsConfigured(env);
  const token = await getServiceAccountToken(env);
  const params = new URLSearchParams();
  for (const tab of tabs) params.append('ranges', `${tab}!A:ZZ`);
  const response = await sheetsFetch(env, token, `values:batchGet?${params.toString()}`);
  if (!response.ok) throw new Error(`Google Sheets batch read failed: ${response.status} ${await response.text()}`);
  const payload = await response.json() as { valueRanges?: Array<{ range?: string; values?: string[][] }> };
  const out: Partial<Record<SheetTab, Array<{ rowNumber: number; record: Record<string, string> }>>> = {};
  for (let index = 0; index < tabs.length; index += 1) {
    const tab = tabs[index];
    const [header = [], ...rows] = payload.valueRanges?.[index]?.values || [];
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
    out[tab] = rows.map((row, at) => ({ rowNumber: at + 2, record: rowToObject(header, row) }));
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
  const send = () => fetch(`https://sheets.googleapis.com/v4/spreadsheets/${env.GOOGLE_SHEET_ID}/${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, ...(init.headers || {}) }
  });
  let response = await send();
  if ((init.method || 'GET') !== 'GET') return response;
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

