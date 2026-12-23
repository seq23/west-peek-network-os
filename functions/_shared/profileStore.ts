import { appendRecord, readTab, type RuntimeEnv } from './sheets';

function clean(value: unknown, max = 1000) {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim();
  return text.length > max ? `${text.slice(0, max - 1).trim()}…` : text;
}
function email(value: unknown) { return clean(value, 220).toLowerCase(); }
function slugId(prefix: string) { return `${prefix}_${Date.now()}_${crypto.randomUUID().slice(0, 8)}`; }
function personType(value: unknown, fallback = 'general_tech_adjacent') {
  const text = clean(value, 80).toLowerCase();
  if (text === 'general') return 'general_tech_adjacent';
  return ['investor', 'founder', 'operator', 'lawyer', 'service_provider', 'media', 'general_tech_adjacent', 'unknown'].includes(text) ? text : fallback;
}

export interface NetworkProfileInput {
  name?: unknown;
  email?: unknown;
  company?: unknown;
  website?: unknown;
  personType?: unknown;
  source?: unknown;
  captureType?: unknown;
  contextSummary?: unknown;
  tags?: unknown;
}

export async function ensureSelfSubmittedNetworkProfile(env: RuntimeEnv, input: NetworkProfileInput) {
  const normalizedEmail = email(input.email);
  const normalizedName = clean(input.name, 180);
  const now = new Date().toISOString();
  if (!normalizedEmail) return { ok: false, profile_id: '', profile_created: false, database_write_status: 'failed', reason: 'email_required', held_for_review: false, existing_contact_id: '' };
  const contacts = await readTab(env, 'contacts');
  const existing = contacts.find((row) => email(row.email) === normalizedEmail);
  if (existing) {
    // An email that already has a contact is NEVER rewritten from a public submission: anyone can type
    // someone else's email into a public form, so the form must not be able to change that person's
    // name, company or tags. The caller keeps the submission in the review queue (event_attendees and
    // intake_queue) and a person decides whether to attach it to this contact.
    return {
      ok: true,
      profile_id: '',
      profile_created: false,
      database_write_status: 'held_existing_email_for_review',
      matched_by: 'email',
      held_for_review: true,
      existing_contact_id: String(existing.contact_id || '')
    };
  }
  const profileId = slugId('profile');
  const contact = {
    contact_id: profileId,
    created_at: now,
    updated_at: now,
    status: 'active',
    full_name: normalizedName || normalizedEmail,
    email: normalizedEmail,
    company: clean(input.company, 180),
    person_type: personType(input.personType || 'founder', 'founder'),
    deal_flow_prospect: 'unknown',
    relationship_type: clean(input.source || 'self_submitted', 120),
    relationship_owner: 'Unassigned',
    priority: 'Normal',
    tags: clean(input.tags || `${clean(input.source || 'network_os')},${clean(input.captureType || 'self_submission')}`, 400),
    context_summary: clean(input.contextSummary || 'Self-submitted Network OS profile.', 1000),
    dealflow_relevance: '',
    founder_relevance: clean(input.captureType || '', 240),
    touch_needed: 'false',
    touch_status: 'skipped',
    created_by: 'network_os_self_submission',
    updated_by: 'network_os_self_submission'
  };
  await appendRecord(env, 'contacts', contact);
  return { ok: true, profile_id: profileId, profile_created: true, database_write_status: 'created_new_profile', matched_by: '', held_for_review: false, existing_contact_id: '' };
}
