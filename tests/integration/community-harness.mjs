/**
 * The harness for Forms and Give and Take: the SHIPPING Pages Functions, run under Node against an
 * in-memory Google (Sheets values + batchUpdate, OAuth token, Drive permissions).
 *
 *  - loadFunctions(): every functions/**.ts transpiled with the repo's own typescript into a temp
 *    folder (relative imports re-pointed at .mjs), so Node 20 in CI runs the real modules.
 *  - fakeGoogle(): the Sheets API surface sheets.ts uses, with real row numbers, header rows,
 *    appends, in-place writes and row deletes, plus switches to make it fail.
 *  - makeApp(): routes a Request the way Cloudflare Pages does (middleware first, then the file
 *    route), for tests/domain/community-forms-give-take.mjs and scripts/community/local-preview.mjs.
 *
 * Nothing here is a copy of the app's logic; it only stands in for Google and the Pages router.
 */
import { mkdtempSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { generateKeyPairSync } from 'node:crypto';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    return statSync(full).isDirectory() ? walk(full) : full.endsWith('.ts') ? [full] : [];
  });
}

export async function loadFunctions() {
  const ts = (await import('typescript')).default;
  const out = mkdtempSync(join(tmpdir(), 'wpno-functions-'));
  for (const file of walk(join(ROOT, 'functions'))) {
    const source = readFileSync(file, 'utf8');
    const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 }, fileName: file });
    const fixed = outputText.replace(/(from\s+|import\s*\(\s*)(['"])(\.{1,2}\/[^'"]+)\2/g, (_, lead, q, spec) => `${lead}${q}${spec}.mjs${q}`);
    const target = join(out, relative(ROOT, file)).replace(/\.ts$/, '.mjs');
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, fixed);
  }
  const load = (path) => import(pathToFileURL(join(out, path)).href);
  return {
    middleware: await load('functions/_middleware.mjs'),
    auth: await load('functions/_shared/auth.mjs'),
    community: await load('functions/_shared/community.mjs'),
    tokens: await load('functions/_shared/tokens.mjs'),
    store: await load('functions/_shared/communityStore.mjs'),
    routes: {
      'POST /api/introductions/candidates': (await load('functions/api/introductions/candidates.mjs')).onRequestPost,
      'POST /api/introductions/recommend': (await load('functions/api/introductions/recommend.mjs')).onRequestPost,
      'POST /api/introductions/draft': (await load('functions/api/introductions/draft.mjs')).onRequestPost,
      'POST /api/introductions/submit': (await load('functions/api/introductions/submit.mjs')).onRequestPost,
      'POST /api/introductions/send': (await load('functions/api/introductions/send.mjs')).onRequestPost,
      'GET /api/intake/forms/:slug': (await load('functions/api/intake/forms/[slug].mjs')).onRequestGet,
      'POST /api/intake/form-response': (await load('functions/api/intake/form-response.mjs')).onRequestPost,
      'POST /api/intake/give-take': (await load('functions/api/intake/give-take/index.mjs')).onRequestPost,
      'GET /api/intake/give-take/board': (await load('functions/api/intake/give-take/board.mjs')).onRequestGet,
      'GET /api/intake/member-count': (await load('functions/api/intake/member-count.mjs')).onRequestGet,
      'POST /api/intake/site-form': (await load('functions/api/intake/site-form.mjs')).onRequestPost,
      'POST /api/intake/test-entries': (await load('functions/api/intake/test-entries.mjs')).onRequestPost,
      'POST /api/intake/retention-proof': (await load('functions/api/intake/retention-proof.mjs')).onRequestPost,
      'GET /api/intake/fake-entry-check': (await load('functions/api/intake/fake-entry-check.mjs')).onRequestGet,
      'GET /api/forms': (await load('functions/api/forms/index.mjs')).onRequestGet,
      'POST /api/forms': (await load('functions/api/forms/index.mjs')).onRequestPost,
      'POST /api/forms/status': (await load('functions/api/forms/status.mjs')).onRequestPost,
      'GET /api/forms/responses': (await load('functions/api/forms/responses.mjs')).onRequestGet,
      'POST /api/forms/responses': (await load('functions/api/forms/responses.mjs')).onRequestPost,
      'GET /api/forms/export': (await load('functions/api/forms/export.mjs')).onRequestGet,
      'GET /api/give-take': (await load('functions/api/give-take/index.mjs')).onRequestGet,
      'POST /api/give-take/review': (await load('functions/api/give-take/review.mjs')).onRequestPost,
      'GET /api/give-take/export': (await load('functions/api/give-take/export.mjs')).onRequestGet,
      'GET /api/community/admin': (await load('functions/api/community/admin.mjs')).onRequestGet,
      'POST /api/community/admin': (await load('functions/api/community/admin.mjs')).onRequestPost,
      'POST /api/contacts/create': (await load('functions/api/contacts/create.mjs')).onRequestPost,
      'POST /api/contacts/status': (await load('functions/api/contacts/status.mjs')).onRequestPost,
      'POST /api/intake/review': (await load('functions/api/intake/review.mjs')).onRequestPost,
      'GET /api/session': (await load('functions/api/session.mjs')).onRequest,
      'GET /api/intake/goals-2027': (await load('functions/api/intake/goals-2027.mjs')).onRequestGet,
      'POST /api/intake/goals-2027': (await load('functions/api/intake/goals-2027.mjs')).onRequestPost,
      'GET /api/goals-2027': (await load('functions/api/goals-2027.mjs')).onRequestGet,
      'POST /api/goals-2027': (await load('functions/api/goals-2027.mjs')).onRequestPost
    }
  };
}

/** A throwaway RSA key, made per run, so the real JWT signer in googlePrivateKey.ts runs. */
export function throwawayKey() {
  return generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
}

const colIndex = (letters) => letters.split('').reduce((n, c) => n * 26 + (c.charCodeAt(0) - 64), 0);

/**
 * The Google surface sheets.ts calls. `tabs` is { name: string[][] } (row 0 = headers).
 * `fail` makes every Sheets call answer that status; `sharing` is the Drive permissions list.
 * `hooks` run once around a matching Sheets call ({ on(method, path, body), before?, after? }), so a
 * test can move rows or drop an answer in the middle of an action. `coerce` stores true/false the way
 * USER_ENTERED does (read back as TRUE/FALSE). `marks` is the spreadsheet's developer metadata: a
 * batchUpdate applies whole or not at all, and a metadataId that is already there refuses it.
 */
export function fakeGoogle(initialTabs = {}, { passThrough = null } = {}) {
  const state = { tabs: {}, ids: {}, nextId: 100, marks: [], hooks: [], coerce: false, fail: 0, failReads: [], failWrites: [], calls: [], sharing: [{ type: 'user', role: 'owner', emailAddress: 'sequoia@westpeek.ventures' }, { type: 'user', role: 'writer', emailAddress: 'network-os@service.iam.gserviceaccount.com' }] };
  for (const [name, rows] of Object.entries(initialTabs)) { state.tabs[name] = rows.map((r) => [...r]); state.ids[name] = state.nextId++; }
  const reply = (status, body) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  function parseRange(raw) {
    const range = decodeURIComponent(raw);
    const [name, cells = ''] = range.split('!');
    const tab = name.replace(/^'(.*)'$/, '$1');
    const m = cells.match(/^([A-Z]*)(\d*):([A-Z]*)(\d*)$/);
    return { tab, startRow: m && m[2] ? Number(m[2]) : 1, endRow: m && m[4] ? Number(m[4]) : Infinity, startCol: m && m[1] ? colIndex(m[1]) : 1, endCol: m && m[3] ? colIndex(m[3]) : Infinity };
  }
  const entered = (cell) => (state.coerce && /^(true|false)$/i.test(String(cell)) ? String(cell).toUpperCase() : String(cell));
  async function fetchImpl(input, init = {}) {
    const url = new URL(typeof input === 'string' ? input : input.url);
    if (url.host !== 'sheets.googleapis.com' || !state.hooks.length) return handle(input, init);
    const method = (init.method || 'GET').toUpperCase();
    const path = decodeURIComponent(url.pathname.replace(/^\/v4\/spreadsheets\/[^/:]+/, ''));
    const at = state.hooks.findIndex((hook) => hook.on(method, path, init.body ? JSON.parse(init.body) : null));
    if (at < 0) return handle(input, init);
    const [hook] = state.hooks.splice(at, 1);
    await hook.before?.(state);
    const response = await handle(input, init);
    return (await hook.after?.(state, response)) || response;
  }
  async function handle(input, init = {}) {
    const url = new URL(typeof input === 'string' ? input : input.url);
    const method = (init.method || 'GET').toUpperCase();
    state.calls.push(`${method} ${url.pathname}`);
    if (url.host === 'oauth2.googleapis.com') return reply(200, { access_token: 'fake-token', expires_in: 3600 });
    if (url.host === 'www.googleapis.com' && url.pathname.includes('/permissions')) return state.fail ? reply(state.fail, { error: 'down' }) : reply(200, { permissions: state.sharing });
    if (url.host !== 'sheets.googleapis.com') {
      if (passThrough) return passThrough(input, init);
      throw new Error(`fake google: unexpected host ${url.host}`);
    }
    if (state.fail) return reply(state.fail, { error: { message: `fake failure ${state.fail}` } });
    // One status per call, taken in order: the next reads (GET) or the next writes answer it.
    const next = method === 'GET' ? state.failReads.shift() : state.failWrites.shift();
    if (next) return reply(next, { error: { message: `fake failure ${next}` } });
    const path = url.pathname.replace(/^\/v4\/spreadsheets\/[^/:]+/, '');
    const body = init.body ? JSON.parse(init.body) : null;
    if (path === '' && method === 'GET') {
      return reply(200, { developerMetadata: state.marks.map((mark) => ({ ...mark })), sheets: Object.keys(state.tabs).map((title) => ({ properties: { title, sheetId: state.ids[title], gridProperties: { rowCount: Math.max(1000, state.tabs[title].length) } } })) });
    }
    if (path === ':batchUpdate') {
      // All or nothing, as at Google: every request is checked against what the earlier ones leave.
      const taken = new Set(state.marks.map((mark) => mark.metadataId));
      for (const r of body.requests) {
        const id = r.createDeveloperMetadata?.developerMetadata.metadataId;
        if (id === undefined) continue;
        if (taken.has(id)) return reply(400, { error: { message: `Invalid requests[0].createDeveloperMetadata: metadataId ${id} already exists.` } });
        taken.add(id);
      }
      for (const r of body.requests) {
        if (r.createDeveloperMetadata) state.marks.push({ ...r.createDeveloperMetadata.developerMetadata });
        if (r.deleteDeveloperMetadata) state.marks = state.marks.filter((mark) => mark.metadataId !== r.deleteDeveloperMetadata.dataFilter.developerMetadataLookup.metadataId);
        if (r.addSheet) { const t = r.addSheet.properties.title; if (state.tabs[t]) return reply(400, { error: { message: `A sheet with the name "${t}" already exists.` } }); state.tabs[t] = []; state.ids[t] = state.nextId++; }
        else if (r.deleteDimension) {
          const { sheetId, startIndex, endIndex } = r.deleteDimension.range;
          const tab = Object.keys(state.ids).find((k) => state.ids[k] === sheetId);
          state.tabs[tab].splice(startIndex, endIndex - startIndex);
        }
      }
      return reply(200, { replies: [] });
    }
    if (path === '/values:batchGet' && method === 'GET') {
      // Columns mode: one column per range (`tab!C2:C`), as readTabColumns asks. Otherwise whole rows
      // (`tab!A:ZZ`, `'tab'!1:1`, `'tab'`). A tab that is not there is a 400, as at Google.
      const ranges = url.searchParams.getAll('ranges');
      const gone = ranges.find((raw) => !state.tabs[parseRange(raw).tab]);
      if (gone) return reply(400, { error: { message: `Unable to parse range: ${gone}` } });
      const valueRanges = ranges.map((raw) => {
        const { tab, startRow, endRow, startCol, endCol } = parseRange(raw);
        const rows = state.tabs[tab];
        if (url.searchParams.get('majorDimension') === 'COLUMNS') {
          const column = rows.slice(startRow - 1).map((r) => (r[startCol - 1] ?? ''));
          while (column.length && column[column.length - 1] === '') column.pop();
          return { range: raw, values: [column] };
        }
        const firstOnly = /!1:1$/.test(decodeURIComponent(raw));
        const picked = rows.slice(startRow - 1, firstOnly ? 1 : endRow === Infinity ? undefined : endRow);
        // A one-column range answers with that column only, empty trailing rows left off, as at Google.
        if (startCol === endCol) {
          const cells = picked.map((r) => ((r[startCol - 1] ?? '') === '' ? [] : [r[startCol - 1]]));
          while (cells.length && !cells[cells.length - 1].length) cells.pop();
          return { range: raw, values: cells };
        }
        return { range: raw, values: picked.map((r) => [...r]) };
      });
      return reply(200, { valueRanges });
    }
    if (path === '/values:batchUpdate' && method === 'POST') {
      // All ranges in one request, applied together.
      for (const { range, values } of body.data) {
        const { tab, startRow, startCol } = parseRange(range);
        const rows = state.tabs[tab];
        if (!rows) return reply(400, { error: { message: `Unable to parse range: ${tab}` } });
        values.forEach((r, i) => {
          const at = startRow - 1 + i;
          while (rows.length <= at) rows.push([]);
          r.forEach((cell, j) => { while (rows[at].length < startCol - 1 + j) rows[at].push(''); rows[at][startCol - 1 + j] = entered(cell); });
        });
      }
      return reply(200, { totalUpdatedCells: body.data.length });
    }
    const valuesMatch = path.match(/^\/values\/([^:]+)(?::(append|clear))?$/);
    if (valuesMatch) {
      const { tab, startRow, endRow, startCol } = parseRange(valuesMatch[1]);
      const rows = state.tabs[tab];
      if (!rows) return reply(400, { error: { message: `Unable to parse range: ${tab}` } });
      if (valuesMatch[2] === 'append') {
        const first = rows.length + 1;
        rows.push(...body.values.map((r) => r.map(entered)));
        const written = url.searchParams.get('includeValuesInResponse') === 'true' ? { updatedData: { values: rows.slice(first - 1).map((r) => [...r]) } } : {};
        return reply(200, { updates: { updatedRange: `${tab}!A${first}:ZZ${rows.length}`, ...written } });
      }
      if (method === 'PUT') {
        body.values.forEach((r, i) => {
          const at = startRow - 1 + i;
          while (rows.length <= at) rows.push([]);
          r.forEach((cell, j) => { while (rows[at].length < startCol - 1 + j) rows[at].push(''); rows[at][startCol - 1 + j] = entered(cell); });
        });
        return reply(200, url.searchParams.get('includeValuesInResponse') === 'true' ? { updatedData: { values: [[...rows[startRow - 1]]] } } : {});
      }
      const slice = rows.slice(startRow - 1, endRow === Infinity ? undefined : endRow);
      return reply(200, { values: slice.map((r) => [...r]) });
    }
    throw new Error(`fake google: unhandled ${method} ${url.pathname}`);
  }
  return { fetch: fetchImpl, state };
}

/** Route a Request like Pages: middleware, then the handler, with [slug] params. */
export function makeApp(fns, env) {
  return async function app(request) {
    const url = new URL(request.url);
    const next = async () => {
      const method = request.method.toUpperCase();
      const direct = fns.routes[`${method} ${url.pathname}`];
      if (direct) return direct({ request, env, params: {} });
      const slug = url.pathname.match(/^\/api\/intake\/forms\/([^/]+)$/);
      if (slug && method === 'GET') return fns.routes['GET /api/intake/forms/:slug']({ request, env, params: { slug: decodeURIComponent(slug[1]) } });
      return new Response('Not found', { status: 404 });
    };
    return fns.middleware.onRequest({ request, env, next });
  };
}

/** A real signed session cookie for one allow-listed operator. */
export async function sessionCookie(fns, secret, email) {
  return `wpn_session=${encodeURIComponent(await fns.auth.createSignedValue(secret, { email }))}`;
}

/**
 * The fake-entry run from the RUNBOOK, played through the SHIPPING doors and screen APIs (what the
 * joinwestpeek.com preview and a signed-in reviewer do): publish a form; two TEST answers, the
 * newsletter box left unticked once and ticked once (the ticked one code-confirmed); two TEST asks and
 * one TEST offer, each code-confirmed, from a firm inbox; both asks approved with the business-only
 * tick; one introduced with the offer after both yeses, the other left approved on the board.
 * `skip` leaves one step out, so a test can prove the check notices. Returns the ids it made.
 */
export async function playFakeEntryRun(app, { secret, cookie, origin = 'https://network.joinwestpeek.com', inbox = 'info@westpeek.ventures', skip = '' } = {}) {
  const send = async (method, path, body, signedIn = false) => {
    const headers = { accept: 'application/json', 'content-type': 'application/json' };
    if (signedIn) headers.cookie = cookie; else headers['x-wp-network-os-intake-secret'] = secret;
    const res = await app(new Request(origin + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }));
    const data = await res.json().catch(() => null);
    if (!res.ok) throw new Error(`fake-entry run: ${method} ${path} answered ${res.status} ${JSON.stringify(data)}`);
    return data;
  };
  const code = () => new Date().toISOString();
  const tag = Math.random().toString(36).slice(2, 8);
  const slug = `test-run-${tag}`;
  await send('POST', '/api/forms', { title: 'TEST run form', slug, questions: [{ type: 'short', label: 'What are you working on?', required: true }] }, true);
  const form = (await send('GET', '/api/forms', undefined, true)).forms.find((f) => f.slug === slug);
  await send('POST', '/api/forms/status', { form_id: form.form_id, action: 'publish' }, true);
  const answer = (n, newsletter) => send('POST', '/api/intake/form-response', {
    submission_id: `fe_${tag}_${n}`, form_slug: slug, host: 'preview.joinwestpeek.com', name: 'TEST Fake Entry', email: inbox,
    answers: [{ id: form.questions[0].id, value: 'TEST answer' }], newsletter, test: true,
    ...(newsletter === 'yes' && skip !== 'code' ? { email_confirmed_at: code() } : {})
  });
  if (skip !== 'unticked') await answer(1, 'no');
  if (skip !== 'ticked') await answer(2, 'yes');
  const ask = (n) => send('POST', '/api/intake/give-take', {
    submission_id: `fa_${tag}_${n}`, host: 'preview.joinwestpeek.com', kind: 'ask', name: 'TEST Asker', email: inbox,
    words: `TEST ask ${n}: an intro to someone who runs a logistics business`, help_kind: 'Introduction', newsletter: 'no',
    email_confirmed_at: skip === 'code' ? '' : code(), test: true
  });
  const a1 = await ask(1);
  const a2 = await ask(2);
  const list = async () => (await send('GET', '/api/give-take', undefined, true)).asks;
  for (const id of [a1.id, a2.id]) {
    const row = (await list()).find((r) => r.public_id === id);
    if (skip !== 'approve') await send('POST', '/api/give-take/review', { gt_id: row.gt_id, action: 'approve', business_only_confirmed: true }, true);
  }
  if (skip === 'approve') return { slug, asks: [a1.id, a2.id] };
  await send('POST', '/api/intake/give-take', {
    submission_id: `fo_${tag}`, host: 'preview.joinwestpeek.com', kind: 'offer', ask_id: a1.id, name: 'TEST Giver', email: inbox.replace('@', '+giver@'),
    words: 'TEST offer: I know one', help_kind: 'Introduction', share_consent_at: code(), newsletter: 'no', email_confirmed_at: skip === 'code' ? '' : code(), test: true
  });
  if (skip !== 'introduce') {
    const row = (await list()).find((r) => r.public_id === a1.id);
    await send('POST', '/api/give-take/review', { gt_id: row.gt_id, action: 'introduce', offer_id: row.offers[0].gt_id, both_said_yes: true, intro_note: 'TEST intro by hand' }, true);
  }
  return { slug, form_id: form.form_id, asks: [a1.id, a2.id] };
}
