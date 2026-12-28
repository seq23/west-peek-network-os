/**
 * Forms and Give and Take, the pure half: every decision, no I/O, no imports, so
 * tests/domain/community-forms-give-take.mjs runs the code that ships.
 *
 * Scooter, 28 Nov 2026: "I want to manage everything from Network OS (network.joinwestpeek.com),
 * not a separate tool." His asks, and his answers to the plan, that this module carries out:
 *   - Give and Take: "It shows each ask, who reviews it, and whether it is waiting, approved, or
 *     introduced. A person reviews every ask before it appears anywhere. Asks stay anonymous and
 *     business only. Names are shared only after both people say yes. Offers stay private."
 *     "Introductions: by hand for launch. No automatic anonymous relay."
 *   - Forms: "I can create a form, edit its questions, open and close it, and see the answers.
 *     Publishing a form creates its page on joinwestpeek.com ... Closing a form keeps its answers.
 *     ... This is also where I make Update forms."
 *   - Retention: "Form answers: keep 24 months after a form closes, then delete." "Give and Take
 *     asks: keep 12 months after an ask is introduced, declined or taken down." "Keep the person's
 *     contact in the network list." "Export: let me export the gives and the asks at any time."
 *
 * The joinwestpeek.com half reads these records through the doors in functions/api/intake/ (its
 * contract is join-west-peek-main functions/_lib/network-os.mjs and site-forms.mjs); the shapes
 * below match it field for field (QUESTION_TYPES, RESERVED_IDS, the slug and id patterns).
 */

export const QUESTION_TYPES = ['short', 'long', 'email', 'choice', 'checkboxes'] as const;
export type QuestionType = typeof QUESTION_TYPES[number];
export const FORM_KINDS = ['standard', 'update'] as const;
export const FORM_STATUSES = ['draft', 'open', 'closed'] as const;
export type FormStatus = typeof FORM_STATUSES[number];

/** Field names every joinwestpeek.com form already carries; a question may not reuse one. */
export const RESERVED_IDS = ['name', 'email', 'newsletter', 'email_code', 'website', 'lead_type'];
/** Slugs the community site serves itself; a form may not take one. */
export const RESERVED_SLUGS = ['current-update', 'preview-sample', 'update', 'give-and-take', 'join', 'pitch', 'about', 'privacy', 'welcome', 'episodes', 'workshops'];
const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{0,58}[a-z0-9])?$/;
const QID_RE = /^[a-z0-9_]{1,40}$/;
export const LIMITS = { title: 140, intro: 1200, label: 300, help: 500, option: 140, options: 30, questions: 40, answer: 5000, words: 1000, offer: 2000, name: 120, email: 200, note: 1000 };

export const FORM_RETENTION_MONTHS = 24;
export const GIVE_TAKE_RETENTION_MONTHS = 12;
/** "Delete answers" keeps a 30-day undo, then the answers are gone (the plan's default, said once). */
export const DELETE_UNDO_DAYS = 30;

export const GT_ASK_STATES = ['waiting', 'approved', 'declined', 'taken_down', 'introduced'] as const;
export const GT_OFFER_STATES = ['waiting', 'introduced', 'declined'] as const;
export type GiveTakeAction = 'approve' | 'decline' | 'take_down' | 'introduce' | 'reassign' | 'decline_offer';
/** The two people who may review an ask. Scooter by default; each ask can go to Sequoia. */
export const REVIEWERS = ['scooter@westpeek.ventures', 'sequoia@westpeek.ventures'];
export const DEFAULT_REVIEWER = REVIEWERS[0];
export const HELP_KINDS = ['Introduction', 'Conversation', 'Feedback', 'Advice'];

export type Question = { id: string; type: QuestionType; label: string; help: string; required: boolean; options: string[] };
export type Row = Record<string, unknown>;

export const s = (value: unknown, max = 100000) => String(value ?? '').replace(/\r\n?/g, '\n').trim().slice(0, max);
const lower = (value: unknown) => s(value).toLowerCase();
export const isEmail = (value: string) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(value);
export const truthy = (value: unknown) => ['true', 'yes', '1'].includes(lower(value));

export function slugify(value: string) {
  return lower(value).normalize('NFKD').replace(/[^\w\s-]/g, '').replace(/[\s_]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').slice(0, 60).replace(/-$/, '');
}
export function validSlug(slug: string) {
  return SLUG_RE.test(slug) && !RESERVED_SLUGS.includes(slug);
}
export function questionId(label: string, taken: Set<string>) {
  const base = lower(label).replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 32) || 'question';
  let id = RESERVED_IDS.includes(base) ? `${base}_answer` : base;
  let n = 2;
  while (taken.has(id)) id = `${base.slice(0, 36)}_${n++}`;
  return id;
}

/**
 * A form as an operator saved it, checked whole. Returns { form } or { errors } in plain words; the
 * editor shows each error next to its question. Nothing is guessed: an unknown type is an error.
 */
