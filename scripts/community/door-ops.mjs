#!/usr/bin/env node
/**
 * The publish-time operations Scooter asked for on 1 Dec 2026, run against a Network OS through its
 * secret-gated doors (functions/api/intake/{member-count,test-entries,retention-proof}.ts):
 *
 *   npm run community:member-count      -- --env production [--site https://joinwestpeek.com]
 *   npm run community:clear-test-entries -- --env production --targets '<json>' [--include-flagged] [--apply]
 *   npm run community:retention-proof   -- --env production
 *   npm run community:fake-entry-check  -- --env production [--since <ISO date>]   (read only)
 *
 * --env production -> https://network.joinwestpeek.com ; --url <https origin> for a branch preview;
 * --env local -> the shipping functions over an in-memory sheet seeded with sample TEST rows (no
 * Google, no secret), so the script itself is proven without touching a real sheet. For
 * fake-entry-check, local plays a practice fake-entry run first (--local-empty: none;
 * --local-skip <unticked|ticked|code|approve|introduce>: one step left out).
 * The secret is WP_NETWORK_OS_INTAKE_SECRET from the environment (the job runner injects it); it is
 * never printed. Clearing is a dry run unless --apply is given. Exits non-zero on any failure
 * (NAMED_STOP=... on a missing secret or a bad argument) and prints one line starting
 * `DOOR_OPS OK <command>` when the operation did what it says.
 *
 * --report <file.md> also appends what happened, in plain words, to a results file for Scooter (his
 * 1 Dec ask: "send me the results"). A failure is written there too, as NOT CLEAN, never left out.
 */
