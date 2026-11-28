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
