/**
 * The public event form /e/<slug>, run end to end against a fake Google Sheets, a fake Turnstile and a
 * fake KV (23 Dec 2026 security review). It runs the shipping handler (functions/e/[slug].ts and every
 * file it imports, transpiled with the repo's own typescript) and proves, by what the fake sheet got:
 *   - a stranger typing an EXISTING member's email changes nothing about that member's contact; the
 *     submission waits in the review queue (event_attendees + intake_queue, pending_human_review);
 *   - a NEW email still creates its contact;
 *   - no KV binding, or only ONE of the two Turnstile keys = the form is closed (503), nothing is written;
 *   - both Turnstile keys unset = the form runs on the KV limits and the review queue, with a named warning;
 *   - a missing, failed or unreachable Turnstile check is refused, nothing is written;
 *   - the per-IP hour, per-IP day and whole-form day limits refuse with 429, nothing is written;
 *   - a KV that errors refuses (503), it never lets the post through;
 *   - a TEST-named submission never touches contacts and is stored archived + marked;
 *   - the sheet-maintenance writes escape a leading = + - @ (batchWriteCells, appendValues).
 * Registered in `test:event-database-intake` (tier 1, CI).
 */
import assert from 'node:assert/strict';
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { transpile } from './_transpile.mjs';

const load = transpile(['functions/e/[slug].ts', 'functions/api/admin/sheets/maintain.ts'], 'event-form-guard-');
const form = await load('functions/e/[slug].ts');
const maintain = await load('functions/api/admin/sheets/maintain.ts');
const sheetsMod = await load('functions/_shared/sheets.ts');
const guardMod = await load('functions/_shared/eventFormGuard.ts');
const HEADERS = sheetsMod.TAB_HEADERS;

let checks = 0;
function ok(condition, message) { assert.ok(condition, message); checks += 1; }
function equal(actual, expected, message) { assert.equal(actual, expected, message); checks += 1; }

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
const SHEET_ID = 'sheet-under-test';
const SECRETS = { TURNSTILE_SECRET_KEY: `t-${randomUUID()}`, TURNSTILE_SITE_KEY: 'site-key-under-test' };
const EVENT = { event_id: 'evt_1', event_name: 'Pitch Night', event_slug: 'pitch-night', status: 'active', public_form_enabled: 'true' };

function colLetter(n) { let v = n; let o = ''; while (v > 0) { v -= 1; o = String.fromCharCode(65 + (v % 26)) + o; v = Math.floor(v / 26); } return o; }

