/**
 * The site-form door, run end to end against a fake Google Sheets (9 Dec 2026).
 *
 * From 10 Nov to 9 Dec 2026, 79 of 141 website submissions left a replay-guard row and no contact:
 * the door wrote the guard first, then read every cell of `contacts` (A:ZZ, ~4,800 rows) and the
 * caller gave up before the contact was written. This runs the shipping handler
 * (functions/api/intake/site-form.ts and everything it imports, transpiled with the repo's own
 * typescript) and proves, by what the fake sheet received:
 *   - the contact is written before the guard, and a contact write that fails leaves no guard row;
 *   - `contacts` is never read whole (only the match columns, and one row to update);
 *   - a guard row whose contact is missing is healed by writing the contact;
 *   - a retry is answered without a second row; an existing email is updated in place;
 *   - a guard that fails after the contact is saved is not a failed submission;
 *   - the work is handed to waitUntil, so a caller that hangs up does not cancel it;
 *   - Sheets down (token or read) ends in a refusal, never ok.
 * Registered as `test:site-form-door` and run in CI (.github/workflows).
 */
import assert from 'node:assert/strict';
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { transpile } from './_transpile.mjs';

const load = transpile(['functions/api/intake/site-form.ts'], 'site-form-door-');
const door = await load('functions/api/intake/site-form.ts');
const sheetsMod = await load('functions/_shared/sheets.ts');
const intakeMod = await load('functions/_shared/siteFormIntake.ts');
const HEADERS = sheetsMod.TAB_HEADERS;

let checks = 0;
function ok(condition, message) { assert.ok(condition, message); checks += 1; }
function equal(actual, expected, message) { assert.equal(actual, expected, message); checks += 1; }

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
const SECRET = `t-${randomUUID()}`;
const SHEET_ID = 'sheet-under-test';
const ENV = { GOOGLE_SHEET_ID: SHEET_ID, GOOGLE_SERVICE_ACCOUNT_EMAIL: 'door-test@example.test', GOOGLE_PRIVATE_KEY: privateKey, WP_NETWORK_OS_INTAKE_SECRET: SECRET };

function colLetter(n) { let v = n; let o = ''; while (v > 0) { v -= 1; o = String.fromCharCode(65 + (v % 26)) + o; v = Math.floor(v / 26); } return o; }
function colIndex(letters) { return [...letters].reduce((acc, ch) => acc * 26 + ch.charCodeAt(0) - 64, 0) - 1; }

/**
 * A fake spreadsheet: tabs of rows (row 1 = headers). Records every call in `log`. `fail` is a
 * predicate on a call ({ method, kind, tab }) that answers 500 instead.
 */