export function validateFormInput(raw: Row, others: Row[] = []): { form?: { slug: string; title: string; intro: string; kind: 'standard' | 'update'; questions: Question[] }; errors?: string[] } {
  const errors: string[] = [];
  const title = s(raw.title, LIMITS.title + 1);
  if (!title) errors.push('Give the form a title.');
  else if (title.length > LIMITS.title) errors.push(`Keep the title under ${LIMITS.title} characters.`);
  const intro = s(raw.intro, LIMITS.intro + 1);
  if (intro.length > LIMITS.intro) errors.push(`Keep the introduction under ${LIMITS.intro} characters.`);
  const kind = raw.kind === 'update' ? 'update' : 'standard';
  const slug = s(raw.slug) ? lower(raw.slug) : slugify(title);
  if (!validSlug(slug)) errors.push('The page name may use lowercase letters, numbers and dashes, and cannot be one the site already uses.');
  else if (others.some((other) => lower(other.slug) === slug && s(other.form_id) !== s(raw.form_id))) errors.push(`Another form already uses joinwestpeek.com/f/${slug}. Pick a different page name.`);
  const list = Array.isArray(raw.questions) ? raw.questions as Row[] : [];
  if (!list.length) errors.push('Add at least one question.');
  if (list.length > LIMITS.questions) errors.push(`A form can have up to ${LIMITS.questions} questions.`);
  const seen = new Set<string>();
  const questions: Question[] = [];
  list.slice(0, LIMITS.questions).forEach((q, index) => {
    const n = index + 1;
    const label = s(q.label, LIMITS.label + 1);
    const type = s(q.type) as QuestionType;
    if (!label) errors.push(`Question ${n} needs its wording.`);
    else if (label.length > LIMITS.label) errors.push(`Question ${n} is longer than ${LIMITS.label} characters.`);
    if (!(QUESTION_TYPES as readonly string[]).includes(type)) { errors.push(`Question ${n} has a type this site cannot show.`); return; }
    let id = lower(q.id);
    if (!id) id = questionId(label, seen);
    if (!QID_RE.test(id) || RESERVED_IDS.includes(id)) errors.push(`Question ${n} has an id that cannot be used.`);
    if (seen.has(id)) errors.push(`Question ${n} repeats another question's id.`);
    seen.add(id);
    const options = (Array.isArray(q.options) ? q.options : []).map((option) => s(option, LIMITS.option)).filter(Boolean);
    const isChoice = type === 'choice' || type === 'checkboxes';
    if (isChoice && !options.length) errors.push(`Question ${n} needs at least one choice.`);
    if (isChoice && options.length > LIMITS.options) errors.push(`Question ${n} has more than ${LIMITS.options} choices.`);
    if (new Set(options).size !== options.length) errors.push(`Question ${n} lists the same choice twice.`);
    questions.push({ id, type, label: label.slice(0, LIMITS.label), help: s(q.help, LIMITS.help), required: q.required === true, options: isChoice ? options.slice(0, LIMITS.options) : [] });
  });
  if (errors.length) return { errors };
  return { form: { slug, title, intro, kind, questions } };
}

