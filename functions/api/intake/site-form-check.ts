/**
 * POST /api/intake/site-form-check — which website leads have a row in `contacts` (10 Dec 2026).
 *
 * Called once an hour by the West Peek form watch (join-west-peek-main
 * functions/_lib/lead-watch.mjs, on the west-peek-forms-mailer Worker's Cloudflare cron) for the
 * leads it saw accepted at least 30 minutes ago. From 10 Nov to 9 Dec 2026, 79 website submissions
 * reached the inbox but not the contacts tab, and nobody knew; this door lets the watch ask.
 *
 *   { hashes: ["<64 hex>", ...] }   1 to 200 hashes (contactEmailHash in siteFormContact.ts)
 *   -> 200 { ok: true, found: [<the hashes that own a real contact row>], contacts_read: <n> }
 *
 * Read only. No email goes in or out: the watch sends hashes and gets back the subset found.
 * Proof (Tier 4) rows are never counted as a real contact. Same shared secret and header as the
 * site-form door. A Sheets failure, or a contacts tab that reads as empty (it holds thousands of
 * rows, so zero means the read is broken), is a refusal (503), never "found none".
 */
import { json } from '../../_shared/json';
import { readTabColumns, sheetsUnavailable } from '../../_shared/sheets';
import { checkSiteFormSecret, contactEmailHash, type SiteFormIntakeEnv } from '../../_shared/siteFormIntake';

export const MAX_HASHES = 200;
const HASH = /^[0-9a-f]{64}$/;

export async function onRequestPost({ request, env }: { request: Request; env: SiteFormIntakeEnv }) {
  const gate = checkSiteFormSecret(request.headers, env);
  if (!gate.ok) return json({ ok: false, error_code: gate.error_code, message: gate.message }, { status: gate.status });
  let body: { hashes?: unknown };
  try { body = await request.json() as { hashes?: unknown }; } catch { return json({ ok: false, error_code: 'INVALID_JSON' }, { status: 400 }); }
  const hashes = Array.isArray(body?.hashes) ? body.hashes : null;
  if (!hashes || !hashes.length || hashes.length > MAX_HASHES || !hashes.every((h) => typeof h === 'string' && HASH.test(h))) {
    return json({ ok: false, error_code: 'BAD_HASHES', message: `Send hashes: 1 to ${MAX_HASHES} lowercase SHA-256 hex strings.` }, { status: 400 });
  }
  try {
    const rows = await readTabColumns(env, 'contacts', ['email', 'proof_fixture']);
    const real = rows.filter(({ record }) => record.email.trim() && record.proof_fixture.trim().toLowerCase() !== 'true');
    if (!real.length) return json({ ok: false, error_code: 'CONTACTS_EMPTY', message: 'The contacts tab read as empty; refusing to answer "not found".' }, { status: 503 });
    const wanted = new Set(hashes as string[]);
    const found = new Set<string>();
    for (const { record } of real) {
      const h = await contactEmailHash(record.email);
      if (wanted.has(h)) found.add(h);
    }
    return json({ ok: true, found: [...found], contacts_read: real.length });
  } catch (error) {
    return sheetsUnavailable(error);
  }
}

export async function onRequest() {
  return json({ ok: false, error_code: 'METHOD_NOT_ALLOWED', message: 'Use POST.' }, { status: 405 });
}
