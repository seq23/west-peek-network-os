/**
 * createMissingTabs and readTabColumns, run (transpiled) against a fake Google Sheet (10 Dec 2026).
 *
 * On 10 Dec 2026 give_take and form_responses existed with no header row, so every Forms, Give and
 * Take and Clear TEST entries call answered 503 SHEETS_SCHEMA_MISMATCH until the headers were typed
 * in by hand. This proves, by what the fake sheet received:
 *   - a missing tab is made with its header row; an existing tab with no cell at all gets the
 *     header row too, and then reads and writes work;
 *   - a tab holding any value (right headers, wrong headers, data under a blank row 1, a value past
 *     column ZZ, or a formula that displays "") is never written, and wrong headers still fail closed;
 *   - one blank row 1 over nothing is empty, one row of anything is not;
 *   - a failed read while deciding "empty" throws and writes nothing (unknown is never empty);
 *   - readTabColumns reads only the named columns (correct letters past Z), returns physical row
 *     numbers from 2 with short columns padded, refuses an unknown column before any read, fails
 *     closed on wrong headers, a short batch answer, a read error or no token, and reads a
 *     headers-only tab as no rows;
 *   - batchReadTabs tries a 429, 500, 502 or 503 again, at most twice, and never any other answer.
 * Registered in `test:site-form-intake` and run in CI (.github/workflows/validate.yml, tier 1).
 */
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { transpile } from './_transpile.mjs';

const sheets = await transpile(['functions/_shared/sheets.ts'], 'sheet-tabs-')('functions/_shared/sheets.ts');
const H = sheets.TAB_HEADERS;

let checks = 0;
function ok(condition, message) { assert.ok(condition, message); checks += 1; }
function equal(actual, expected, message) { assert.deepEqual(actual, expected, message); checks += 1; }
async function rejects(promise, pattern, message) { await assert.rejects(promise, pattern, message); checks += 1; }

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
let sheetNo = 0;
/** A fresh sheet id per case, so no module cache (headers 60 s, tabs 10 min) carries between cases. */
const envFor = () => ({ GOOGLE_SHEET_ID: `sheet-${++sheetNo}`, GOOGLE_SERVICE_ACCOUNT_EMAIL: 'tabs-test@example.test', GOOGLE_PRIVATE_KEY: privateKey });

function colIndex(letters) { return [...letters].reduce((acc, ch) => acc * 26 + ch.charCodeAt(0) - 64, 0) - 1; }
/** A cell holding a formula and what it displays; Google returns the text only under FORMULA. */
const formula = (text, shown) => ({ text, shown });
/** Cells of `rows` inside an A1 range: A1:ZZ1, A:ZZ, AB2:AB, 1:1, or no range for the whole tab. */
function cut(rows, a1, render = 'FORMATTED_VALUE') {
  const m = (a1 || ':').match(/^([A-Z]*)(\d*):([A-Z]*)(\d*)$/);
  assert.ok(m, `range shape: ${a1}`);
  const [c0, c1] = [m[1] ? colIndex(m[1]) : 0, m[3] ? colIndex(m[3]) : Infinity];
  const r0 = m[2] ? Number(m[2]) - 1 : 0;
  const r1 = m[4] ? Number(m[4]) : rows.length;
  const seen = (cell) => cell?.text ? (render === 'FORMULA' ? cell.text : cell.shown) : cell;
  const out = rows.slice(r0, r1).map((row) => (row || []).slice(c0, c1 + 1).map(seen));
  while (out.length && !out[out.length - 1].some((c) => c !== '' && c != null)) out.pop();
  return out;
}

/**
 * A fake spreadsheet. `tabs` maps a title to its rows (row 1 first). Every call is logged as
 * { method, kind, tab? }; `fail(call)` answers 500 instead; `tokenDown` fails the token.
 */
