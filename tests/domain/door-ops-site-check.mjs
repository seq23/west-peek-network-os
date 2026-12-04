#!/usr/bin/env node
// door-ops member-count --site: OK only when the public site's Join button source shows Network OS's
// real number (within the 60 s edge cache's drift); a 503 site or a far-off number fails.
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../..', import.meta.url));
const stub = fileURLToPath(new URL('../fixtures/stub-public-site.mjs', import.meta.url));
let failed = 0;
function run(label, env, args, wantExit, wantText) {
  const r = spawnSync(process.execPath, ['--import', stub, 'scripts/community/door-ops.mjs', 'member-count', '--env', 'local', ...args], { cwd: root, env: { ...process.env, ...env }, encoding: 'utf8' });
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
if (failed) { console.error(`DOOR_OPS SITE CHECK FAILED ${failed}`); process.exit(1); }
console.log('DOOR_OPS SITE CHECK OK 5 checks');
