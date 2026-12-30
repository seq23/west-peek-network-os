/**
 * Site-form intake, I/O half. The decisions live in `siteFormContact.ts`; this
 * file is the part that talks to Google Sheets.
 */

import { latestById } from './community';
import { appendRecord, readRowRecord, readTabColumns, type RuntimeEnv } from './sheets';
import { buildSiteFormContact, buildSiteFormUpdate, findExistingContact, text, type ProofContext, type SiteFormEnv } from './siteFormContact';

export * from './siteFormContact';

export interface SiteFormIntakeEnv extends SiteFormEnv, RuntimeEnv {}

/** The columns that decide whether a contact already owns this email (proof rows kept apart). */
const CONTACT_MATCH_COLUMNS = ['contact_id', 'email', 'proof_fixture', 'proof_run_id', 'updated_at', 'created_at'] as const;
/** For batchReadPhysicalRows: `contacts` as those columns, in the same read as a caller's other tabs. */
export const CONTACT_MATCH_ONLY = { contacts: CONTACT_MATCH_COLUMNS };

type ContactRow = { rowNumber: number; record: Record<string, string> };

/**
 * The row that speaks for the contact this email already owns. A contact is many rows, one per
 * change, so the email finds WHO and the newest row of that contact_id says how they stand now
 * (an archived person stays archived). That newest row may carry another email (changed since): it
 * still speaks, and its email is kept. A contact who holds the address now comes before one who
 * only held it once.
 */
function contactNow(rows: ContactRow[], email: string, proof: ProofContext): ContactRow | undefined {
  const has = (record: Record<string, string>) => Boolean(findExistingContact([{ rowNumber: 0, record }], email, proof));
  const held = rows.filter((row) => has(row.record));
  const ids = new Set(held.map((row) => row.record.contact_id).filter(Boolean));
  const newest = latestById(rows.filter((row) => ids.has(row.record.contact_id)).map((row) => row.record), 'contact_id');
  const now = newest.find(has) || newest.find((record) => record.contact_id === held[0].record.contact_id);
  return rows.find((row) => row.record === now) || held[0];
}

/** The contact this email already owns, read from six columns rather than the whole tab. */
export async function findSiteFormContact(env: SiteFormIntakeEnv, email: string, proof: ProofContext) {
  return contactNow(await readTabColumns(env, 'contacts', CONTACT_MATCH_COLUMNS), email.trim().toLowerCase(), proof);
}

/**
 * Add the person, or append their newer row. Returns what happened so the caller can say so.
 *
 * A row in the sheet is never written over: writing by row number after a read lands on someone
 * else if a row above was deleted or the tab sorted in between.
 */
export async function upsertSiteFormContact(
  env: SiteFormIntakeEnv,
  payload: Record<string, unknown>,
  proof: ProofContext,
  // newContactTags: added only when this call creates the contact. onlyUpdateTagged: an existing
  // contact without this tag is left exactly as it is (a TEST submission never rewrites a real record).
  // contacts: the match columns (CONTACT_MATCH_ONLY), read by the caller in the same read as its other tabs.
  options: { newContactTags?: string[]; onlyUpdateTagged?: string; contacts?: Array<{ rowNumber: number; record: Record<string, string> }> } = {}
) {
  const email = text(payload.email).toLowerCase();
  // Six columns rather than the whole tab, unless the caller already holds them.
  const match = options.contacts ? contactNow(options.contacts, email, proof) : await findSiteFormContact(env, email, proof);
  if (match) {
    const record = await readRowRecord(env, 'contacts', match.rowNumber);
    // The row moved between the two reads (a row deleted above it): refuse rather than copy
    // someone else's contact; the caller answers 503 and the site alarms sheet_failed. Compared with
    // the row that was chosen, never with the submitted email: the chosen row may carry a newer one.
    if (!record || CONTACT_MATCH_COLUMNS.some((column) => String(record[column] || '') !== String(match.record[column] || ''))) throw new Error('SHEETS_READBACK_STALE:contacts:row_moved');
    const tags = String(record.tags || '').split(',').map((tag) => tag.trim());
    if (options.onlyUpdateTagged && !tags.includes(options.onlyUpdateTagged)) {
      return { result: 'unchanged' as const, contact_id: String(record.contact_id || ''), row_number: match.rowNumber };
    }
    const updated = buildSiteFormUpdate(record, payload, proof);
    const appended = await appendRecord(env, 'contacts', updated);
    return { result: 'updated' as const, contact_id: String(updated.contact_id || ''), row_number: appended.row_number };
  }
  const contact = buildSiteFormContact(payload, proof);
  if (options.newContactTags?.length) contact.tags = [contact.tags, ...options.newContactTags].filter(Boolean).join(', ');
  const written = await appendRecord(env, 'contacts', contact);
  return { result: 'created' as const, contact_id: contact.contact_id, row_number: written.row_number };
}