function fakeSheets({ contacts = [], guard = [], fail = () => false, tokenDown = false } = {}) {
  const tabs = {
    contacts: [[...HEADERS.contacts], ...contacts.map((r) => HEADERS.contacts.map((h) => r[h] ?? ''))],
    provider_replay_guard: [[...HEADERS.provider_replay_guard], ...guard.map((r) => HEADERS.provider_replay_guard.map((h) => r[h] ?? ''))]
  };
  const log = [];
  const reply = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  async function fetchStub(input, init = {}) {
    const url = new URL(String(input));
    const method = (init.method || 'GET').toUpperCase();
    if (url.hostname === 'oauth2.googleapis.com') {
      log.push({ method, kind: 'token' });
      return tokenDown ? reply({ error: 'down' }, 500) : reply({ access_token: 'tok', expires_in: 3600 });
    }
    const path = decodeURIComponent(url.pathname.split(`/spreadsheets/${SHEET_ID}/`)[1] || '');
    if (path.startsWith('values:batchGet')) {
      const ranges = url.searchParams.getAll('ranges');
      const tab = ranges[0].split('!')[0];
      const call = { method, kind: 'columns', tab, ranges };
      log.push(call);
      if (fail(call)) return reply({ error: 'down' }, 500);
      equal(url.searchParams.get('majorDimension'), 'COLUMNS', 'a column read asks for columns');
      return reply({ valueRanges: ranges.map((range) => {
        const [t, a1] = range.split('!');
        const m = a1.match(/^([A-Z]+)(\d+):([A-Z]+)$/);
        assert.ok(m && m[1] === m[3], `a column read is one column from a row down: ${range}`);
        const idx = colIndex(m[1]);
        const values = tabs[t].slice(Number(m[2]) - 1).map((row) => row[idx] ?? '');
        while (values.length && values[values.length - 1] === '') values.pop();
        return { range, values: [values] };
      }) });
    }
    const [rangePart, verb] = path.replace(/^values\//, '').split(':append');
    const isAppend = path.includes(':append');
    const [tab, a1] = rangePart.split('!');
    if (isAppend) {
      const call = { method, kind: 'append', tab };
      log.push(call);
      if (fail(call)) return reply({ error: 'down' }, 500);
      const row = JSON.parse(init.body).values[0];
      // As Google does it (measured 28 Dec 2026): after a blank row, a wide range starts the new row
      // beside the last block of cells; a column A range always starts in column A.
      const broken = a1 !== 'A:A' && tabs[tab].some((r) => !r.some(Boolean));
      const from = broken ? tabs[tab].at(-1).lastIndexOf('') + 1 : 0;
      tabs[tab].push([...Array(from).fill(''), ...row]);
      const n = tabs[tab].length;
      return reply({ updates: { updatedRange: `${tab}!${colLetter(from + 1)}${n}:${colLetter(row.length)}${n}`, updatedData: { values: [row] } } });
    }
    const m = a1.match(/^([A-Z]+)(\d*):([A-Z]+)(\d*)$/);
    const whole = !m[2];
    if (method === 'PUT') {
      const call = { method, kind: 'update', tab, row: Number(m[2]) };
      log.push(call);
      if (fail(call)) return reply({ error: 'down' }, 500);
      tabs[tab][Number(m[2]) - 1] = JSON.parse(init.body).values[0];
      return reply({ updatedData: { values: [tabs[tab][Number(m[2]) - 1]] } });
    }
    const kind = whole ? 'read_whole' : Number(m[2]) === 1 ? 'headers' : 'row';
    const call = { method, kind, tab, row: Number(m[2]) || 0 };
    log.push(call);
    if (fail(call)) return reply({ error: 'down' }, 500);
    if (whole) return reply({ values: tabs[tab] });
    const row = tabs[tab][Number(m[2]) - 1];
    return reply({ values: row ? [row] : [] });
  }
  const recordsOf = (tab) => tabs[tab].slice(1).map((row) => Object.fromEntries(HEADERS[tab].map((h, i) => [h, row[i] ?? ''])));
  return { fetchStub, log, tabs, recordsOf };
}

const realFetch = globalThis.fetch;
let sub = 0;
async function post(sheet, { payload = {}, waitUntil, env = ENV } = {}) {
  sub += 1;
  globalThis.fetch = sheet.fetchStub;
  try {
    const body = { email: 'founder@example.test', name: 'TEST Founder', company: 'TEST Co', description: 'TEST', host: 'westpeek.ventures', form: 'founder_apply', submission_id: `sub_${sub}`, ...payload };
    const request = new Request('https://network.joinwestpeek.com/api/intake/site-form', {
      method: 'POST',
      headers: { 'content-type': 'application/json', [intakeMod.SITE_FORM_SECRET_HEADER]: SECRET },
      body: JSON.stringify(body)
    });
    const res = await door.onRequestPost({ request, env, waitUntil });
    return { status: res.status, body: await res.json(), submission_id: body.submission_id };
  } finally {
    globalThis.fetch = realFetch;
  }
}


const guardFor = async (submissionId) => ({ replay_id: `r_${submissionId}`, provider: intakeMod.SITE_FORM_PROVIDER, signature_hash: await intakeMod.submissionHash(submissionId), status: 'accepted' });

// 1. A new submission: contact first, guard after, contacts never read whole.
{
  const sheet = fakeSheets({ contacts: [{ contact_id: 'c_other', email: 'someone@example.test' }] });
  const waited = [];
  const res = await post(sheet, { waitUntil: (p) => waited.push(p) });
  equal(res.status, 200, 'a new submission is saved');
  equal(res.body.result, 'created', 'a new email creates a contact');
  equal(res.body.guard, 'recorded', 'the guard row is recorded');
  const contacts = sheet.recordsOf('contacts');
  equal(contacts.length, 2, 'one contact row was added');
  equal(contacts[1].email, 'founder@example.test', 'the new row is this founder');
  const appends = sheet.log.filter((c) => c.kind === 'append').map((c) => c.tab);
  equal(appends.join(','), 'contacts,provider_replay_guard', 'the contact is written before the guard');
  ok(!sheet.log.some((c) => c.kind === 'read_whole'), `no tab is read whole (A:ZZ); reads: ${sheet.log.map((c) => `${c.kind}:${c.tab}`).join(' ')}`);
  equal(waited.length, 1, 'the work is handed to waitUntil');
  ok(waited[0] instanceof Promise, 'waitUntil gets the in-flight work');
  await waited[0];

  // 2. The same submission again: answered, no second row.
  globalThis.fetch = sheet.fetchStub;
  const again = await (async () => {
    const request = new Request('https://network.joinwestpeek.com/api/intake/site-form', {
      method: 'POST', headers: { 'content-type': 'application/json', [intakeMod.SITE_FORM_SECRET_HEADER]: SECRET },
      body: JSON.stringify({ email: 'founder@example.test', name: 'TEST Founder', host: 'westpeek.ventures', form: 'founder_apply', submission_id: res.submission_id })
    });
    const r = await door.onRequestPost({ request, env: ENV });
    return { status: r.status, body: await r.json() };
  })();
  globalThis.fetch = realFetch;
  equal(again.body.result, 'duplicate_ignored', 'a retry is answered without a write');
  equal(again.body.contact_id, contacts[1].contact_id, 'a retry returns the contact it made');
  equal(sheet.recordsOf('contacts').length, 2, 'a retry adds no row');
  equal(sheet.recordsOf('provider_replay_guard').length, 1, 'a retry adds no guard row');
}

// 3. A guard row with no contact (the 79 lost rows): the contact is written now.
{
  const sheet2 = fakeSheets({ guard: [await guardFor('lost_2')] });
  const healed = await post(sheet2, { payload: { submission_id: 'lost_2' } });
  equal(healed.status, 200, 'a guard row without its contact is not an error');
  equal(healed.body.result, 'healed', 'the missing contact is written, not ignored');
  equal(sheet2.recordsOf('contacts').length, 1, 'the healed contact row exists');
  equal(sheet2.recordsOf('provider_replay_guard').length, 1, 'no second guard row');
}

// 4. An email that already has a contact: a newer row for the same person, no row written over.
{
  const sheet = fakeSheets({ contacts: [{ contact_id: 'c_a', email: 'a@example.test' }, { contact_id: 'c_known', email: 'founder@example.test', full_name: 'Known Name', relationship_owner: 'Scooter', tags: 'Existing' }] });
  const res = await post(sheet);
  equal(res.body.result, 'updated', 'an existing email is updated');
  const rows = sheet.recordsOf('contacts');
  equal(rows.length, 3, 'one newer row for an existing email');
  equal(rows[2].contact_id, 'c_known', 'the same contact keeps its id');
  equal(rows[2].relationship_owner, 'Scooter', 'the owner is kept');
  ok(rows[2].tags.includes('Existing'), 'existing tags are kept');
  equal(rows[1].tags, 'Existing', 'the older row is not written over');
  equal(rows[0].contact_id, 'c_a', 'the other contact is untouched');
  ok(!sheet.log.some((c) => c.kind === 'update' && c.tab === 'contacts'), 'no contact row is written over');

  // An archived person who sends a form again stays archived: the newest row says how they stand.
  const gone = fakeSheets({ contacts: [
    { contact_id: 'c_gone', email: 'founder@example.test', tags: 'Existing', updated_at: '2026-01-01T00:00:00.000Z' },
    { contact_id: 'c_gone', email: 'founder@example.test', tags: 'Existing', status: 'archived', updated_at: '2026-02-01T00:00:00.000Z' }
  ] });
  equal((await post(gone)).body.contact_id, 'c_gone', 'no second person');
  equal(gone.recordsOf('contacts').at(-1).status, 'archived', 'their newest row is still archived');
  ok(sheet.log.some((c) => c.kind === 'row' && c.tab === 'contacts' && c.row === 3), 'only the matched row is read in full');
  ok(!sheet.log.some((c) => c.kind === 'read_whole'), 'contacts is never read whole on update');
}

// 4b. A blank row in the tab (28 Dec 2026): the next contacts still start in column A, one under the other.
{
  const sheet = fakeSheets({ contacts: [{ contact_id: 'c_one', email: 'one@example.test' }] });
  sheet.tabs.contacts.push(sheet.tabs.contacts[0].map(() => ''), sheet.tabs.contacts[0].map((h) => (h === 'contact_id' ? 'c_two' : h === 'email' ? 'two@example.test' : h === 'phone' ? '' : 'x')));
  for (const email of ['three@example.test', 'four@example.test']) {
    const res = await post(sheet, { payload: { email } });
    equal(res.status, 200, `${email} is saved`);
  }
  equal(sheet.recordsOf('contacts').slice(-2).map((c) => c.email).join(','), 'three@example.test,four@example.test', 'both people can be read back under the headers');
}

// 5. The guard fails after the contact is saved: still a saved submission.
{
  const sheet = fakeSheets({ fail: (c) => c.kind === 'append' && c.tab === 'provider_replay_guard' });
  const errors = [];
  const origError = console.error;
  console.error = (...a) => errors.push(a.join(' '));
  const res = await post(sheet);
  console.error = origError;
  equal(res.status, 200, 'a saved contact is a saved submission even if the guard fails');
  equal(res.body.guard, 'not_recorded', 'the response says the guard was not recorded');
  equal(sheet.recordsOf('contacts').length, 1, 'the contact is there');
  ok(errors.some((e) => /guard row not written/.test(e)), 'the guard failure is logged');
}

// 6. The contact write fails: refused, and no guard row (so the retry writes it).
{
  const sheet = fakeSheets({ fail: (c) => c.kind === 'append' && c.tab === 'contacts' });
  const res = await post(sheet);
  equal(res.body.ok, false, 'a failed contact write is never ok');
  ok(res.status >= 500, `a failed contact write is a 5xx (got ${res.status})`);
  equal(sheet.recordsOf('provider_replay_guard').length, 0, 'no guard row is left without its contact');
}

// 7. Sheets down: token, column read.
// The token is cached per service-account key, so the token outage uses a key never seen before.
const OTHER_KEY = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } }).privateKey;
for (const [label, opts, env] of [['token', { tokenDown: true }, { ...ENV, GOOGLE_PRIVATE_KEY: OTHER_KEY }], ['column read', { fail: (c) => c.kind === 'columns' }, ENV]]) {
  const sheet = fakeSheets(opts);
  const res = await post(sheet, { env });
  equal(res.body.ok, false, `Sheets ${label} down is never ok`);
  ok(res.status >= 500, `Sheets ${label} down is a 5xx (got ${res.status})`);
  equal(sheet.recordsOf('contacts').length, 0, `Sheets ${label} down writes nothing`);
  if (label === 'token') ok(sheet.log.some((c) => c.kind === 'token'), 'the token outage really asked for a token');
}

