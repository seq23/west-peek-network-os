#!/usr/bin/env node
/**
 * A local Network OS for Forms and Give and Take: the BUILT app (dist/) and the SHIPPING Pages
 * Functions behind the real middleware, over an in-memory Google Sheet (tests/integration/
 * community-harness.mjs). Used by `npm run first-run` and for screenshots; never touches a real sheet.
 *
 *   node scripts/community/local-preview.mjs [--port 8789]     then open http://127.0.0.1:8789
 *
 * startLocalPreview() returns { url, cookie, close, google }: `cookie` is a real signed session for
 * scooter@westpeek.ventures (on the allowlist), the local stand-in for Google sign-in.
 */
import http from 'node:http';
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fakeGoogle, loadFunctions, makeApp, sessionCookie, throwawayKey } from '../../tests/integration/community-harness.mjs';

const ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..', '..');
const DIST = join(ROOT, 'dist');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.jpg': 'image/jpeg', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.json': 'application/json', '.txt': 'text/plain' };

export async function startLocalPreview({ port = 0 } = {}) {
  if (!existsSync(join(DIST, 'index.html'))) throw new Error('dist/ is missing: run `npm run build` first.');
  const fns = await loadFunctions();
  const contract = JSON.parse(readFileSync(join(ROOT, '_sheets_schema_contract.json'), 'utf8')).tabs;
  // One sample row so the member-count door has a list to count (a local fake; never a real person).
  const sampleContact = contract.contacts.headers.map((h) => ({ contact_id: 'contact_local_sample', full_name: 'Sample Member (local fake)', email: 'sample-member@example.com', status: 'active' })[h] ?? '');
  const google = fakeGoogle({ contacts: [contract.contacts.headers, sampleContact], intake_queue: [contract.intake_queue.headers], goals_2027_actions: [contract.goals_2027_actions.headers] }, { passThrough: globalThis.fetch.bind(globalThis) });
  globalThis.fetch = google.fetch;
  // Made fresh on every start: a local fake, never a real key, and never a literal in the repo.
  const SECRET = randomBytes(24).toString('hex');
  const SESSION = randomBytes(24).toString('hex');
  const env = { WP_NETWORK_OS_INTAKE_SECRET: SECRET, APP_SESSION_SECRET: SESSION, ADMIN_EMAIL_ALLOWLIST: 'info@westpeek.ventures,sequoia@westpeek.ventures,scooter@westpeek.ventures', GOOGLE_SHEET_ID: 'local-preview-sheet', GOOGLE_SERVICE_ACCOUNT_EMAIL: 'local@preview.iam.gserviceaccount.com', GOOGLE_PRIVATE_KEY: throwawayKey() };
  const api = makeApp(fns, env);
  const staticNext = (pathname) => async () => {
    const safe = normalize(pathname).replace(/^(\.\.[/\\])+/, '');
    let file = join(DIST, safe);
    if (!file.startsWith(DIST) || !existsSync(file) || statSync(file).isDirectory()) file = join(DIST, 'index.html');
    return new Response(readFileSync(file), { headers: { 'content-type': TYPES[extname(file)] || 'application/octet-stream' } });
  };
  const server = http.createServer(async (req, res) => {
    try {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const url = `http://${req.headers.host}${req.url}`;
      const request = new Request(url, { method: req.method, headers: req.headers, body: chunks.length && req.method !== 'GET' ? Buffer.concat(chunks) : undefined });
      const pathname = new URL(url).pathname;
      let response;
      if (pathname.startsWith('/api/')) response = await api(request);
      else if (pathname.startsWith('/auth/')) response = new Response('Google sign-in is not part of the local preview. Use the signed session cookie.', { status: 401 });
      else response = await fns.middleware.onRequest({ request, env, next: staticNext(pathname) });
      res.writeHead(response.status, Object.fromEntries(response.headers));
      res.end(Buffer.from(await response.arrayBuffer()));
    } catch (error) {
      res.writeHead(500, { 'content-type': 'text/plain' });
      res.end(`local preview error: ${error instanceof Error ? error.message : String(error)}`);
    }
  });
  await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
  const { port: bound } = server.address();
  return {
    url: `http://127.0.0.1:${bound}`,
    secret: SECRET,
    cookie: await sessionCookie(fns, SESSION, 'scooter@westpeek.ventures'),
    sessionValue: decodeURIComponent((await sessionCookie(fns, SESSION, 'scooter@westpeek.ventures')).split('=').slice(1).join('=')),
    google,
    close: () => new Promise((resolve) => server.close(resolve))
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const portArg = process.argv.indexOf('--port');
  const preview = await startLocalPreview({ port: portArg > 0 ? Number(process.argv[portArg + 1]) : 8789 });
  console.log(`Local Network OS (fake sheet) at ${preview.url} — set cookie: ${preview.cookie.slice(0, 24)}…`);
}
