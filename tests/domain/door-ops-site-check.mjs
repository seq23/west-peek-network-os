#!/usr/bin/env node
// door-ops member-count --site: OK only when the public site's Join button source shows Network OS's
// real number (within the 60 s edge cache's drift); a 503 site or a far-off number fails.
// --report: the plain-words results file for Scooter gets every outcome, a failure as NOT CLEAN.
// fake-entry-check: every check of the fake-entry run is written, pass and fail; no run is never clean.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../..', import.meta.url));
const stub = fileURLToPath(new URL('../fixtures/stub-public-site.mjs', import.meta.url));
let failed = 0;
function run(label, env, args, wantExit, wantText, command = 'member-count') {
  const r = spawnSync(process.execPath, ['--import', stub, 'scripts/community/door-ops.mjs', command, '--env', 'local', ...args], { cwd: root, env: { ...process.env, ...env }, encoding: 'utf8' });
  const out = `${r.stdout}${r.stderr}`;
  const ok = r.status === wantExit && out.includes(wantText);
  if (!ok) failed += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label} (exit ${r.status}) ${out.trim().split('\n').pop()}`);
}
run('no --site prints the count', {}, [], 0, 'DOOR_OPS OK member-count local: 1 members');
run('site shows the same number', { STUB_SITE_COUNT: '1' }, ['--site', 'https://stub.example'], 0, 'Join button source shows 1');
run('site shows a far-off number', { STUB_SITE_COUNT: '500' }, ['--site', 'https://stub.example'], 1, 'shows 500, Network OS counts 1');
run('site has no number (503)', { STUB_SITE_STATUS: '503' }, ['--site', 'https://stub.example'], 1, 'Join West Peek');
run('plain http site refused', {}, ['--site', 'http://stub.example'], 2, 'NAMED_STOP=BAD_SITE');

const dir = mkdtempSync(join(tmpdir(), 'door-ops-report-'));
function reported(label, file, wants, refuse = []) {
  const text = existsSync(file) ? readFileSync(file, 'utf8') : '';
  const ok = wants.every((w) => text.includes(w)) && refuse.every((w) => !text.includes(w));
  if (!ok) failed += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${ok ? '' : ` — report was: ${JSON.stringify(text.slice(0, 400))}`}`);
}
const okFile = join(dir, 'nested', 'out', 'ok.md');
run('report: count', { STUB_SITE_COUNT: '1' }, ['--site', 'https://stub.example', '--report', okFile], 0, 'DOOR_OPS OK member-count');
run('report: retention proof', {}, ['--report', okFile], 0, 'DOOR_OPS OK retention-proof', 'retention-proof');
const targets = JSON.stringify([{ email: 'sample.test@example.com', from: '2026-11-28', to: '2026-11-30' }, { name: 'Sample Member', from: '2026-01-01', to: '2026-01-02' }]);
run('report: clear dry run', {}, ['--targets', targets, '--include-flagged', '--report', okFile], 0, 'DRY RUN', 'clear-test-entries');
reported('report says the count, the button and the clean deletion run, and names a local run as not live', okFile,
  ['1 member today', "stub.example's Join button shows 1", 'Clean: every check passed on a practice sheet (local run, not the live one)', 'Passed: an answer on a form closed 24 months and a day ago is deleted.', 'Dry run, nothing deleted yet. 1 test entry found.', 'Would delete: network list: Sample Person', 'Kept: network list: Sample Member'],
  ['NOT CLEAN', 'the live sheet']);
run('report: fake-entry run', {}, ['--report', okFile], 0, 'DOOR_OPS OK fake-entry-check', 'fake-entry-check');
reported('the fake-entry run writes every check it passed, named for a practice sheet', okFile,
  ['## The end-to-end run with TEST entries', 'Clean: all 10 checks passed on a practice sheet (local run, not the live one)', 'Passed: review queue: every TEST answer, ask and offer is waiting in the Intake Queue', 'Passed: 6-digit code:', 'Passed: consent box:', "Passed: export: the asks-and-gives export and each form's answers export carry every TEST entry", 'Passed: board: the production board shows no TEST ask', 'Passed: saving: the TEST form answers are saved in Forms'],
  ['NOT CLEAN', 'the live sheet', '@westpeek.ventures']);
const runFile = join(dir, 'run-bad.md');
run('report: fake-entry run without the email code', {}, ['--local-skip', 'code', '--report', runFile], 1, 'FAIL 6-digit code', 'fake-entry-check');
reported('a fake-entry run that is not clean says so first, with every check, the failure as NOT CLEAN', runFile,
  ['NOT CLEAN on a practice sheet (local run, not the live one): 1 of 10 checks did not hold. Give & Take stays closed.', 'NOT CLEAN: 6-digit code: every TEST ask, offer and newsletter-ticked answer was confirmed by the email code', 'Passed: consent box:'],
  ['Clean: all']);
const noRun = join(dir, 'no-run.md');
run('report: no fake-entry run at all', {}, ['--local-empty', '--report', noRun], 1, 'DOOR_OPS FAIL fake-entry-check', 'fake-entry-check');
reported('no run at all is NOT CLEAN, never clean', noRun, ['NOT CLEAN on a practice sheet', '9 of 10 checks did not hold'], ['Clean:']);
run('a --since that is not a date is refused', {}, ['--since', 'yesterday'], 2, 'NAMED_STOP=BAD_SINCE', 'fake-entry-check');
const badFile = join(dir, 'bad.md');
run('report: far-off site', { STUB_SITE_COUNT: '500' }, ['--site', 'https://stub.example', '--report', badFile], 1, 'shows 500');
reported('a failure is written as NOT CLEAN, never left out', badFile, ["NOT CLEAN: Network OS counts 1, but stub.example's Join button shows 500."], ['Clean:']);

if (failed) { console.error(`DOOR_OPS SITE CHECK FAILED ${failed}`); process.exit(1); }
console.log('DOOR_OPS SITE CHECK OK 19 checks');