function fakeSheets(env, { tabs = {}, fail = () => false, tokenDown = false, shortBatch = false } = {}) {
  const log = [];
  const reply = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  async function fetchStub(input, init = {}) {
    const url = new URL(String(input));
    const method = (init.method || 'GET').toUpperCase();
    if (url.hostname === 'oauth2.googleapis.com') {
      log.push({ method, kind: 'token' });
      return tokenDown ? reply({ error: 'down' }, 500) : reply({ access_token: 'tok', expires_in: 3600 });
    }
    const rest = decodeURIComponent(url.pathname.split(`/spreadsheets/${env.GOOGLE_SHEET_ID}`)[1] || '');
    let call;
    if (rest === '' && method === 'GET') call = { method, kind: 'metadata' };
    else if (rest === ':batchUpdate') call = { method, kind: 'add_tabs', tabs: JSON.parse(init.body).requests.map((r) => r.addSheet.properties.title) };
    else if (rest === '/values:batchGet') call = { method, kind: 'batch_get', ranges: url.searchParams.getAll('ranges').map((r) => r.replace(/^'(.*?)'/, '$1')), dimension: url.searchParams.get('majorDimension'), render: url.searchParams.get('valueRenderOption') || undefined };
    else {
      const [tab, a1] = rest.replace(/^\/values\//, '').split('!');
      call = { method, kind: method === 'PUT' ? 'write' : 'read', tab, a1 };
    }
    log.push(call);
    if (fail(call)) return reply({ error: 'down' }, 500);
    if (call.kind === 'metadata') return reply({ sheets: Object.keys(tabs).map((title) => ({ properties: { title } })) });
    if (call.kind === 'add_tabs') { for (const t of call.tabs) tabs[t] = []; return reply({}); }
    if (call.kind === 'batch_get') {
      const ranges = shortBatch ? call.ranges.slice(1) : call.ranges;
      return reply({ valueRanges: ranges.map((range) => {
        const [t, a1] = range.split('!');
        const rows = cut(tabs[t], a1, call.render);
        if (call.dimension !== 'COLUMNS') return { range, values: rows };
        return { range, values: rows.length ? [rows.map((r) => r[0] ?? '')] : [] };
      }) });
    }
    if (call.kind === 'write') {
      const row = Number(call.a1.match(/\d+/)[0]);
      tabs[call.tab][row - 1] = JSON.parse(init.body).values[0];
      return reply({});
    }
    return reply({ values: cut(tabs[call.tab], call.a1) });
  }
  return { fetchStub, log, tabs, writes: () => log.filter((c) => c.kind === 'write' || c.kind === 'add_tabs') };
}

const realFetch = globalThis.fetch;
async function withSheet(env, sheet, run) {
  globalThis.fetch = sheet.fetchStub;
  try { return await run(); } finally { globalThis.fetch = realFetch; }
}
const COMMUNITY = sheets.COMMUNITY_TABS;
const headerRow = (tab) => [...H[tab]];

// 1. A missing tab is made with its header row; an EMPTY existing tab gets its header row too.
{
  const env = envFor();
  const sheet = fakeSheets(env, { tabs: { forms: [headerRow('forms')], give_take: [], form_responses: [[], ['', '']] } });
  const result = await withSheet(env, sheet, () => sheets.createMissingTabs(env, COMMUNITY));
  equal(result.created, [], 'no tab was missing');
  equal([...result.headed].sort(), ['form_responses', 'give_take'], 'both headerless empty tabs are named as headed');
  equal(sheet.tabs.give_take[0], headerRow('give_take'), 'give_take now starts with its contract header row');
  equal(sheet.tabs.form_responses[0], headerRow('form_responses'), 'form_responses now starts with its contract header row');
  ok(!sheet.writes().some((c) => c.tab === 'forms'), 'forms (already headed) is not written');
  const rows = await withSheet(env, sheet, () => sheets.readTab(env, 'give_take'));
  equal(rows, [], 'the healed tab now passes header validation and reads as no rows');
  const appended = await withSheet(env, sheet, () => sheets.readTabColumns(env, 'form_responses', ['response_id']));
  equal(appended, [], 'and a column read works on it');
}
{
  const env = envFor();
  const sheet = fakeSheets(env, { tabs: { forms: [headerRow('forms')], form_responses: [headerRow('form_responses')] } });
  const result = await withSheet(env, sheet, () => sheets.createMissingTabs(env, COMMUNITY));
  equal(result.created, ['give_take'], 'a missing tab is created');
  equal(sheet.tabs.give_take[0], headerRow('give_take'), 'with its header row');
  equal(result.headed, [], 'no existing tab was empty');
}

// 2. A tab holding any value is never written.
{
  const env = envFor();
  const wrong = ['name', 'email', 'notes'];
  const sheet = fakeSheets(env, { tabs: { forms: [headerRow('forms')], give_take: [wrong, ['A', 'a@example.test', 'kept']], form_responses: [[], [], ['', 'orphan data under a blank row 1']] } });
  const result = await withSheet(env, sheet, () => sheets.createMissingTabs(env, COMMUNITY));
  equal(sheet.writes(), [], 'no write to a tab with wrong headers or with data under a blank row 1');
  equal(result.headed, [], 'nothing reported as headed');
  equal(sheet.tabs.give_take[0], wrong, 'the wrong header row is left exactly as it was');
  equal(sheet.tabs.form_responses[2][1], 'orphan data under a blank row 1', 'the orphan data is untouched');
  await rejects(withSheet(env, sheet, () => sheets.readTab(env, 'give_take')), /SHEETS_SCHEMA_MISMATCH:give_take/, 'wrong headers still fail closed');
  await rejects(withSheet(env, sheet, () => sheets.readTab(env, 'form_responses')), /SHEETS_SCHEMA_MISMATCH:form_responses/, 'a blank row 1 over data still fails closed');
  const readsWhole = sheet.log.filter((c) => c.kind === 'batch_get').flatMap((c) => c.ranges).filter((r) => !r.includes('!'));
  equal(readsWhole, ['form_responses'], 'only the tab whose row 1 is blank is read whole');
}

// 2b. What looks blank and is not: a value past column ZZ, a formula that displays "", one row of
// either. And the one-row tab that really is blank still gets its headers.
const pastZZ = (value) => { const row = Array(colIndex('AAB') + 1).fill(''); row[colIndex('AAB')] = value; return row; };
for (const [name, rows, isEmpty] of [
  ['a value past column ZZ in row 1', [pastZZ('kept')], false],
  ['a value past column ZZ under a blank row 1', [[], pastZZ('kept')], false],
  ['a formula in row 1 that displays nothing', [[formula('=IF(B1="","",B1)', '')]], false],
  ['a formula under a blank row 1 that displays nothing', [[], ['', formula('=IFERROR(1/0,"")', '')]], false],
  ['one row of data and nothing else', [['only row']], false],
  ['one row of blank cells', [['', '', '']], true]
]) {
  const env = envFor();
  const before = structuredClone(rows);
  const sheet = fakeSheets(env, { tabs: { forms: [headerRow('forms')], give_take: rows, form_responses: [headerRow('form_responses')] } });
  const result = await withSheet(env, sheet, () => sheets.createMissingTabs(env, COMMUNITY));
  equal(result.headed, isEmpty ? ['give_take'] : [], `${name}: ${isEmpty ? 'empty, so headed' : 'not empty'}`);
  equal(sheet.tabs.give_take, isEmpty ? [headerRow('give_take')] : before, `${name}: ${isEmpty ? 'headers written' : 'left exactly as it was'}`);
}

// 3. A failed read while deciding "empty" throws and writes nothing.
for (const failing of ['row one', 'whole tab']) {
  const env = envFor();
  const sheet = fakeSheets(env, {
    tabs: { forms: [headerRow('forms')], give_take: [], form_responses: [headerRow('form_responses')] },
    fail: (c) => c.kind === 'batch_get' && (failing === 'row one' ? c.ranges.some((r) => r.endsWith('!1:1')) : c.ranges.some((r) => !r.includes('!')))
  });
  await rejects(withSheet(env, sheet, () => sheets.createMissingTabs(env, COMMUNITY)), /SHEETS_EMPTY_TAB_READ_FAILED/, `a failed ${failing} read throws`);
  equal(sheet.writes(), [], `a failed ${failing} read writes nothing`);
}
{
  const env = envFor();
  const sheet = fakeSheets(env, { tabs: { forms: [headerRow('forms')], give_take: [], form_responses: [headerRow('form_responses')] }, shortBatch: true });
  await rejects(withSheet(env, sheet, () => sheets.createMissingTabs(env, COMMUNITY)), /SHEETS_EMPTY_TAB_READ_FAILED:ranges/, 'a batch answer missing a range throws');
  equal(sheet.writes(), [], 'and writes nothing');
}

// 4. readTabColumns.
const contactRow = (values) => H.contacts.map((h) => values[h] ?? '');
const late = H.contacts.findIndex((_, i) => i >= 26);
ok(late >= 26, 'contacts has a column past Z to prove the letter mapping');
const lateCol = H.contacts[late];
{
  const env = envFor();
  const sheet = fakeSheets(env, { tabs: { contacts: [headerRow('contacts'),
    contactRow({ email: 'a@example.test', [lateCol]: 'late-a' }),
    contactRow({ email: 'b@example.test' }),
    contactRow({ email: 'c@example.test', [lateCol]: 'late-c' }),
    contactRow({ email: 'd@example.test' })] } });
  const rows = await withSheet(env, sheet, () => sheets.readTabColumns(env, 'contacts', ['email', lateCol]));
  const read = sheet.log.find((c) => c.kind === 'batch_get');
  equal(read.dimension, 'COLUMNS', 'columns are read as columns');
  const letter = (i) => { let v = i + 1; let o = ''; while (v > 0) { v -= 1; o = String.fromCharCode(65 + (v % 26)) + o; v = Math.floor(v / 26); } return o; };
  equal(read.ranges, [`contacts!${letter(H.contacts.indexOf('email'))}2:${letter(H.contacts.indexOf('email'))}`, `contacts!${letter(late)}2:${letter(late)}`], 'only the two named columns are read, from row 2, at their contract letters');
  ok(letter(late).length === 2, 'the late column has a two-letter name');
  ok(!sheet.log.some((c) => c.kind === 'read' && c.a1 === 'A:ZZ'), 'the tab is never read whole');
  equal(rows.map((r) => r.rowNumber), [2, 3, 4, 5], 'physical row numbers start at 2');
  equal(rows.map((r) => r.record.email), ['a@example.test', 'b@example.test', 'c@example.test', 'd@example.test'], 'emails line up with their rows');
  equal(rows.map((r) => r.record[lateCol]), ['late-a', '', 'late-c', ''], 'a shorter column is padded with empty cells, not shifted');
  equal(Object.keys(rows[0].record), ['email', lateCol], 'a record has only the named columns');
}
{
  const env = envFor();
  const sheet = fakeSheets(env, { tabs: { contacts: [headerRow('contacts')] } });
  equal(await withSheet(env, sheet, () => sheets.readTabColumns(env, 'contacts', ['email'])), [], 'a headers-only tab reads as no rows');
  await rejects(withSheet(env, sheet, () => sheets.readTabColumns(env, 'contacts', ['email', 'not_a_column'])), /SHEETS_ROW_MAPPING_FAILED:contacts:unknown_column:not_a_column/, 'an unknown column is refused');
  equal(sheet.log.filter((c) => c.kind === 'batch_get').length, 1, 'the unknown column was refused before any column read');
}
{
  const env = envFor();
  const moved = headerRow('contacts'); [moved[0], moved[1]] = [moved[1], moved[0]];
  const sheet = fakeSheets(env, { tabs: { contacts: [moved, contactRow({ email: 'a@example.test' })] } });
  await rejects(withSheet(env, sheet, () => sheets.readTabColumns(env, 'contacts', ['email'])), /SHEETS_SCHEMA_MISMATCH:contacts/, 'moved headers fail closed');
  equal(sheet.log.filter((c) => c.kind === 'batch_get').length, 0, 'and no column is read under the wrong letters');
}
{
  const env = envFor();
  const sheet = fakeSheets(env, { tabs: { contacts: [headerRow('contacts'), contactRow({ email: 'a@example.test' })] }, shortBatch: true });
  await rejects(withSheet(env, sheet, () => sheets.readTabColumns(env, 'contacts', ['email', 'full_name'])), /SHEETS_READBACK_STALE:contacts:column_ranges/, 'a batch answer missing a column fails closed');
}
{
  const env = envFor();
  const sheet = fakeSheets(env, { tabs: { contacts: [headerRow('contacts')] }, fail: (c) => c.kind === 'batch_get' });
  await rejects(withSheet(env, sheet, () => sheets.readTabColumns(env, 'contacts', ['email'])), /column read failed for contacts: 500/, 'a column read error throws, never an empty list');
}
{
  const env = { ...envFor(), GOOGLE_SERVICE_ACCOUNT_EMAIL: 'token-down@example.test' };
  const sheet = fakeSheets(env, { tabs: { contacts: [headerRow('contacts')] }, tokenDown: true });
  await rejects(withSheet(env, sheet, () => sheets.readTabColumns(env, 'contacts', ['email'])), /./, 'no token throws');
  equal(sheet.log.filter((c) => c.kind !== 'token').length, 0, 'and nothing is read without a token');
}

// batchReadTabs: a passing Google fault is retried, a bounded number of times; anything else is not.
/** Runs batchReadTabs against a sheet whose batch reads answer `statuses` in order, then succeed. */
async function batchReadAnswering(statuses) {
  const env = envFor();
  const sheet = fakeSheets(env, { tabs: { contacts: [headerRow('contacts'), contactRow({ email: 'a@example.test' })] } });
  const queue = [...statuses];
  let reads = 0;
  const fetchStub = async (input, init) => {
    if (String(input).includes('values:batchGet')) {
      reads += 1;
      if (queue.length) return new Response('{"error":{"status":"UNAVAILABLE"}}', { status: queue.shift() });
    }
    return sheet.fetchStub(input, init);
  };
  const result = await withSheet(env, { fetchStub }, () => sheets.batchReadTabs(env, ['contacts'])).then((data) => ({ data }), (error) => ({ error }));
  return { ...result, reads };
}
for (const status of [429, 500, 502, 503]) {
  const out = await batchReadAnswering([status]);
  equal(out.data?.contacts.map((row) => row.email), ['a@example.test'], `one ${status} is read again and the rows arrive`);
  equal(out.reads, 2, `one ${status} costs one more read`);
}
{
  const out = await batchReadAnswering([503, 503, 503, 503]);
  ok(/Google Sheets batch read failed: 503 .*UNAVAILABLE/.test(out.error?.message), 'a 503 that stays still fails, with Google\'s own answer');
  equal(out.reads, 3, 'three reads and no more');
}
{
  const out = await batchReadAnswering([403]);
  ok(/batch read failed: 403/.test(out.error?.message), 'a 403 fails');
  equal(out.reads, 1, 'and is not tried again');
}

console.log(`sheet tabs PASS — ${checks} checks`);