export function parseQuestions(row: Row): Question[] {
  try {
    const parsed = JSON.parse(s(row.questions_json) || '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/** Publish, close, reopen: which moves are allowed from where. Closing never touches answers. */
export function nextFormStatus(current: string, action: string): FormStatus | null {
  if (action === 'publish' && current === 'draft') return 'open';
  if (action === 'close' && current === 'open') return 'closed';
  if (action === 'reopen' && current === 'closed') return 'open';
  return null;
}

/**
 * The form as joinwestpeek.com may draw it (functions/_lib/site-forms.mjs FORM), or null for a
 * draft: a form never published is not served at all.
 */
export function publicForm(row: Row) {
  const status = s(row.status);
  if (status !== 'open' && status !== 'closed') return null;
  return {
    slug: s(row.slug), title: s(row.title), intro: s(row.intro), status,
    kind: s(row.kind) === 'update' ? 'update' : 'standard',
    updated_at: s(row.updated_at),
    questions: parseQuestions(row).map((q) => ({ id: q.id, label: q.label, help: q.help || '', type: q.type, required: q.required === true, options: q.options || [] }))
  };
}

/** The open Update form served at joinwestpeek.com/update: the most recently published one. */
export function currentUpdateForm(rows: Row[]) {
  return rows
    .filter((row) => s(row.kind) === 'update' && s(row.status) === 'open')
    .sort((a, b) => Date.parse(s(b.published_at) || s(b.updated_at)) - Date.parse(s(a.published_at) || s(a.updated_at)))[0] || null;
}

/**
 * Today's Update on joinwestpeek.com/update (sites/community/update.html), word for word: its
 * opening paragraph, its questions, and its hints as help text, so the first Update made in Forms
 * loses nothing ("This is also where I make Update forms"). Name and email are on every form.
 * The ONE copy: GET /api/forms serves it as update_template and the Forms screen starts from it.
 */
export function updateTemplate() {
  return {
    title: 'The Update', kind: 'update' as const, slug: 'the-update',
    intro: "The Update is the lifeblood of West Peek \u2014 a safe space to share wins, big or small, ask for help, and talk through what's actually going on with what you're building. From what you share, we make the introductions, curate the workshops, and extend the dinner invites that fit where you are right now. We want you to feel less lonely as you build. It is not our independence but our interconnectedness that gets us there.",
    questions: [
      { id: 'company', type: 'short', label: 'Company or Project', required: false },
      { id: 'role', type: 'short', label: 'Role or Title', required: false },
      { id: 'city', type: 'short', label: 'City', required: false },
      { id: 'win_or_progress', type: 'long', label: 'Win or Progress', required: false },
      { id: 'help_needed', type: 'long', label: 'Help Needed', required: false },
      { id: 'current_challenge', type: 'long', label: 'Current Challenge', required: false },
      { id: 'introduction_requested', type: 'short', label: 'Introduction Requested', help: 'Who would help right now?', required: false },
      { id: 'workshop_topics', type: 'short', label: 'Workshop Topics', help: 'What would you want a workshop on?', required: false },
      { id: 'dinner_city', type: 'short', label: 'Your city', help: 'When enough of us are in the same city - or passing through - we put a table together.', required: false },
      { id: 'community_shoutout', type: 'long', label: "Shout out someone you're proud of and want to hype up.", required: false },
      { id: 'okay_to_share_publicly', type: 'choice', label: 'Can we share your wins with the broader community in our newsletter?', required: false, options: ['Yes', 'No'] },
      { id: 'additional_context', type: 'long', label: 'Additional updates.', required: false }
    ]
  };
}

/**
 * One set of answers from joinwestpeek.com, checked against the form as Network OS has it NOW.
 * The site already checked it; this door does not trust that and checks again.
 */
export type Answer = { id: string; label: string; value: string | string[] };
export const answerText = (value: unknown) => Array.isArray(value) ? value.join('; ') : s(value);

export function readFormResponse(form: Row, payload: Row): { ok: true; answers: Answer[]; name: string; email: string } | { ok: false; status: number; error_code: string } {
  if (s(form.status) === 'closed') return { ok: false, status: 410, error_code: 'form_closed' };
  if (s(form.status) !== 'open') return { ok: false, status: 404, error_code: 'form_not_found' };
  const email = lower(payload.email).slice(0, LIMITS.email);
  const name = s(payload.name, LIMITS.name);
  if (!name || !isEmail(email)) return { ok: false, status: 400, error_code: 'missing_name_or_email' };
  const questions = parseQuestions(form);
  const sent = Array.isArray(payload.answers) ? payload.answers as Row[] : [];
  const byId = new Map(sent.map((a) => [s(a.id), a]));
  for (const id of byId.keys()) if (!questions.some((q) => q.id === id)) return { ok: false, status: 400, error_code: 'unknown_question' };
  const answers: Answer[] = [];
  for (const q of questions) {
    const raw = byId.get(q.id)?.value;
    const values = (Array.isArray(raw) ? raw : raw == null ? [] : [raw]).map((v) => s(v, LIMITS.answer + 1)).filter(Boolean);
    if (values.some((v) => v.length > LIMITS.answer)) return { ok: false, status: 400, error_code: 'answer_too_long' };
    if (q.type !== 'checkboxes' && values.length > 1) return { ok: false, status: 400, error_code: 'invalid_answer' };
    if (q.required && !values.length) return { ok: false, status: 400, error_code: 'missing_required_answer' };
    if ((q.type === 'choice' || q.type === 'checkboxes') && values.some((v) => !q.options.includes(v))) return { ok: false, status: 400, error_code: 'choice_not_on_list' };
    if (q.type === 'email' && values.length && !isEmail(values[0])) return { ok: false, status: 400, error_code: 'invalid_answer' };
    answers.push({ id: q.id, label: q.label, value: q.type === 'checkboxes' ? values : values[0] || '' });
  }
  return { ok: true, answers, name, email };
}

export function publicId() {
  const bytes = new Uint8Array(9);
  crypto.getRandomValues(bytes);
  let out = '';
  for (const b of bytes) out += 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-'[b % 64];
  return `ga_${out}`;
}

/**
 * One ask or offer from joinwestpeek.com. An offer is refused on an ask that is not approved
 * (404 ask_not_found), the asker's own (409 own_ask), or a second from the same giver
 * (409 already_offered) — the codes the site tells the visitor about.
 */
export function readGiveTake(payload: Row, rows: Row[]): { ok: true; kind: 'ask' | 'offer'; name: string; email: string; words: string; help_kind: string; ask_public_id: string } | { ok: false; status: number; error_code: string } {
  const kind = s(payload.kind);
  if (kind !== 'ask' && kind !== 'offer') return { ok: false, status: 400, error_code: 'bad_kind' };
  const name = s(payload.name, LIMITS.name);
  const email = lower(payload.email).slice(0, LIMITS.email);
  const words = s(payload.words, kind === 'ask' ? LIMITS.words : LIMITS.offer);
  if (!name || !isEmail(email)) return { ok: false, status: 400, error_code: 'missing_name_or_email' };
  if (!words) return { ok: false, status: 400, error_code: kind === 'ask' ? 'missing_ask' : 'missing_offer' };
  const help = s(payload.help_kind);
  const helpKind = help ? HELP_KINDS.find((k) => k.toLowerCase() === help.toLowerCase()) : '';
  if (helpKind === undefined) return { ok: false, status: 400, error_code: 'invalid_help_kind' };
  if (kind === 'ask') return { ok: true, kind, name, email, words, help_kind: helpKind, ask_public_id: '' };
  if (!s(payload.share_consent_at)) return { ok: false, status: 400, error_code: 'missing_consent' };
  const askId = s(payload.ask_id);
  const ask = rows.find((row) => s(row.kind) === 'ask' && s(row.public_id) === askId);
  if (!askId || !ask || s(ask.status) !== 'approved') return { ok: false, status: 404, error_code: 'ask_not_found' };
  if (lower(ask.email) === email) return { ok: false, status: 409, error_code: 'own_ask' };
  if (rows.some((row) => s(row.kind) === 'offer' && s(row.ask_public_id) === askId && lower(row.email) === email)) return { ok: false, status: 409, error_code: 'already_offered' };
  return { ok: true, kind, name, email, words, help_kind: helpKind, ask_public_id: askId };
}

/**
 * The public board: approved asks only, the approved words only. Never a name, an email, an offer,
 * a reviewer or a row id. TEST asks show only when includeTest (boardIncludesTest below).
 */
export function boardRows(rows: Row[], includeTest: boolean) {
  return rows
    .filter((row) => s(row.kind) === 'ask' && s(row.status) === 'approved' && (includeTest || !truthy(row.test)))
    .sort((a, b) => Date.parse(s(b.reviewed_at)) - Date.parse(s(a.reviewed_at)))
    .slice(0, 100)
    .map((row) => ({ id: s(row.public_id), ask: s(row.public_words) || s(row.words), help: s(row.help_kind) || null, approved: s(row.reviewed_at).slice(0, 10) || null }));
}

/**
 * A reviewer's decision on an ask (or one of its offers), as the changed fields, or an error in
 * plain words. Approval needs the reviewer's "business only, no personal details" confirmation;
 * marking introduced needs an offer and the reviewer's word that BOTH people said yes, because
 * introductions are by hand for launch and names are shared only after both say yes.
 */
export function reviewGiveTake(ask: Row, offers: Row[], input: Row, reviewer: string, now: string): { ok: true; ask: Row; offer?: Row } | { ok: false; error: string } {
  const action = s(input.action) as GiveTakeAction;
  const status = s(ask.status);
  const base = { updated_at: now, reviewed_by: reviewer, reviewed_at: now };
  if (action === 'reassign') {
    const to = lower(input.reviewer);
    if (!REVIEWERS.includes(to)) return { ok: false, error: 'An ask can be reviewed by Scooter or Sequoia only.' };
    return { ok: true, ask: { ...ask, reviewer: to, updated_at: now } };
  }
  if (action === 'approve') {
    if (status !== 'waiting') return { ok: false, error: 'Only a waiting ask can be approved.' };
    if (input.business_only_confirmed !== true) return { ok: false, error: 'Confirm the ask is business only, with no personal details, before approving it.' };
    const publicWords = s(input.public_words, LIMITS.words) || s(ask.words);
    return { ok: true, ask: { ...ask, ...base, status: 'approved', public_words: publicWords, business_only_confirmed: 'true' } };
  }
  if (action === 'decline') {
    if (status !== 'waiting') return { ok: false, error: 'Only a waiting ask can be declined.' };
    return { ok: true, ask: { ...ask, ...base, status: 'declined', ended_at: now } };
  }
  if (action === 'take_down') {
    if (status !== 'approved') return { ok: false, error: 'Only an approved ask can be taken down.' };
    return { ok: true, ask: { ...ask, ...base, status: 'taken_down', ended_at: now } };
  }
  const offer = offers.find((row) => s(row.gt_id) === s(input.offer_id) && s(row.ask_public_id) === s(ask.public_id));
  if (action === 'decline_offer') {
    if (!offer || s(offer.status) !== 'waiting') return { ok: false, error: 'Pick a waiting offer to decline.' };
    return { ok: true, ask, offer: { ...offer, ...base, status: 'declined', ended_at: now } };
  }
  if (action === 'introduce') {
    if (status !== 'approved') return { ok: false, error: 'Only an approved ask can be marked introduced.' };
    if (!offer || s(offer.status) !== 'waiting') return { ok: false, error: 'Pick the offer you introduced.' };
    if (input.both_said_yes !== true) return { ok: false, error: 'Mark it introduced only after both people said yes to sharing names.' };
    const note = s(input.intro_note, LIMITS.note);
    return {
      ok: true,
      ask: { ...ask, ...base, status: 'introduced', both_said_yes_at: now, introduced_at: now, ended_at: now, intro_note: note },
      offer: { ...offer, ...base, status: 'introduced', both_said_yes_at: now, introduced_at: now, ended_at: now, intro_note: note }
    };
  }
  return { ok: false, error: 'Unknown action.' };
}

/** Calendar months, clamped to the month's last day (31 Aug + 6 months = 28/29 Feb). UTC throughout. */
export function addMonths(iso: string, months: number) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  // A date that does not exist (29 Feb in a common year) is refused, not rolled into March.
  const ymd = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (ymd && (d.getUTCFullYear() !== Number(ymd[1]) || d.getUTCMonth() + 1 !== Number(ymd[2]) || d.getUTCDate() !== Number(ymd[3]))) return '';
  const day = d.getUTCDate();
  const target = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months, 1, d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds()));
  const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(day, last));
  return target.toISOString();
}

