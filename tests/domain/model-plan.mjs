// Proves every Claude call in this repo uses the model plan's ids (boss-os chains.json),
// ignores a stale ANTHROPIC_MODEL override, sends no temperature, and fails closed when
// Anthropic refuses the model. Runs on Node 20 by stripping types with the repo's own TypeScript.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import ts from 'typescript';

const PLAN = { reading: 'claude-haiku-5-5', peopleDrafts: 'claude-opus-5-5' };
const dir = mkdtempSync(path.join(tmpdir(), 'wpnos-model-plan-'));
for (const name of ['modelPlan', 'anthropic']) {
  const src = readFileSync(`functions/_shared/${name}.ts`, 'utf8').replace("from './modelPlan'", "from './modelPlan.mjs'");
  writeFileSync(path.join(dir, `${name}.mjs`), ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText);
}
const { MODEL_PLAN } = await import(path.join(dir, 'modelPlan.mjs'));
const ai = await import(path.join(dir, 'anthropic.mjs'));
assert.deepEqual({ ...MODEL_PLAN }, PLAN, 'modelPlan.ts drifted from the model plan');

const sent = [];
let reply = () => new Response(JSON.stringify({ content: [{ type: 'text', text: JSON.stringify({ subject: 'S', body: 'B', ask_first_subject: 'AS', ask_first_body: 'AB', ranked: [{ candidate_id: 'c1' }], name: 'Test Person' }) }] }), { status: 200 });
// The Boss OS cap ledger answers "allowed" and takes spend here; claude-cap-ledger.mjs proves its refusals.
globalThis.fetch = async (url, init = {}) => {
  if (String(url).startsWith('https://boss.sequoiataylor.com/')) return new Response(JSON.stringify({ ok: true, data: { allow: true } }), { status: String(url).endsWith('/spend') ? 201 : 200 });
  sent.push({ url: String(url), body: JSON.parse(init.body) }); return reply();
};
// A stale override, as the production secret may still hold: it must be ignored.
const env = { ANTHROPIC_API_KEY: 'test-key', AI_PROVIDER: 'anthropic', BOSS_LEDGER_TOKEN: 'test-ledger-token', ANTHROPIC_MODEL: 'claude-3-5-haiku-latest', ANTHROPIC_VISION_MODEL: 'claude-3-5-sonnet-latest' };

const calls = {
  createRelationshipSuggestion: [PLAN.reading, () => ai.createRelationshipSuggestion(env, { rawText: 'Met at TEST event', sourceEntityType: 'contact', sourceEntityId: 'c1', requestedBy: 'test' })],
  extractIntakeFromText: [PLAN.reading, () => ai.extractIntakeFromText(env, { rawText: 'TEST card', sourceType: 'text', requestedBy: 'test' })],
  extractIntakeFromImage: [PLAN.reading, () => ai.extractIntakeFromImage(env, { base64: 'AAAA', mediaType: 'image/png', sourceType: 'image', contextNote: '', requestedBy: 'test' })],
  rankIntroductionCandidates: [PLAN.reading, () => ai.rankIntroductionCandidates(env, { id: 's' }, [{ id: 'c1' }])],
  draftIntroduction: [PLAN.peopleDrafts, () => ai.draftIntroduction(env, { personA: 'A', personB: 'B', need: 'n', rationale: 'r', etiquette: 'ask_first', tone: 'warm' })],
  createThankYouDraft: [PLAN.peopleDrafts, () => ai.createThankYouDraft(env, { recipientName: 'R', company: '', reason: 'r', fromName: '', tone: '' })]
};
for (const [name, [model, run]] of Object.entries(calls)) {
  sent.length = 0;
  await run();
  assert.equal(sent.length, 1, `${name} made no Anthropic call`);
  assert.equal(sent[0].body.model, model, `${name} used ${sent[0].body.model}, plan says ${model}`);
  assert.ok(!('temperature' in sent[0].body), `${name} sent temperature, which 5.5 models refuse`);
}

// Outage: Anthropic refusing the model must throw (route answers 503, nothing saved), never return a draft.
reply = () => new Response(JSON.stringify({ type: 'error', error: { type: 'not_found_error', message: 'model: x' } }), { status: 404 });
for (const [name, [, run]] of Object.entries(calls)) await assert.rejects(run(), /Anthropic request failed: 404/, `${name} did not fail closed`);
reply = () => { throw new TypeError('network down'); };
await assert.rejects(calls.draftIntroduction[1](), /network down/);
await assert.rejects(ai.createThankYouDraft({ AI_PROVIDER: 'anthropic' }, { recipientName: 'R', company: '', reason: 'r', fromName: '', tone: '' }), /ANTHROPIC_API_KEY is not configured/);

// No other file may name a Claude model or read a model env override.
const offenders = [];
const walk = (d) => { for (const f of readdirSync(d)) { const p = path.join(d, f); if (statSync(p).isDirectory()) walk(p); else if (/\.(ts|tsx|mjs|js)$/.test(f) && !p.endsWith(path.join('_shared', 'modelPlan.ts')) && /claude-(?!api\b)[a-z0-9]|ANTHROPIC_(VISION_)?MODEL/.test(readFileSync(p, 'utf8'))) offenders.push(p); } };
for (const root of ['functions', 'src', 'workers']) walk(root);
assert.deepEqual(offenders, [], `model ids outside modelPlan.ts: ${offenders.join(', ')}`);
console.log(`model-plan: ${Object.keys(calls).length} Claude calls on plan ids, no temperature, fail closed on 404/network/no key`);