// 8. The matched row moved between the two reads: refused, nobody's row overwritten.
{
  const sheet = fakeSheets({ contacts: [{ contact_id: 'c_known', email: 'founder@example.test' }, { contact_id: 'c_b', email: 'b@example.test' }] });
  const base = sheet.fetchStub;
  sheet.fetchStub = async (input, init) => {
    const res = await base(input, init);
    // After the column read, a row above is deleted: row 2 is now someone else.
    if (String(input).includes('values:batchGet') && String(input).includes('contacts')) sheet.tabs.contacts.splice(1, 1);
    return res;
  };
  const res = await post(sheet);
  equal(res.body.ok, false, 'a row that moved is refused, not overwritten');
  equal(sheet.recordsOf('contacts')[0].contact_id, 'c_b', 'the other contact is untouched');
  ok(!sheet.log.some((c) => c.kind === 'update'), 'no update was written');
}

// 8b. The matched row is gone by the second read (the tab got shorter): refused too, and the retry saves.
{
  const sheet = fakeSheets({ contacts: [{ contact_id: 'c_a', email: 'a@example.test' }, { contact_id: 'c_known', email: 'founder@example.test', tags: 'Existing' }] });
  const base = sheet.fetchStub;
  let removed = false;
  sheet.fetchStub = async (input, init) => {
    const res = await base(input, init);
    if (!removed && String(input).includes('values:batchGet') && String(input).includes('contacts')) { sheet.tabs.contacts.splice(1, 1); removed = true; }
    return res;
  };
  const refused = await post(sheet);
  equal(refused.status, 503, 'a row that is no longer there is refused');
  equal(sheet.recordsOf('contacts').length, 1, 'and nothing was written');
  equal((await post(sheet)).body.contact_id, 'c_known', 'the retry saves on the same person');
  ok(sheet.recordsOf('contacts').at(-1).tags.includes('Existing'), 'with their tags');
}

console.log(`site-form door PASS — ${checks} checks`);
