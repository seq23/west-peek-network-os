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
    store: await load('functions/_shared/communityStore.mjs'),
    routes: {
      'GET /api/intake/forms/:slug': (await load('functions/api/intake/forms/[slug].mjs')).onRequestGet,
      'POST /api/intake/form-response': (await load('functions/api/intake/form-response.mjs')).onRequestPost,
      'POST /api/intake/give-take': (await load('functions/api/intake/give-take/index.mjs')).onRequestPost,
      'GET /api/intake/give-take/board': (await load('functions/api/intake/give-take/board.mjs')).onRequestGet,
      'GET /api/intake/member-count': (await load('functions/api/intake/member-count.mjs')).onRequestGet,
      'POST /api/intake/test-entries': (await load('functions/api/intake/test-entries.mjs')).onRequestPost,
      'POST /api/intake/retention-proof': (await load('functions/api/intake/retention-proof.mjs')).onRequestPost,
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
      'GET /api/session': (await load('functions/api/session.mjs')).onRequest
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
 */
export function fakeGoogle(initialTabs = {}, { passThrough = null } = {}) {
  const state = { tabs: {}, ids: {}, nextId: 100, fail: 0, calls: [], sharing: [{ type: 'user', role: 'owner', emailAddress: 'sequoia@westpeek.ventures' }, { type: 'user', role: 'writer', emailAddress: 'network-os@service.iam.gserviceaccount.com' }] };
  for (const [name, rows] of Object.entries(initialTabs)) { state.tabs[name] = rows.map((r) => [...r]); state.ids[name] = state.nextId++; }
  const reply = (status, body) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  function parseRange(raw) {
    const range = decodeURIComponent(raw);
    const [tab, cells = ''] = range.split('!');
    const m = cells.match(/^([A-Z]+)(\d*):([A-Z]+)(\d*)$/);
    return { tab, startRow: m && m[2] ? Number(m[2]) : 1, endRow: m && m[4] ? Number(m[4]) : Infinity, startCol: m ? colIndex(m[1]) : 1 };
  }
  async function fetchImpl(input, init = {}) {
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
    const path = url.pathname.replace(/^\/v4\/spreadsheets\/[^/:]+/, '');
    const body = init.body ? JSON.parse(init.body) : null;
    if (path === '' && method === 'GET') {
      return reply(200, { sheets: Object.keys(state.tabs).map((title) => ({ properties: { title, sheetId: state.ids[title], gridProperties: { rowCount: Math.max(1000, state.tabs[title].length) } } })) });
    }
    if (path === ':batchUpdate') {
      for (const r of body.requests) {
        if (r.addSheet) { const t = r.addSheet.properties.title; if (state.tabs[t]) return reply(400, { error: { message: `A sheet with the name "${t}" already exists.` } }); state.tabs[t] = []; state.ids[t] = state.nextId++; }
        else if (r.deleteDimension) {
          const { sheetId, startIndex, endIndex } = r.deleteDimension.range;
          const tab = Object.keys(state.ids).find((k) => state.ids[k] === sheetId);
          state.tabs[tab].splice(startIndex, endIndex - startIndex);
        }
      }
      return reply(200, { replies: [] });
    }
    const valuesMatch = path.match(/^\/values\/([^:]+)(?::(append|clear))?$/);
    if (valuesMatch) {
      const { tab, startRow, endRow } = parseRange(valuesMatch[1]);
      const rows = state.tabs[tab];
      if (!rows) return reply(400, { error: { message: `Unable to parse range: ${tab}` } });
      if (valuesMatch[2] === 'append') {
        rows.push(...body.values.map((r) => r.map(String)));
        const n = rows.length;
        return reply(200, { updates: { updatedRange: `${tab}!A${n}:ZZ${n}` } });
      }
      if (method === 'PUT') {
        body.values.forEach((r, i) => { const at = startRow - 1 + i; while (rows.length <= at) rows.push([]); rows[at] = r.map(String); });
        return reply(200, {});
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