/** When an answer is deleted: 24 months after its form closed, or 30 days after "Delete answers". */
export function responseDeleteAt(response: Row, form: Row | undefined) {
  const dates: string[] = [];
  if (form && s(form.status) === 'closed' && s(form.closed_at)) dates.push(addMonths(s(form.closed_at), FORM_RETENTION_MONTHS));
  if (s(response.delete_requested_at)) {
    const t = Date.parse(s(response.delete_requested_at));
    if (Number.isFinite(t)) dates.push(new Date(t + DELETE_UNDO_DAYS * 86400_000).toISOString());
  }
  return dates.filter(Boolean).sort()[0] || '';
}

/** When an ask or offer is deleted: 12 months after it ended (introduced, declined or taken down). */
export function giveTakeDeleteAt(row: Row) {
  return s(row.ended_at) ? addMonths(s(row.ended_at), GIVE_TAKE_RETENTION_MONTHS) : '';
}

/**
 * The rows the retention rules say are due now. An offer on an ask that is due goes with it: an
 * offer never outlives the ask it answered.
 */
export function dueForDeletion(forms: Row[], responses: Row[], giveTake: Row[], nowIso: string) {
  const now = Date.parse(nowIso);
  const formById = new Map(forms.map((f) => [s(f.form_id), f]));
  const due = (at: string) => Boolean(at) && Date.parse(at) <= now;
  const responseIds = responses.filter((r) => due(responseDeleteAt(r, formById.get(s(r.form_id))))).map((r) => s(r.response_id));
  const dueAsks = new Set(giveTake.filter((r) => s(r.kind) === 'ask' && due(giveTakeDeleteAt(r))).map((r) => s(r.public_id)));
  const gtIds = giveTake.filter((r) => due(giveTakeDeleteAt(r)) || (s(r.kind) === 'offer' && dueAsks.has(s(r.ask_public_id)))).map((r) => s(r.gt_id));
  return { responseIds, gtIds };
}