import { randomBytes } from 'node:crypto';
import { appendFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

const publicFetch = globalThis.fetch; // kept before --env local swaps in its fake Google fetch

const [command, ...argv] = process.argv.slice(2);
const COMMANDS = ['member-count', 'clear-test-entries', 'retention-proof', 'fake-entry-check'];
const arg = (name) => { const i = argv.indexOf(`--${name}`); return i >= 0 ? argv[i + 1] : undefined; };
const flag = (name) => argv.includes(`--${name}`);
const stop = (code, why) => { console.error(`NAMED_STOP=${code} ${why}`); process.exit(2); };
const reportPath = arg('report');
const TITLES = { 'member-count': 'Members in the network list', 'clear-test-entries': 'Clearing your named test entries', 'retention-proof': 'The 24-month and 12-month deletions', 'fake-entry-check': 'The end-to-end run with TEST entries' };
function report(lines) {
  if (!reportPath) return;
  mkdirSync(dirname(reportPath), { recursive: true });
  const when = new Date().toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
  appendFileSync(reportPath, `## ${TITLES[command]} (${envName}, ${when})\n${lines.map((l) => `- ${l}`).join('\n')}\n\n`);
}
const fail = (line, said) => { console.error(line); report(Array.isArray(said) ? said : [`NOT CLEAN: ${said}`]); process.exit(1); };

if (!COMMANDS.includes(command)) stop('BAD_COMMAND', `use one of: ${COMMANDS.join(', ')}`);
const envName = arg('env') || (arg('url') ? 'preview' : '');
if (!['production', 'preview', 'local'].includes(envName)) stop('BAD_ENV', 'pass --env production, --env local, or --url <branch preview origin>');

function originFor() {
  if (envName === 'production') return 'https://network.joinwestpeek.com';
  let u; try { u = new URL(arg('url') || ''); } catch { stop('BAD_URL', '--url is not a URL'); }
  const host = u.hostname.toLowerCase();
  const suffix = '.west-peek-network-os.pages.dev';
  if (u.protocol !== 'https:' || !host.endsWith(suffix) || host.slice(0, -suffix.length).includes('.')) stop('BAD_URL', '--url must be a https Network OS branch preview');
  return u.origin;
}

let targets = [];
if (command === 'clear-test-entries') {
  try { targets = JSON.parse(arg('targets') || ''); } catch { stop('BAD_TARGETS', "--targets must be JSON: [{\"email\"|\"name\", \"from\", \"to\"}]"); }
}
const body = command === 'clear-test-entries'
  ? { targets, include_flagged_test: flag('include-flagged'), ...(flag('apply') ? { apply: true, confirm: 'DELETE TEST ENTRIES' } : {}) }
  : undefined;
const method = ['member-count', 'fake-entry-check'].includes(command) ? 'GET' : 'POST';
const since = arg('since');
if (since !== undefined && !Number.isFinite(Date.parse(since))) stop('BAD_SINCE', '--since must be a date, e.g. 2026-12-05');
const path = { 'member-count': '/api/intake/member-count', 'clear-test-entries': '/api/intake/test-entries', 'retention-proof': '/api/intake/retention-proof', 'fake-entry-check': `/api/intake/fake-entry-check${since ? `?since=${encodeURIComponent(new Date(Date.parse(since)).toISOString())}` : ''}` }[command];

async function localApp() {
  const { fakeGoogle, loadFunctions, makeApp, playFakeEntryRun, sessionCookie, throwawayKey } = await import('../../tests/integration/community-harness.mjs');
  const contract = (await import('../../_sheets_schema_contract.json', { with: { type: 'json' } })).default.tabs;
  const H = contract.contacts.headers;
  const row = (o) => H.map((h) => o[h] ?? '');
  const sat = '2026-11-28T18:00:00.000Z';
  const google = fakeGoogle({ contacts: [H,
    row({ contact_id: 'c1', full_name: 'Sample Member', email: 'member@example.com', created_at: '2026-01-01T00:00:00.000Z' }),
    row({ contact_id: 'c2', full_name: 'Sample Person', email: 'sample.test@example.com', company: 'Test Company', created_at: sat, created_by: 'site_form:joinwestpeek.com:community_join_home' })
  ], intake_queue: [contract.intake_queue.headers] });
  globalThis.fetch = google.fetch;
  const secret = randomBytes(24).toString('hex');
  const env = { WP_NETWORK_OS_INTAKE_SECRET: secret, APP_SESSION_SECRET: randomBytes(24).toString('hex'), ADMIN_EMAIL_ALLOWLIST: 'scooter@westpeek.ventures', GOOGLE_SHEET_ID: 'sheet_local_door_ops', GOOGLE_SERVICE_ACCOUNT_EMAIL: 'sa@local.iam.gserviceaccount.com', GOOGLE_PRIVATE_KEY: throwawayKey() };
  const fns = await loadFunctions();
  const app = makeApp(fns, env);
  // fake-entry-check: a practice fake-entry run first (the RUNBOOK's steps, through the shipping
  // doors), unless --local-empty or --local-skip <step> asks for a run that should not come out clean.
  if (command === 'fake-entry-check' && !flag('local-empty')) {
    await playFakeEntryRun(app, { secret, cookie: await sessionCookie(fns, env.APP_SESSION_SECRET, 'scooter@westpeek.ventures'), skip: arg('local-skip') || '' });
  }
  return { secret, send: (req) => app(req) };
}

let secret = process.env.WP_NETWORK_OS_INTAKE_SECRET || '';
let send = (req) => fetch(req);
let origin = 'https://network.joinwestpeek.com';
if (envName === 'local') ({ secret, send } = await localApp());
else origin = originFor();
if (secret.trim().length < 16) stop('WP_NETWORK_OS_INTAKE_SECRET_MISSING', 'the door secret is not in this environment; the job runner injects it from the vault');

const headers = { accept: 'application/json', 'x-wp-network-os-intake-secret': secret.trim() };
if (body) headers['content-type'] = 'application/json';
let res;
try {
  res = await send(new Request(origin + path, { method, headers, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(60_000) }));
} catch (error) {
  fail(`DOOR_OPS FAIL ${command} ${envName}: could not reach ${origin} (${String(error).slice(0, 160)})`, 'Network OS could not be reached, so nothing was checked or changed.');
}
const data = await res.json().catch(() => null);
const where = envName === 'production' ? 'the live sheet' : envName === 'local' ? 'a practice sheet (local run, not the live one)' : 'the branch preview';
// The fake-entry run's results: every check on its own line, each failure as NOT CLEAN, never left out.
const checkLines = (checks) => checks.map((c) => c.pass ? `Passed: ${c.check} (${c.detail}).` : `NOT CLEAN: ${c.check} — ${c.detail}.`);
if (command === 'fake-entry-check' && data && Array.isArray(data.checks) && data.checks.length && data.ok !== true) {
  fail(`DOOR_OPS FAIL fake-entry-check ${envName}: ${data.checks.filter((c) => !c.pass).map((c) => `FAIL ${c.check}`).join('; ')}`,
    [`NOT CLEAN on ${where}: ${data.checks.filter((c) => !c.pass).length} of ${data.checks.length} checks did not hold. Give & Take stays closed.`, ...checkLines(data.checks)]);
}
if (!data || !res.ok || data.ok !== true) {
  const failedChecks = Array.isArray(data?.checks) ? data.checks.filter((c) => !c.pass).map((c) => c.check) : [];
  fail(`DOOR_OPS FAIL ${command} ${envName}: HTTP ${res.status} ${JSON.stringify(data).slice(0, 600)}`,
    failedChecks.length ? `these did not hold: ${failedChecks.join('; ')}.` : `Network OS refused (HTTP ${res.status}), so this did not run.`);
}

const plain = (r) => `${r.tab === 'contacts' ? 'network list' : r.tab.replace('_', ' ')}: ${r.name || 'no name'}, ${r.email || 'no email'}, made ${r.created_at.slice(0, 10)}${r.why ? ` — ${r.why}` : ''}`;
const members = (n) => `${n.toLocaleString('en-US')} ${n === 1 ? 'member' : 'members'}`;
const list = (rows) => rows.map((r) => `${r.tab}:${r.id} (${r.created_at.slice(0, 10)}, ${r.name || '-'}, ${r.email || '-'})${r.why ? ` kept: ${r.why}` : ''}`).join('; ') || 'none';
if (command === 'member-count') {
  const count = data.count;
  if (!Number.isInteger(count) || count < 1) {
    fail(`DOOR_OPS FAIL member-count ${envName}: the door answered ok without a whole number of members (${JSON.stringify(count)})`, 'Network OS gave no usable count.');
  }
  // --site <https origin>: prove the number reaches the public site's Join button source too
  // (joinwestpeek.com/api/member-count, the endpoint the homepage button reads). It is cached for
  // 60s there, so a join in the last minute may differ by a few; anything further off fails.
  const site = arg('site');
  if (site) {
    let siteUrl; try { siteUrl = new URL('/api/member-count', site); } catch { stop('BAD_SITE', '--site is not a URL'); }
    if (siteUrl.protocol !== 'https:') stop('BAD_SITE', '--site must be https');
    let shown = null;
    try {
      const r = await publicFetch(siteUrl, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(30_000) });
      const j = await r.json().catch(() => null);
      shown = r.ok && j && j.ok === true && Number.isInteger(j.count) ? j.count : null;
      if (shown === null) fail(`DOOR_OPS FAIL member-count ${envName}: ${siteUrl.origin} shows no number (HTTP ${r.status}), so its Join button reads "Join West Peek"`, `Network OS counts ${count}, but ${siteUrl.host} shows no number, so its Join button reads "Join West Peek".`);
    } catch (error) {
      fail(`DOOR_OPS FAIL member-count ${envName}: could not reach ${siteUrl.origin} (${String(error).slice(0, 160)})`, `Network OS counts ${count}, but ${siteUrl.host} could not be reached to check the Join button.`);
    }
    if (Math.abs(shown - count) > 25) {
      fail(`DOOR_OPS FAIL member-count ${envName}: ${siteUrl.origin} shows ${shown}, Network OS counts ${count}`, `Network OS counts ${count}, but ${siteUrl.host}'s Join button shows ${shown}.`);
    }
    console.log(`DOOR_OPS OK member-count ${envName}: ${count} members in the network list; ${siteUrl.origin} Join button source shows ${shown}`);
    report([`${members(count)} today on ${where}: one per email address, without archived or merged contacts or test entries.`, `${siteUrl.host}'s Join button shows ${shown.toLocaleString('en-US')} (it is at most a minute behind).`]);
  } else {
    console.log(`DOOR_OPS OK member-count ${envName}: ${count} members in the network list`);
    report([`${members(count)} today on ${where}: one per email address, without archived or merged contacts or test entries.`]);
  }
} else if (command === 'clear-test-entries') {
  const keptLines = data.kept.map((r) => `Kept: ${plain(r)}`);
  if (data.dry_run) {
    console.log(`DOOR_OPS OK clear-test-entries ${envName} DRY RUN: would clear ${data.clear.length} — ${list(data.clear)} | kept ${data.kept.length} — ${list(data.kept)}`);
    report([`Dry run, nothing deleted yet. ${data.clear.length} test ${data.clear.length === 1 ? 'entry' : 'entries'} found.`, ...data.clear.map((r) => `Would delete: ${plain(r)}`), ...keptLines]);
  } else {
    console.log(`DOOR_OPS OK clear-test-entries ${envName}: deleted ${JSON.stringify(data.deleted)}, verified gone on a fresh read — ${list(data.clear)} | kept ${data.kept.length} — ${list(data.kept)}`);
    report([`Deleted ${data.clear.length} test ${data.clear.length === 1 ? 'entry' : 'entries'}, and a fresh read of ${where} shows ${data.clear.length === 1 ? 'it is' : 'they are all'} gone.`, ...data.clear.map((r) => `Gone: ${plain(r)}`), ...keptLines]);
  }
} else if (command === 'fake-entry-check') {
  console.log(`DOOR_OPS OK fake-entry-check ${envName}: ${data.checks.map((c) => `PASS ${c.check}`).join('; ')}`);
  report([`Clean: all ${data.checks.length} checks passed on ${where}, for TEST entries made since ${data.since.slice(0, 10)}.`, ...checkLines(data.checks)]);
} else {
  console.log(`DOOR_OPS OK retention-proof ${envName}: ${data.checks.map((c) => `${c.pass ? 'PASS' : 'FAIL'} ${c.check}`).join('; ')}`);
  report([`Clean: every check passed on ${where}, using records marked TEST.`, ...data.checks.map((c) => `Passed: ${c.check}.`)]);
}