/** A fake spreadsheet (tabs of rows, row 1 = headers) that records every write in `writes`. */
function fakeSheets({ contacts = [] } = {}) {
  const asRows = (tab, records) => [[...HEADERS[tab]], ...records.map((r) => HEADERS[tab].map((h) => r[h] ?? ''))];
  const tabs = { events: asRows('events', [EVENT]), contacts: asRows('contacts', contacts), event_attendees: asRows('event_attendees', []), intake_queue: asRows('intake_queue', []) };
  const writes = [];
  const reply = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  async function fetchStub(input, init = {}) {
    const url = new URL(String(input));
    if (url.hostname === 'oauth2.googleapis.com') return reply({ access_token: 'tok', expires_in: 3600 });
    const path = decodeURIComponent(url.pathname.split(`/spreadsheets/${SHEET_ID}/`)[1] || '');
    const method = (init.method || 'GET').toUpperCase();
    if (path.includes(':append')) {
      const tab = path.replace(/^values\//, '').split('!')[0];
      writes.push({ method, tab, kind: 'append' });
      tabs[tab].push(JSON.parse(init.body).values[0]);
      const n = tabs[tab].length;
      return reply({ updates: { updatedRange: `${tab}!A${n}:${colLetter(HEADERS[tab].length)}${n}`, updatedData: { values: [tabs[tab][n - 1]] } } });
    }
    if (method !== 'GET') { writes.push({ method, tab: path, kind: 'other' }); return reply(method === 'PUT' ? { updatedData: { values: JSON.parse(init.body).values } } : {}); }
    const [tab, a1] = path.replace(/^values\//, '').split('!');
    if (a1 === 'A:ZZ') return reply({ values: tabs[tab] });
    const rowNumber = Number(a1.match(/^A(\d+):/)?.[1] || 0);
    return reply({ values: tabs[tab][rowNumber - 1] ? [tabs[tab][rowNumber - 1]] : [] });
  }
  const recordsOf = (tab) => tabs[tab].slice(1).map((row) => Object.fromEntries(HEADERS[tab].map((h, i) => [h, row[i] ?? ''])));
  return { fetchStub, writes, recordsOf, tabs };
}

function fakeKv({ fail = false, preset = {} } = {}) {
  const store = new Map(Object.entries(preset));
  return {
    store,
    async get(key) { if (fail) throw new Error('kv down'); return store.has(key) ? store.get(key) : null; },
    async put(key, value) { if (fail) throw new Error('kv down'); store.set(key, value); }
  };
}

const realFetch = globalThis.fetch;
const realError = console.error;
const realWarn = console.warn;
/** Posts the public form. `turnstile` is what the fake Cloudflare answers: 'pass' | 'fail' | 'down' | 'http500'. */
async function post({ sheet, env = {}, fields = {}, turnstile = 'pass', token = 'tok-1', ip = '203.0.113.7', kv } = {}) {
  const stops = [];
  const warnings = [];
  const calls = { turnstile: 0 };
  console.error = (line) => stops.push(String(line));
  console.warn = (line) => warnings.push(String(line));
  globalThis.fetch = async (input, init) => {
    if (String(input).startsWith('https://challenges.cloudflare.com/')) {
      calls.turnstile += 1;
      if (turnstile === 'down') throw new Error('network down');
      if (turnstile === 'http500') return new Response('{}', { status: 500 });
      return new Response(JSON.stringify({ success: turnstile === 'pass' }), { status: 200 });
    }
    return sheet.fetchStub(input, init);
  };
  try {
    const body = new FormData();
    const all = { name: 'Ada Founder', email: 'ada@example.test', company: 'Ada Co', consent_follow_up: 'on', ...fields };
    for (const [k, v] of Object.entries(all)) body.set(k, v);
    if (token !== null) body.set('cf-turnstile-response', token);
    const request = new Request('https://network.joinwestpeek.com/e/pitch-night', { method: 'POST', headers: { 'cf-connecting-ip': ip }, body });
    const fullEnv = { GOOGLE_SHEET_ID: SHEET_ID, GOOGLE_SERVICE_ACCOUNT_EMAIL: 'form-test@example.test', GOOGLE_PRIVATE_KEY: privateKey, ...SECRETS, EVENT_FORM_LIMITS: kv ?? fakeKv(), ...env };
    const res = await form.onRequestPost({ request, env: fullEnv, params: { slug: 'pitch-night' } });
    return { status: res.status, text: await res.text(), stops, warnings, calls };
  } finally {
    globalThis.fetch = realFetch;
    console.error = realError;
    console.warn = realWarn;
  }
}
const noWrites = (sheet, why) => equal(sheet.writes.length, 0, `${why}: nothing was written to the sheet (saw ${JSON.stringify(sheet.writes)})`);

const MEMBER = { contact_id: 'c_member', email: 'member@example.test', full_name: 'Real Member', company: 'Real Co', tags: 'investor', status: 'active', context_summary: 'Met at Demo Day.' };

// 1. HIGH: a stranger types an existing member's email. The contact must stay exactly as it was.
{
  const sheet = fakeSheets({ contacts: [MEMBER] });
  const before = JSON.stringify(sheet.tabs.contacts);
  const res = await post({ sheet, fields: { name: 'Mallory Stranger', email: 'MEMBER@example.test', company: 'Evil Co' } });
  equal(res.status, 200, 'the stranger sees the normal thanks page (no email enumeration)');
  ok(res.text.includes('Thanks'), 'the thanks page is the same for an existing email');
  equal(JSON.stringify(sheet.tabs.contacts), before, 'the existing contact row is byte-for-byte unchanged');
  equal(sheet.writes.filter((w) => w.tab === 'contacts').length, 0, 'no write at all went to contacts');
  const attendee = sheet.recordsOf('event_attendees')[0];
  const intake = sheet.recordsOf('intake_queue')[0];
  equal(attendee.public_name, 'Mallory Stranger', 'the submission is kept in event_attendees');
  equal(attendee.review_status, 'pending_human_review', 'the attendee waits for a person');
  equal(intake.review_status, 'pending_human_review', 'the intake row waits for a person');
  equal(intake.human_review_required, 'true', 'the intake row is flagged for a person');
  equal(intake.database_write_status, 'held_existing_email_for_review', 'the intake row says why it is held');
  equal(intake.profile_id, '', 'the intake row is not linked to the member');
}

// 2. A new email still creates its contact.
{
  const sheet = fakeSheets({ contacts: [MEMBER] });
  const res = await post({ sheet });
  equal(res.status, 200, 'a new person is accepted');
  const contacts = sheet.recordsOf('contacts');
  equal(contacts.length, 2, 'one contact was added');
  equal(contacts[1].email, 'ada@example.test', 'the new contact is the new person');
  equal(sheet.recordsOf('intake_queue')[0].review_status, 'event_intake_received', 'a new person is not held for review');
  equal(sheet.recordsOf('intake_queue')[0].profile_id, contacts[1].contact_id, 'the intake row links to the new contact');
}

async function get(env = {}) {
  const warnings = [];
  console.warn = (line) => warnings.push(String(line));
  console.error = () => {};
  globalThis.fetch = async (input, init) => sheetFor.fetchStub(input, init);
  const sheetFor = fakeSheets();
  try {
    const fullEnv = { GOOGLE_SHEET_ID: SHEET_ID, GOOGLE_SERVICE_ACCOUNT_EMAIL: 'form-test@example.test', GOOGLE_PRIVATE_KEY: privateKey, ...SECRETS, EVENT_FORM_LIMITS: fakeKv(), ...env };
    const res = await form.onRequestGet({ request: new Request('https://network.joinwestpeek.com/e/pitch-night'), env: fullEnv, params: { slug: 'pitch-night' } });
    return { status: res.status, text: await res.text(), warnings };
  } finally {
    globalThis.fetch = realFetch; console.error = realError; console.warn = realWarn;
  }
}

// 3. Missing KV, or only ONE of the two Turnstile keys = closed (503), no write, a named stop.
for (const [label, env, named] of [
  ['EVENT_FORM_LIMITS missing', { EVENT_FORM_LIMITS: null }, 'EVENT_FORM_LIMITS'],
  ['TURNSTILE_SITE_KEY set without its secret', { TURNSTILE_SECRET_KEY: undefined }, 'TURNSTILE_SECRET_KEY'],
  ['TURNSTILE_SECRET_KEY set without its site key', { TURNSTILE_SITE_KEY: undefined }, 'TURNSTILE_SITE_KEY'],
  ['both Turnstile keys unset AND KV missing', { TURNSTILE_SECRET_KEY: undefined, TURNSTILE_SITE_KEY: undefined, EVENT_FORM_LIMITS: null }, 'EVENT_FORM_LIMITS']
]) {
  const sheet = fakeSheets();
  const res = await post({ sheet, env, kv: undefined });
  equal(res.status, 503, `${label}: the form is closed`);
  noWrites(sheet, label);
  equal(res.calls.turnstile, 0, `${label}: Cloudflare is not asked`);
  ok(res.stops.some((s) => s.startsWith(guardMod.STOP_NOT_CONFIGURED) && s.includes(named)), `${label}: the named stop ${guardMod.STOP_NOT_CONFIGURED} is logged with ${named}`);
  ok(!res.text.includes(SECRETS.TURNSTILE_SECRET_KEY), 'the secret never reaches the page');
  const page = await get(env);
  equal(page.status, 503, `${label}: the page is closed too`);
}

// 3b. Both Turnstile keys unset (KV bound): the form runs on the limits and the review queue, with a named warning.
{
  const off = { TURNSTILE_SECRET_KEY: undefined, TURNSTILE_SITE_KEY: undefined };
  const sheet = fakeSheets({ contacts: [MEMBER] });
  const before = JSON.stringify(sheet.tabs.contacts);
  const res = await post({ sheet, env: off, token: null, fields: { name: 'Mallory Stranger', email: 'member@example.test' } });
  equal(res.status, 200, 'Turnstile off: a post without any token is accepted');
  equal(res.calls.turnstile, 0, 'Turnstile off: Cloudflare is never asked');
  equal(res.warnings.filter((w) => w.startsWith(guardMod.WARN_TURNSTILE_NOT_CONFIGURED)).length, 1, 'Turnstile off: TURNSTILE_NOT_CONFIGURED is warned exactly once per request');
  equal(JSON.stringify(sheet.tabs.contacts), before, 'Turnstile off: an existing email still never touches the contact');
  equal(sheet.recordsOf('intake_queue')[0].review_status, 'pending_human_review', 'Turnstile off: an existing email still waits for a person');

  const fresh = await post({ sheet: fakeSheets(), env: off, token: null });
  equal(fresh.status, 200, 'Turnstile off: a new person is accepted');

  const limitSheet = fakeSheets();
  const limited = await post({ sheet: limitSheet, env: off, token: null, kv: fakeKv({ preset: { [`evt:all:d:${new Date().toISOString().slice(0, 10)}`]: String(guardMod.EVENT_FORM_LIMITS_POLICY.perDay) } }) });
  equal(limited.status, 429, 'Turnstile off: the whole-form day limit still refuses (429)');
  noWrites(limitSheet, 'Turnstile off, limit hit');

  const down = await post({ sheet: fakeSheets(), env: off, token: null, kv: fakeKv({ fail: true }) });
  equal(down.status, 503, 'Turnstile off: a failing KV still refuses (503)');

  const page = await get(off);
  equal(page.status, 200, 'Turnstile off: the form page opens');
  ok(!page.text.includes('cf-turnstile') && !page.text.includes('challenges.cloudflare.com'), 'Turnstile off: no widget and no Cloudflare script on the page');
  equal(page.warnings.filter((w) => w.startsWith(guardMod.WARN_TURNSTILE_NOT_CONFIGURED)).length, 1, 'Turnstile off: the page request warns once too');
}

// 3c. Both keys set: Turnstile is enforced and the widget shows.
{
  const page = await get({});
  ok(page.text.includes('cf-turnstile') && page.text.includes('site-key-under-test'), 'Turnstile on: the widget is on the page with the site key');
  equal(page.warnings.length, 0, 'Turnstile on: no TURNSTILE_NOT_CONFIGURED warning');
  const res = await post({ sheet: fakeSheets(), token: null });
  equal(res.status, 400, 'Turnstile on: a post with no token is still refused');
}

// 4. A missing, failed or unreachable check is refused.
{
  const cases = [
    ['no token', { token: null }, 400],
    ['empty token', { token: '' }, 400],
    ['oversize token', { token: 'x'.repeat(2049) }, 400],
    ['Cloudflare says fail', { turnstile: 'fail' }, 400],
    ['Cloudflare unreachable', { turnstile: 'down' }, 503],
    ['Cloudflare answers 500', { turnstile: 'http500' }, 503]
  ];
  for (const [label, opts, status] of cases) {
    const sheet = fakeSheets({ contacts: [MEMBER] });
    const res = await post({ sheet, ...opts });
    equal(res.status, status, `${label}: refused with ${status}`);
    noWrites(sheet, label);
  }
}

// 5. Limits: per-IP hour, per-IP day, whole-form day.
{
  const policy = guardMod.EVENT_FORM_LIMITS_POLICY;
  const request = new Request('https://x.test/', { headers: { 'cf-connecting-ip': '198.51.100.9' } });
  const env = { ...SECRETS, EVENT_FORM_LIMITS: fakeKv() };
  for (let i = 0; i < policy.perIpPerHour; i += 1) equal(await guardMod.countSubmission(env, request), 'counted', `submission ${i + 1} from one IP is counted`);
  equal(await guardMod.countSubmission(env, request), 'limited', 'the per-IP hour limit refuses the next one');

  const day = new Date().toISOString().slice(0, 10);
  const keys = [...env.EVENT_FORM_LIMITS.store.keys()];
  ok(keys.every((k) => !k.includes('198.51.100.9')), 'the raw IP never becomes a KV key');
  const dayKey = keys.find((k) => k.startsWith('evt:ip:d:'));
  const wholeKey = `evt:all:d:${day}`;
  const kvDay = fakeKv({ preset: { [dayKey]: String(policy.perIpPerDay) } });
  equal(await guardMod.countSubmission({ ...SECRETS, EVENT_FORM_LIMITS: kvDay }, request), 'limited', 'the per-IP day limit refuses');
  const kvAll = fakeKv({ preset: { [wholeKey]: String(policy.perDay) } });
  equal(await guardMod.countSubmission({ ...SECRETS, EVENT_FORM_LIMITS: kvAll }, request), 'limited', 'the whole-form day limit refuses');
  equal(kvAll.store.size, 1, 'a refused submission is not counted');

  // And through the real handler: 429, nothing written.
  const sheet = fakeSheets();
  const res = await post({ sheet, kv: fakeKv({ preset: { [wholeKey]: String(policy.perDay) } }) });
  equal(res.status, 429, 'at the limit the form answers 429');
  noWrites(sheet, 'limit hit');
}

// 6. A KV that errors never lets a post through.
{
  const sheet = fakeSheets();
  const res = await post({ sheet, kv: fakeKv({ fail: true }) });
  equal(res.status, 503, 'a failing limits store refuses (503)');
  noWrites(sheet, 'limits store down');
  ok(res.stops.some((s) => s.startsWith(guardMod.STOP_LIMITS_UNAVAILABLE)), 'the named stop is logged');
}

// 7. TEST submissions: no contact, stored archived and marked, nothing for a real list.
{
  const sheet = fakeSheets({ contacts: [MEMBER] });
  const before = JSON.stringify(sheet.tabs.contacts);
  const res = await post({ sheet, fields: { name: 'TEST Ada', email: 'member@example.test' } });
  equal(res.status, 200, 'a TEST submission is accepted');
  equal(JSON.stringify(sheet.tabs.contacts), before, 'a TEST submission never touches contacts');
  const attendee = sheet.recordsOf('event_attendees')[0];
  const intake = sheet.recordsOf('intake_queue')[0];
  for (const [label, row] of [['attendee', attendee], ['intake', intake]]) {
    equal(row.review_status, 'archived', `the TEST ${label} row is archived (out of the review and attendee lists)`);
    equal(row.proof_fixture, 'true', `the TEST ${label} row is marked proof_fixture`);
    equal(row.proof_status, 'test_submission', `the TEST ${label} row says test_submission`);
  }
  // Lower-case "test" is a real person's name, not the marker.
  const sheet2 = fakeSheets();
  await post({ sheet: sheet2, fields: { name: 'testa Person', email: 'real@example.test' } });
  equal(sheet2.recordsOf('contacts').length, 1, 'a name that only starts with the letters "test" is a real person');
}

// 8. Sheet maintenance writes: a leading = + - @ never becomes a formula.
{
  const sent = [];
  globalThis.fetch = async (input, init) => { sent.push({ url: String(input), body: JSON.parse(init.body) }); return new Response('{}', { status: 200 }); };
  try {
    const env = { GOOGLE_SHEET_ID: SHEET_ID };
    await maintain.batchWriteCells(env, 'tok', 'contacts', [{ cell: 'B2', value: '=IMPORTXML("https://evil.example","//a")' }, { cell: 'C2', value: '@SUM(1)' }, { cell: 'D2', value: 'plain' }]);
    await maintain.appendValues(env, 'tok', 'sheet_maintenance_log!A:ZZ', [['=HYPERLINK("https://evil.example")', '+1', '-1', 'ok']]);
  } finally { globalThis.fetch = realFetch; }
  const batch = sent[0].body.data.map((d) => d.values[0][0]);
  equal(batch[0], `'=IMPORTXML("https://evil.example","//a")`, 'batchWriteCells escapes =');
  equal(batch[1], "'@SUM(1)", 'batchWriteCells escapes @');
  equal(batch[2], 'plain', 'batchWriteCells leaves plain text alone');
  const appended = sent[1].body.values[0];
  equal(appended[0], `'=HYPERLINK("https://evil.example")`, 'appendValues escapes =');
  equal(appended[1], "'+1", 'appendValues escapes +');
  equal(appended[2], "'-1", 'appendValues escapes -');
  equal(appended[3], 'ok', 'appendValues leaves plain text alone');
}

// The deployed config itself: wrangler.toml is the source of truth for this Pages project's plain
// variables and bindings, so what it declares (plus the one Pages secret) must leave the form open.
{
  const tables = readFileSync(new URL('../../wrangler.toml', import.meta.url), 'utf8')
    .split('\n').filter((line) => !line.trimStart().startsWith('#')).join('\n')
    .split(/^(?=\[)/m);
  const env = { TURNSTILE_SECRET_KEY: SECRETS.TURNSTILE_SECRET_KEY };
  for (const table of tables) {
    if (table.startsWith('[vars]')) env.TURNSTILE_SITE_KEY = /^TURNSTILE_SITE_KEY = "([^"]+)"$/m.exec(table)?.[1];
    if (table.startsWith('[[kv_namespaces]]') && /^binding = "EVENT_FORM_LIMITS"$/m.test(table) && /^id = "[0-9a-f]{32}"$/m.test(table)) env.EVENT_FORM_LIMITS = fakeKv();
  }
  equal(guardMod.missingGuardConfig(env).join(','), '', 'wrangler.toml leaves no guard setting missing in production');
  ok(env.TURNSTILE_SITE_KEY, 'wrangler.toml declares the public Turnstile site key, so the challenge is on');
}

console.log(`EVENT FORM GUARD OK — ${checks} checks: existing contacts are never overwritten by the public form, Turnstile and limits fail closed, TEST submissions stay out of contacts, maintenance writes are escaped.`);