const CSV_DANGER = /^[=+\-@\t\r]/;
/** One CSV cell, quoted, with spreadsheet formula injection neutralised. */
export function csvCell(value: unknown) {
  let text = String(value ?? '');
  if (CSV_DANGER.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}
export function toCsv(headers: string[], rows: Array<Record<string, unknown>>) {
  return [headers.map(csvCell).join(','), ...rows.map((row) => headers.map((h) => csvCell(row[h])).join(','))].join('\r\n') + '\r\n';
}

export function responsesCsv(form: Row, responses: Row[]) {
  const questions = parseQuestions(form);
  const headers = ['submitted_at', 'name', 'email', ...questions.map((q) => q.label), 'newsletter', 'email_confirmed_at', 'test'];
  const rows = responses.map((r) => {
    let answers: Array<{ id: string; value: unknown }> = [];
    try { answers = JSON.parse(s(r.answers_json) || '[]'); } catch { answers = []; }
    const out: Record<string, unknown> = { submitted_at: s(r.created_at), name: s(r.name), email: s(r.email), newsletter: s(r.newsletter), email_confirmed_at: s(r.email_confirmed_at), test: truthy(r.test) ? 'TEST' : '' };
    for (const q of questions) out[q.label] = answerText(answers.find((a) => a.id === q.id)?.value);
    return out;
  });
  return toCsv(headers, rows);
}

export const GIVE_TAKE_EXPORT_HEADERS = ['kind', 'status', 'created_at', 'name', 'email', 'words', 'public_words', 'help_kind', 'ask_public_id', 'public_id', 'reviewer', 'reviewed_by', 'reviewed_at', 'share_consent_at', 'newsletter', 'email_confirmed_at', 'introduced_at', 'intro_note', 'ended_at', 'test'];
export function giveTakeCsv(rows: Row[], kind: 'ask' | 'offer' | 'all') {
  const picked = rows.filter((r) => kind === 'all' || s(r.kind) === kind).map((r) => ({ ...r, test: truthy(r.test) ? 'TEST' : '' }));
  return toCsv(GIVE_TAKE_EXPORT_HEADERS, picked);
}

/**
 * Whether the board door returns TEST asks: on a Network OS branch preview always; on production
 * only when the secret-holding caller asks with ?include_test=1, which only a joinwestpeek.com
 * PREVIEW sends (its fake-entry run against production Network OS). The production site never asks,
 * so the public board never carries a TEST ask.
 */
export function boardIncludesTest(url: URL) {
  return isPreviewHost(url.hostname) || url.searchParams.get('include_test') === '1';
}

/** Network OS's own host decides whether TEST records are shown: only a branch preview shows them. */
export function isPreviewHost(hostname: string) {
  const host = hostname.toLowerCase();
  if (host === 'localhost' || host === '127.0.0.1') return true;
  const suffix = '.west-peek-network-os.pages.dev';
  return host.endsWith(suffix) && !host.slice(0, -suffix.length).includes('.');
}

// ------------------------------------------------------------ the member count (Scooter, 1 Dec 2026)

/** A whole word "test" in a name, company, address or answer: "Test Company", "TEST", "test@…". */
const TEST_WORD = /(^|[^a-z0-9])test([^a-z0-9]|$)/i;
export function hasTestMarker(...values: unknown[]) {
  return values.some((value) => TEST_WORD.test(s(value)));
}

/** Contact states that are not in the community any more. */
export const INACTIVE_CONTACT_STATUSES = ['archived', 'merged', 'deleted', 'removed', 'inactive'];

/**
 * One person in the network list the Join button counts: a real row (an id, and a name or an
 * address), not archived or merged, not a proof fixture (active or cleaned), and not a test entry
 * ("Test Company", "TEST" in the name, a test@ address).
 */
export function isCountedMember(row: Row) {
  if (!s(row.contact_id)) return false;
  if (!s(row.email) && !s(row.full_name)) return false;
  if (INACTIVE_CONTACT_STATUSES.includes(lower(row.status))) return false;
  if (truthy(row.proof_fixture) || lower(row.proof_status) === 'proof_cleaned') return false;
  if (hasTestMarker(row.full_name, row.company, row.email)) return false;
  return true;
}

/**
 * Latest physical row per id (matching functions/api/sheets/snapshot.ts), because `contacts` and
 * `intake_queue` are append-only ledgers: archiving a contact appends a newer `archived` row while
 * the older `active` row stays in the sheet.
 */
export function latestById<T extends Row>(rows: T[], idKey: string): T[] {
  const byId = new Map<string, { stamp: number; row: T }>();
  for (const row of rows) {
    const id = s(row[idKey]);
    if (!id) continue;
    const parsed = Date.parse(s(row.updated_at) || s(row.created_at));
    const stamp = Number.isFinite(parsed) ? parsed : 0;
    const current = byId.get(id);
    if (!current || stamp >= current.stamp) byId.set(id, { stamp, row });
  }
  return Array.from(byId.values(), (entry) => entry.row);
}

/**
 * "Join the other X community members ... Use the real number." The people in the network list:
 * latest state per contact_id (so an append-only archive is not still counted via its older active
 * row, and an updated email-less contact is not counted twice), one per email address, plus each
 * counted row that has no address. Never a name or an address leaves this function, only the number.
 */
export function memberCount(contacts: Row[]) {
  const emails = new Set<string>();
  let withoutEmail = 0;
  for (const row of latestById(contacts, 'contact_id')) {
    if (!isCountedMember(row)) continue;
    const email = lower(row.email);
    if (email) emails.add(email); else withoutEmail += 1;
  }
  return emails.size + withoutEmail;
}

// ------------------------------------------------- clearing named test entries (Scooter, 1 Dec 2026)

/**
 * "With the publish, clear every test entry: the TEST sign-up under my name from Saturday, and
 * Sunday's 'Test Company' entries (<address>). They should not be in the network list, Network OS or
 * any form answers."
 *
 * A target names WHO (an exact address, or a name the row's name contains) and WHEN (a window of at
 * most 14 days on the row's created_at). A row is cleared only when all three hold: it is that person,
 * it was made in that window, and it carries a test marker (the word "test" in its name, company,
 * address or words, or the TEST flag). A network-list row must also have been MADE by a website
 * form. Everything that is that person in that window but fails a rule is KEPT and reported, so a
 * real contact a test sign-up merely updated is never deleted.
 */
export type TestTarget = { email: string; name: string; from: string; to: string };
const MAX_TARGETS = 10;
const MAX_WINDOW_MS = 14 * 86400_000;

export function parseTestTargets(raw: unknown): { targets: TestTarget[]; errors: string[] } {
  const errors: string[] = [];
  const list = Array.isArray(raw) ? raw as Row[] : [];
  if (!list.length) errors.push('Name at least one target: { email or name, from, to }.');
  if (list.length > MAX_TARGETS) errors.push(`At most ${MAX_TARGETS} targets at a time.`);
  const targets: TestTarget[] = [];
  list.slice(0, MAX_TARGETS).forEach((t, i) => {
    const n = i + 1;
    const email = lower(t?.email);
    const name = lower(t?.name);
    if (!email && !name) errors.push(`Target ${n} needs an email or a name.`);
    if (email && !isEmail(email)) errors.push(`Target ${n} has an email that is not an address.`);
    if (!email && name && name.length < 3) errors.push(`Target ${n}'s name must be at least 3 letters.`);
    const from = Date.parse(s(t?.from));
    const to = Date.parse(s(t?.to));
    if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from) errors.push(`Target ${n} needs a from and a to date, the to after the from.`);
    else if (to - from > MAX_WINDOW_MS) errors.push(`Target ${n}'s window is longer than 14 days; name the days the test happened.`);
    if (!errors.length) targets.push({ email, name, from: new Date(from).toISOString(), to: new Date(to).toISOString() });
  });
  return { targets: errors.length ? [] : targets, errors };
}

