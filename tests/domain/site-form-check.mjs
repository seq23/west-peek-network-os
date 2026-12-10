/**
 * POST /api/intake/site-form-check (10 Dec 2026): the hourly form watch asks which leads own a
 * contacts row. Runs the shipping handler (transpiled) against a fake Google Sheets and proves:
 *   - a lead's hash is found only when a REAL contact row has that email (case and spaces ignored);
 *   - a proof (Tier 4) row never counts as the lead's contact;
 *   - no email goes out: the answer holds only hashes the caller sent, plus a count;
 *   - the shared secret is required; bad or too many hashes are refused;
 *   - Sheets down, or a contacts tab that reads as empty, is a 503 refusal, never "found none";
 *   - only the two columns are read, never the whole tab;
 *   - the middleware lets the door through with no session (lead watch has none);
 *   - contactEmailHash matches the value pinned on the watch side (join-west-peek-main).
 * Registered in test:site-form-intake (run by validate:everything in CI).
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { transpile } from './_transpile.mjs';

const load = transpile(['functions/api/intake/site-form-check.ts'], 'site-form-check-');
const door = await load('functions/api/intake/site-form-check.ts');
const sheetsMod = await load('functions/_shared/sheets.ts');
const intakeMod = await load('functions/_shared/siteFormIntake.ts');
const HEADERS = sheetsMod.TAB_HEADERS;

let checks = 0;
const ok = (c, m) => { assert.ok(c, m); checks += 1; };
const equal = (a, b, m) => { assert.equal(a, b, m); checks += 1; };

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
const SECRET = `t-${randomUUID()}`;
const SHEET_ID = 'sheet-under-test';
const ENV = { GOOGLE_SHEET_ID: SHEET_ID, GOOGLE_SERVICE_ACCOUNT_EMAIL: 'door-test@example.test', GOOGLE_PRIVATE_KEY: privateKey, WP_NETWORK_OS_INTAKE_SECRET: SECRET };
const colIndex = (letters) => [...letters].reduce((acc, ch) => acc * 26 + ch.charCodeAt(0) - 64, 0) - 1;

function fakeSheets({ contacts = [], down = false } = {}) {
  const tab = [[...HEADERS.contacts], ...contacts.map((r) => HEADERS.contacts.map((h) => r[h] ?? ''))];
  const log = [];
  const reply = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  async function fetchStub(input, init = {}) {
    const url = new URL(String(input));
    if (url.hostname === 'oauth2.googleapis.com') return reply({ access_token: 'tok', expires_in: 3600 });
    const path = decodeURIComponent(url.pathname.split(`/spreadsheets/${SHEET_ID}/`)[1] || '');
    if (path.startsWith('values:batchGet')) {
      const ranges = url.searchParams.getAll('ranges');
      log.push({ kind: 'columns', ranges });
      if (down) return reply({ error: 'down' }, 500);
      return reply({ valueRanges: ranges.map((range) => {
        const m = range.split('!')[1].match(/^([A-Z]+)(\d+):([A-Z]+)$/);
        const values = tab.slice(Number(m[2]) - 1).map((row) => row[colIndex(m[1])] ?? '');
        while (values.length && values[values.length - 1] === '') values.pop();
        return { range, values: [values] };
      }) });
    }
    const a1 = path.replace(/^values\//, '').split('!')[1] || '';
    const m = a1.match(/^([A-Z]+)(\d*):([A-Z]+)(\d*)$/);
    log.push({ kind: m && !m[2] ? 'read_whole' : 'row', a1, method: init.method || 'GET' });
    if (down) return reply({ error: 'down' }, 500);
    return reply({ values: m && Number(m[2]) === 1 ? [tab[0]] : tab });
  }
  return { fetchStub, log };
}

const realFetch = globalThis.fetch;
async function ask(sheet, body, { secret = SECRET, env = ENV } = {}) {
  globalThis.fetch = sheet.fetchStub;
  try {
    const request = new Request('https://network.joinwestpeek.com/api/intake/site-form-check', {
      method: 'POST', headers: { 'content-type': 'application/json', ...(secret ? { [intakeMod.SITE_FORM_SECRET_HEADER]: secret } : {}) },
      body: typeof body === 'string' ? body : JSON.stringify(body)
    });
    const res = await door.onRequestPost({ request, env });
    return { status: res.status, body: await res.json() };
  } finally { globalThis.fetch = realFetch; }
}
const h = (e) => intakeMod.contactEmailHash(e);

// The pin shared with join-west-peek-main scripts/test_lead_watch.mjs: same input, same hash.
equal(await h('  Founder@Example.TEST '), await h('founder@example.test'), 'case and spaces do not change the hash');
const PIN = await h('founder@example.test');
equal(PIN, '1def60b5410b0e92a0301eef0bbae8062ce4fa207b1b5158e2424581e93ad1b0', 'the pinned value (the same pin is in join-west-peek-main scripts/test_lead_watch.mjs)');
ok(/^[0-9a-f]{64}$/.test(PIN), 'the hash is 64 lowercase hex');

const contacts = [
  { contact_id: 'c1', email: 'Founder@Example.test' },
  { contact_id: 'c2', email: 'proofonly@example.test', proof_fixture: 'true', proof_run_id: 'wpno-tier4-x' },
  { contact_id: 'c3', email: 'other@example.test' }
];

// 1. Found and not found; a proof row is not a contact; no email in the answer.
{
  const sheet = fakeSheets({ contacts });
  const missing = await h('nobody@example.test');
  const proofOnly = await h('proofonly@example.test');
  const res = await ask(sheet, { hashes: [PIN, missing, proofOnly] });
  equal(res.status, 200, 'a good ask is answered');
  equal(res.body.ok, true, 'ok');
  assert.deepEqual(res.body.found, [PIN]); checks += 1;
  equal(res.body.contacts_read, 2, 'only the real contact rows are counted');
  ok(!JSON.stringify(res.body).includes('@'), 'no email address in the answer');
  ok(!sheet.log.some((c) => c.kind === 'read_whole'), 'contacts is never read whole');
  const cols = sheet.log.filter((c) => c.kind === 'columns').flatMap((c) => c.ranges);
  equal(cols.length, 2, 'two columns are read (email, proof_fixture)');
}

// 2. The secret gate.
{
  const res = await ask(fakeSheets({ contacts }), { hashes: [PIN] }, { secret: '' });
  equal(res.status, 401, 'no secret header is refused');
  const bad = await ask(fakeSheets({ contacts }), { hashes: [PIN] }, { secret: `${SECRET}x` });
  equal(bad.status, 401, 'a wrong secret is refused');
  const unset = await ask(fakeSheets({ contacts }), { hashes: [PIN] }, { env: { ...ENV, WP_NETWORK_OS_INTAKE_SECRET: '' } });
  equal(unset.status, 503, 'no secret configured is refused');
}

// 3. Bad asks.
for (const [why, body] of [['not json', '{'], ['no hashes', {}], ['empty list', { hashes: [] }], ['an email instead of a hash', { hashes: ['founder@example.test'] }], ['uppercase hex', { hashes: [PIN.toUpperCase()] }], ['too many', { hashes: Array(201).fill(PIN) }]]) {
  const res = await ask(fakeSheets({ contacts }), body);
  equal(res.status, 400, `${why} is refused`);
}

// 4. Sheets down, or contacts read as empty: a refusal, never "found none".
{
  const down = await ask(fakeSheets({ contacts, down: true }), { hashes: [PIN] });
  ok(down.status >= 500 && down.body.ok === false && !('found' in down.body), `Sheets down is a refusal (got ${down.status})`);
  const empty = await ask(fakeSheets({ contacts: [] }), { hashes: [PIN] });
  equal(empty.status, 503, 'an empty contacts tab is refused');
  equal(empty.body.error_code, 'CONTACTS_EMPTY', 'and says why');
  const onlyProof = await ask(fakeSheets({ contacts: [contacts[1]] }), { hashes: [PIN] });
  equal(onlyProof.status, 503, 'a tab of proof rows only is refused as empty');
}

// 5. The middleware lets it through with no session; an internal route still needs one.
{
  const ts = (await import('typescript')).default;
  const source = readFileSync(new URL('../../functions/_middleware.ts', import.meta.url), 'utf8')
    .replace("from './_shared/auth'", "from 'data:text/javascript,export const authenticatedUserEmail = async () => null;'");
  const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 }, fileName: '_middleware.ts' });
  const mw = await import(`data:text/javascript;charset=utf-8,${encodeURIComponent(outputText)}`);
  const pass = async (path) => {
    let reached = false;
    const res = await mw.onRequest({ request: new Request(`https://network.joinwestpeek.com${path}`, { method: 'POST' }), env: {}, next: async () => { reached = true; return new Response('h'); } });
    return reached && res.status === 200;
  };
  ok(await pass('/api/intake/site-form-check'), 'the check door is reachable with no session');
  ok(!(await pass('/api/contacts/create')), 'an internal route is not');
}

console.log(`site-form-check: ${checks} checks passed`);
