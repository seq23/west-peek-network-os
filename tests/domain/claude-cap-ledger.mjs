// Proves every Claude call asks the Boss OS Claude API cap ledger first and fails closed
// (no token, refused token, outage, unreadable answer, cap reached -> no Anthropic call),
// then writes its real token counts as spend under a random id, retrying once and never
// dropping the answer when the ledger write fails.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import ts from 'typescript';

const dir = mkdtempSync(path.join(tmpdir(), 'wpnos-cap-ledger-'));
for (const name of ['modelPlan', 'anthropic']) {
  const src = readFileSync(`functions/_shared/${name}.ts`, 'utf8').replace("from './modelPlan'", "from './modelPlan.mjs'");
  writeFileSync(path.join(dir, `${name}.mjs`), ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText);
}
const ai = await import(path.join(dir, 'anthropic.mjs'));
const LEDGER = 'https://boss.sequoiataylor.com/api/boss/model-ledger/claude-api';
const env = { ANTHROPIC_API_KEY: 'test-key', AI_PROVIDER: 'anthropic', BOSS_LEDGER_TOKEN: 'test-ledger-token' };
const answer = (usage) => new Response(JSON.stringify({ content: [{ type: 'text', text: '{"email_subject":"S","email_body":"B"}' }], ...(usage ? { usage } : {}) }), { status: 200 });
let gate, spend, claude, log;
const calls = [];
globalThis.fetch = async (url, init = {}) => {
  const u = String(url);
  calls.push({ u, method: init.method || 'GET', auth: init.headers?.authorization, body: init.body ? JSON.parse(init.body) : null });
  if (u === LEDGER) return gate();
  if (u === `${LEDGER}/spend`) return spend();
  return claude();
};
const errs = [];
console.error = (m) => errs.push(String(m));
const run = () => ai.createThankYouDraft(env, { recipientName: 'TEST', company: '', reason: 'TEST', fromName: '', tone: '' });
const reset = () => { calls.length = 0; errs.length = 0; gate = () => new Response(JSON.stringify({ ok: true, data: { allow: true, line: 'ok' } })); spend = () => new Response('{"ok":true}', { status: 201 }); claude = () => answer({ input_tokens: 1200, output_tokens: 340 }); };
const anthropicCalls = () => calls.filter((c) => c.u.startsWith('https://api.anthropic.com/')).length;

// 1. Allowed: gate (with the token), then Claude, then spend with the real counts and a random id.
reset();
await run();
assert.deepEqual(calls.map((c) => c.u), [LEDGER, 'https://api.anthropic.com/v1/messages', `${LEDGER}/spend`]);
assert.equal(calls[0].auth, 'Bearer test-ledger-token');
const row = calls[2].body.rows[0];
assert.equal(row.model, 'claude-opus-5-5'); assert.equal(row.inTokens, 1200); assert.equal(row.outTokens, 340);
assert.match(row.id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/, 'spend id is not a random UUID');
assert.ok(!('cents' in row), 'the client must not price its own spend');
reset(); await run();
assert.notEqual(calls[2].body.rows[0].id, row.id, 'two calls shared a spend id');

// 2. Fail closed: each of these ends refused with no Anthropic call.
const refusals = {
  'no token': () => { env.BOSS_LEDGER_TOKEN = ''; },
  'refused token (401)': () => { gate = () => new Response('{"ok":false}', { status: 401 }); },
  'ledger down (503)': () => { gate = () => new Response('down', { status: 503 }); },
  'network failure': () => { gate = () => { throw new TypeError('network down'); }; },
  'unreadable answer': () => { gate = () => new Response('<html>', { status: 200 }); },
  'no allow field': () => { gate = () => new Response(JSON.stringify({ ok: true, data: {} })); },
  'cap reached': () => { gate = () => new Response(JSON.stringify({ ok: true, data: { allow: false, line: 'Claude API $200 cap reached' } })); },
};
for (const [name, arrange] of Object.entries(refusals)) {
  reset(); arrange();
  await assert.rejects(run(), (e) => e.code === 'CLAUDE_CAP_REFUSED', `${name} did not refuse`);
  assert.equal(anthropicCalls(), 0, `${name}: Anthropic was called anyway`);
  env.BOSS_LEDGER_TOKEN = 'test-ledger-token';
}

// 3. Spend write fails: one retry, a named stop in the log, and the paid-for answer is still returned.
reset(); spend = () => new Response('down', { status: 503 });
const kept = await run();
assert.equal(kept.email_subject, 'S', 'the paid-for answer was dropped');
assert.equal(calls.filter((c) => c.u.endsWith('/spend')).length, 2, 'spend was not retried exactly once');
assert.ok(errs.some((m) => m.includes('NAMED STOP LEDGER_SPEND_UNRECORDED')), 'no named stop when spend was lost');
reset(); spend = () => new Response('bad', { status: 400 });
await run();
assert.equal(calls.filter((c) => c.u.endsWith('/spend')).length, 1, 'a 400 (row refused) must not be retried');

// 4. No usage in Claude's answer: worst case, never zero.
reset(); claude = () => answer(null);
await run();
const worst = calls.find((c) => c.u.endsWith('/spend')).body.rows[0];
assert.ok(worst.inTokens > 0 && worst.outTokens > 0, 'missing usage was recorded as zero');
console.log(`claude-cap-ledger: gate before every call, ${Object.keys(refusals).length} refusals fail closed, spend with real counts under random ids, one retry then a named stop`);