type TabRows = { contacts: Row[]; intake_queue: Row[]; form_responses: Row[]; give_take: Row[] };
type Shape = { id: string; emails: string[]; name: string; markers: unknown[]; flagged: boolean; madeBySiteForm: boolean };
const SHAPES: Record<keyof TabRows, (r: Row) => Shape> = {
  contacts: (r) => ({ id: s(r.contact_id), emails: [lower(r.email)], name: lower(r.full_name), markers: [r.full_name, r.company, r.email, r.context_summary], flagged: false, madeBySiteForm: lower(r.created_by).startsWith('site_form:') }),
  intake_queue: (r) => ({ id: s(r.intake_id), emails: [lower(r.parsed_email), lower(r.source_user_email), lower(r.email_from)], name: lower(r.parsed_name), markers: [r.parsed_name, r.parsed_company, r.parsed_email, r.raw_text], flagged: false, madeBySiteForm: true }),
  form_responses: (r) => ({ id: s(r.response_id), emails: [lower(r.email)], name: lower(r.name), markers: [r.name, r.email, r.answers_json], flagged: truthy(r.test), madeBySiteForm: true }),
  give_take: (r) => ({ id: s(r.gt_id), emails: [lower(r.email)], name: lower(r.name), markers: [r.name, r.email, r.words], flagged: truthy(r.test), madeBySiteForm: true })
};

export type TestMatch = { tab: keyof TabRows; id: string; created_at: string; name: string; email: string };
export type TestKept = TestMatch & { why: string };

/** Mask an address for a report: a***@example.com. */
export function maskEmail(email: string) {
  const [local = '', domain = ''] = lower(email).split('@');
  return domain ? `${local.slice(0, 1)}***@${domain}` : '';
}

export function matchNamedTestEntries(tabs: TabRows, targets: TestTarget[], options: { includeFlagged?: boolean } = {}) {
  const clearByKey = new Map<string, TestMatch>();
  const keptByKey = new Map<string, TestKept>();
  for (const tab of Object.keys(SHAPES) as Array<keyof TabRows>) {
    for (const row of tabs[tab] || []) {
      const shape = SHAPES[tab](row);
      if (!shape.id) continue;
      const key = `${tab}:${shape.id}`;
      const report = { tab, id: shape.id, created_at: s(row.created_at), name: s(row.full_name || row.name || row.parsed_name).slice(0, 60), email: maskEmail(shape.emails.find(Boolean) || '') };
      if (options.includeFlagged && shape.flagged && (tab === 'form_responses' || tab === 'give_take')) { clearByKey.set(key, report); keptByKey.delete(key); continue; }
      const created = Date.parse(s(row.created_at));
      const updated = Date.parse(s(row.updated_at));
      const isPerson = (t: TestTarget) => (t.email && shape.emails.includes(t.email)) || (!t.email && t.name && shape.name.includes(t.name));
      const inWindow = (t: TestTarget, at: number) => Number.isFinite(at) && at >= Date.parse(t.from) && at < Date.parse(t.to);
      const people = targets.filter(isPerson);
      if (!people.length) continue;
      const made = people.find((t) => inWindow(t, created));
      if (!made) {
        if (people.some((t) => inWindow(t, updated)) && !clearByKey.has(key)) keptByKey.set(key, { ...report, why: 'made before the test days; a test may have updated it, so it is a real record and is kept' });
        continue;
      }
      if (!(shape.flagged || hasTestMarker(...shape.markers))) { if (!clearByKey.has(key)) keptByKey.set(key, { ...report, why: 'that person on the test days, but nothing marks it as a test, so it is kept' }); continue; }
      if (!shape.madeBySiteForm) { if (!clearByKey.has(key)) keptByKey.set(key, { ...report, why: 'a network-list row not made by a website form, so it is kept' }); continue; }
      clearByKey.set(key, report);
      keptByKey.delete(key);
    }
  }
  return { clear: Array.from(clearByKey.values()), kept: Array.from(keptByKey.values()) };
}

