/**
 * Site-form intake, I/O half. The decisions live in `siteFormContact.ts`; this
 * file is the part that talks to Google Sheets.
 */

import { appendRecord, readRowRecord, readTabColumns, updateRecordByRowNumber, type RuntimeEnv } from './sheets';
import { buildSiteFormContact, buildSiteFormUpdate, findExistingContact, text, type ProofContext, type SiteFormEnv } from './siteFormContact';

export * from './siteFormContact';

export interface SiteFormIntakeEnv extends SiteFormEnv, RuntimeEnv {}

/** The columns that decide whether a contact already owns this email (proof rows kept apart). */
const CONTACT_MATCH_COLUMNS = ['contact_id', 'email', 'proof_fixture', 'proof_run_id'] as const;

/** The contact this email already owns, read from four columns rather than the whole tab. */
export async function findSiteFormContact(env: SiteFormIntakeEnv, email: string, proof: ProofContext) {
  const rows = await readTabColumns(env, 'contacts', CONTACT_MATCH_COLUMNS);
  return findExistingContact(rows, email.trim().toLowerCase(), proof);
}

/**
 * Append, or update in place. Returns what happened so the caller can say so.
 */
export async function upsertSiteFormContact(
  env: SiteFormIntakeEnv,
  payload: Record<string, unknown>,
  proof: ProofContext,
  // newContactTags: added only when this call creates the contact. onlyUpdateTagged: an existing
  // contact without this tag is left exactly as it is (a TEST submission never rewrites a real record).
  // contacts: the whole tab, read by the caller a moment ago in the same read as its other tabs.
  options: { newContactTags?: string[]; onlyUpdateTagged?: string; contacts?: Array<{ rowNumber: number; record: Record<string, string> }> } = {}
) {
  const email = text(payload.email).toLowerCase();
  const read = options.contacts && findExistingContact(options.contacts, email, proof);
  const match = options.contacts ? read : await findSiteFormContact(env, email, proof);
  if (match) {
    const record = read ? read.record : await readRowRecord(env, 'contacts', match.rowNumber);
    // The row moved between the two reads (a row deleted above it): refuse rather than overwrite
    // someone else's contact; the caller answers 503 and the site alarms sheet_failed.
    if (!record || String(record.email || '').trim().toLowerCase() !== email) throw new Error('SHEETS_READBACK_STALE:contacts:row_moved');
    const tags = String(record.tags || '').split(',').map((tag) => tag.trim());
    if (options.onlyUpdateTagged && !tags.includes(options.onlyUpdateTagged)) {
      return { result: 'unchanged' as const, contact_id: String(record.contact_id || ''), row_number: match.rowNumber };
    }
    const updated = buildSiteFormUpdate(record, payload, proof);
    await updateRecordByRowNumber(env, 'contacts', match.rowNumber, updated);
    return { result: 'updated' as const, contact_id: String(updated.contact_id || ''), row_number: match.rowNumber };
  }
  const contact = buildSiteFormContact(payload, proof);
  if (options.newContactTags?.length) contact.tags = [contact.tags, ...options.newContactTags].filter(Boolean).join(', ');
  const written = await appendRecord(env, 'contacts', contact);
  return { result: 'created' as const, contact_id: contact.contact_id, row_number: written.row_number };
}