// ------------------------------------------- proving the 24- and 12-month deletions on the live sheet

/**
 * Scooter, 1 Dec 2026: run "the 24-month and 12-month deletions" in the end-to-end test on the live
 * systems. Nobody can wait 24 months, so the proof writes TEST records dated just past each line and
 * just short of it, runs the real retention rules on the real sheet, and checks what went and what
 * stayed. Every record is marked TEST and a proof fixture, and all of them are removed after.
 */
export function retentionProofRecords(nowIso: string, runId: string) {
  const now = Date.parse(nowIso);
  const day = 86400_000;
  const back = (months: number, extraDays: number) => new Date(Date.parse(addMonths(new Date(now).toISOString(), -months)) - extraDays * day).toISOString();
  const proof = { proof_run_id: runId, proof_test_id: runId, proof_fixture: 'true', proof_status: 'active', proof_created_at: nowIso };
  const id = (p: string) => `${p}_${runId.replace(/[^a-z0-9]/gi, '').slice(-16)}`;
  const form = (key: string, closedAt: string) => ({ form_id: id(`form_${key}`), created_at: closedAt, updated_at: nowIso, slug: `retention-proof-${key}-${runId.replace(/[^a-z0-9]/gi, '').slice(-8).toLowerCase()}`, title: 'TEST retention proof', intro: '', kind: 'standard', status: 'closed', questions_json: '[]', published_at: closedAt, closed_at: closedAt, created_by: 'retention-proof', updated_by: 'retention-proof', ...proof });
  const response = (key: string, formId: string) => ({ response_id: id(`resp_${key}`), created_at: nowIso, updated_at: nowIso, form_id: formId, form_slug: '', form_title: 'TEST retention proof', name: 'TEST retention proof', email: 'retention-proof@example.com', answers_json: '[]', newsletter: 'no', test: 'true', ...proof });
  const ask = (key: string, endedAt: string) => ({ gt_id: id(`gt_${key}`), created_at: endedAt, updated_at: nowIso, kind: 'ask', public_id: id(`pub_${key}`), status: 'declined', name: 'TEST retention proof', email: 'retention-proof@example.com', words: 'TEST retention proof', ended_at: endedAt, test: 'true', ...proof });
  const formDue = form('24m', back(24, 1));
  const formKept = form('23m', back(23, 0));
  const askDue = ask('12m', back(12, 1));
  const askKept = ask('11m', back(11, 0));
  const offerDue = { ...ask('12m_offer', back(12, 1)), kind: 'offer', public_id: '', ask_public_id: askDue.public_id, ended_at: '' };
  return {
    forms: [formDue, formKept],
    responses: [response('24m', formDue.form_id), response('23m', formKept.form_id)],
    giveTake: [askDue, offerDue, askKept],
    expectGone: { form_responses: [id('resp_24m')], give_take: [askDue.gt_id, offerDue.gt_id] },
    expectKept: { form_responses: [id('resp_23m')], give_take: [askKept.gt_id] }
  };
}

// ------------------------------------------- checking the fake-entry run Scooter asked for (1 Dec 2026)

/**
 * Scooter, 1 Dec 2026: "run the full end-to-end test with TEST entries on the live systems (review
 * queue, saving, the 6-digit code with a real email, export, the consent box, and the 24-month and
 * 12-month deletions) and send me the results". The deletions are proven by retentionProofRecords;
 * this reads what the fake-entry run (RUNBOOK) left on the sheet and checks each other part, using the
 * shipping rules (boardRows, giveTakeCsv, responsesCsv), never a copy of them. Only TEST rows made
 * since `sinceIso` count, and a proof fixture never does. No TEST rows at all is a failure, never a
 * pass. A detail line carries counts and ids only, never a name or an address.
 */
export const FIRM_INBOX_DOMAINS = ['westpeek.ventures', 'joinwestpeek.com', 'westpeekproductions.com'];
export type FakeEntryCheck = { check: string; pass: boolean; detail: string };

export function fakeEntryChecks(tabs: { forms: Row[]; form_responses: Row[]; give_take: Row[]; intake_queue: Row[] }, sinceIso: string): FakeEntryCheck[] {
  const since = Date.parse(sinceIso);
  const fresh = (r: Row) => truthy(r.test) && !truthy(r.proof_fixture) && Date.parse(s(r.created_at)) >= since;
  const answers = tabs.form_responses.filter(fresh);
  const gt = tabs.give_take.filter(fresh);
  const asks = gt.filter((r) => s(r.kind) === 'ask');
  const offers = gt.filter((r) => s(r.kind) === 'offer');
  const queued = new Set(tabs.intake_queue.map((r) => s(r.intake_id)).filter(Boolean));
  const confirmed = (r: Row) => Number.isFinite(Date.parse(s(r.email_confirmed_at)));
  const firmInbox = (r: Row) => FIRM_INBOX_DOMAINS.includes(lower(r.email).split('@')[1] || '');
  const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
  const checks: FakeEntryCheck[] = [];
  const add = (check: string, pass: boolean, detail: string) => checks.push({ check, pass, detail });

  add('saving: the TEST form answers are saved in Forms', answers.length >= 2,
    `${count(answers.length, 'TEST answer')} saved since ${sinceIso.slice(0, 10)} (the run sends two: box ticked and box left unticked)`);
  add('saving: the TEST asks and the TEST offer are saved in Give & Take', asks.length >= 2 && offers.length >= 1,
    `${count(asks.length, 'TEST ask')} and ${count(offers.length, 'TEST offer')} saved (the run sends two asks and one offer)`);
  const unqueued = [...answers, ...gt].filter((r) => !queued.has(s(r.intake_id)));
  add('review queue: every TEST answer, ask and offer is waiting in the Intake Queue', answers.length + gt.length > 0 && unqueued.length === 0,
    unqueued.length ? `${count(unqueued.length, 'entry', 'entries')} with no Intake Queue item: ${unqueued.map((r) => s(r.response_id || r.gt_id)).join(', ')}` : `${count(answers.length + gt.length, 'entry', 'entries')}, each with its Intake Queue item`);
  const reviewed = asks.filter((r) => ['approved', 'introduced'].includes(s(r.status)) && truthy(r.business_only_confirmed) && s(r.reviewed_by));
  add('review queue: a person approved the TEST asks with the business-only tick', asks.length > 0 && reviewed.length === asks.length,
    `${reviewed.length} of ${count(asks.length, 'TEST ask')} approved by a named reviewer with the business-only tick`);
  const shown = boardRows(tabs.give_take, true);
  const approved = asks.filter((r) => s(r.status) === 'approved');
  const onBoard = approved.filter((r) => shown.some((b) => b.id === s(r.public_id)));
  // A board entry carries the id, the approved words, the help kind and the date, nothing else; and
  // never the asker's address. (A name typed into the words is the reviewer's to edit out.)
  const leaks = shown.filter((b) => approved.some((r) => s(r.public_id) === b.id)
    && (Object.keys(b).sort().join() !== 'approved,ask,help,id' || approved.some((r) => s(r.public_id) === b.id && lower(r.email) && JSON.stringify(b).toLowerCase().includes(lower(r.email)))));
  add("board: an approved TEST ask is on the test board with its approved words and no name or email", onBoard.length > 0 && leaks.length === 0,
    onBoard.length ? `${count(onBoard.length, 'approved TEST ask')} on the test board${leaks.length ? `; ${count(leaks.length, 'carries', 'carry')} a name or address` : ', none carrying a name or address'}` : 'no TEST ask is approved and on the board (the run leaves one approved)');
  const liveTest = boardRows(tabs.give_take, false).filter((b) => tabs.give_take.some((r) => s(r.public_id) === b.id && truthy(r.test)));
  add('board: the production board shows no TEST ask', liveTest.length === 0, liveTest.length ? `${count(liveTest.length, 'TEST ask')} on the production board` : 'none');
  const introduced = asks.filter((r) => s(r.status) === 'introduced' && s(r.both_said_yes_at)
    && offers.some((o) => s(o.ask_public_id) === s(r.public_id) && s(o.status) === 'introduced' && s(o.both_said_yes_at)));
  add('introductions by hand: a TEST ask and its TEST offer were marked introduced only after both said yes', introduced.length > 0,
    `${count(introduced.length, 'TEST ask')} introduced with its offer, both yeses recorded`);
  const needCode = [...gt, ...answers.filter((r) => s(r.newsletter) === 'yes')];
  const noCode = needCode.filter((r) => !confirmed(r));
  const notFirm = needCode.filter((r) => !firmInbox(r));
  add('6-digit code: every TEST ask, offer and newsletter-ticked answer was confirmed by the email code, sent to a real firm inbox', needCode.length > 0 && noCode.length === 0 && notFirm.length === 0,
    `${needCode.length - noCode.length} of ${count(needCode.length, 'entry', 'entries')} confirmed by code${notFirm.length ? `; ${count(notFirm.length, 'used', 'used')} an address outside ${FIRM_INBOX_DOMAINS.join(', ')}` : `, every one to a ${FIRM_INBOX_DOMAINS.join(' / ')} inbox`}`);
  const unticked = answers.filter((r) => s(r.newsletter) === 'no');
  const ticked = answers.filter((r) => s(r.newsletter) === 'yes');
  add('consent box: a TEST answer with the box left unticked saved "no", and one with it ticked saved "yes"', unticked.length > 0 && ticked.length > 0,
    `${count(unticked.length, 'answer')} saved "no", ${count(ticked.length, 'answer')} saved "yes"`);
  const gtCsv = giveTakeCsv(tabs.give_take, 'all');
  const missingGt = gt.filter((r) => { const line = giveTakeCsv([r], 'all').split('\r\n')[1] || ''; return !line.includes('"TEST"') || !gtCsv.includes(line); });
  const formsById = new Map(tabs.forms.map((f) => [s(f.form_id), f]));
  const missingAnswers = answers.filter((r) => {
    const form = formsById.get(s(r.form_id));
    if (!form) return true;
    const line = responsesCsv(form, [r]).split('\r\n')[1] || '';
    return !line.includes('"TEST"') || !responsesCsv(form, tabs.form_responses.filter((x) => s(x.form_id) === s(r.form_id))).includes(line);
  });
  add('export: the asks-and-gives export and each form\'s answers export carry every TEST entry, marked TEST', gt.length > 0 && answers.length > 0 && missingGt.length === 0 && missingAnswers.length === 0,
    missingGt.length || missingAnswers.length ? `missing from the export: ${[...missingGt, ...missingAnswers].map((r) => s(r.gt_id || r.response_id)).join(', ')}` : `${count(gt.length + answers.length, 'TEST entry', 'TEST entries')} in the exports`);
  return checks;
}
