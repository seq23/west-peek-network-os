/**
 * Forms and Give and Take, end to end on the shipping code (Scooter, 28 Nov 2026).
 *
 * Runs every new door and screen API through the real middleware and handlers (transpiled by
 * tests/integration/community-harness.mjs) against an in-memory Google Sheet, and checks what a
 * person would see: a draft is not public, a published form is, answers reach form_responses AND
 * the Intake Queue but never contacts, closing keeps answers, the board carries approved words and
 * nothing else, names need both yeses, exports are formula-safe, retention deletes on its dates and
 * leaves contacts alone, TEST entries clear, and every failure answers in plain words.
 *
 * Registered as `test:community` in package.json, admitted in _validator_admission_register.json and
 * run at tier1 in _repo_validation_matrix.json (the CI gate). Exits non-zero on the first failure.
 */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { fakeGoogle, loadFunctions, makeApp, sessionCookie, throwawayKey } from '../integration/community-harness.mjs';

let checks = 0;
const ok = (c, m) => { assert.ok(c, m); checks += 1; };
const eq = (a, b, m) => { assert.deepEqual(a, b, m); checks += 1; };

const fns = await loadFunctions();
const { community } = fns;
// Fresh fakes on every run: never a real key, and never a literal the secret scan must allow.
const SECRET = randomBytes(24).toString('hex');
const SESSION = 'test-session-secret-0123456789abcdef';
const HEAD = Object.fromEntries(Object.entries((await import('../../_sheets_schema_contract.json', { with: { type: 'json' } })).default.tabs).map(([k, v]) => [k, v.headers]));

let worlds = 0;
function freshWorld() {
  // A sheet that predates Forms and Give and Take: it has contacts and intake_queue, not the new tabs.
  const google = fakeGoogle({ contacts: [HEAD.contacts, HEAD.contacts.map((h) => h === 'contact_id' ? 'contact_1' : h === 'email' ? 'existing@example.com' : h === 'full_name' ? 'Existing Person' : '')], intake_queue: [HEAD.intake_queue] });
  globalThis.fetch = google.fetch;
  const env = { WP_NETWORK_OS_INTAKE_SECRET: SECRET, APP_SESSION_SECRET: SESSION, ADMIN_EMAIL_ALLOWLIST: 'scooter@westpeek.ventures,sequoia@westpeek.ventures,info@westpeek.ventures', GOOGLE_SHEET_ID: `sheet_test_${++worlds}`, GOOGLE_SERVICE_ACCOUNT_EMAIL: 'sa@test.iam.gserviceaccount.com', GOOGLE_PRIVATE_KEY: KEY };
  return { google, env, app: makeApp(fns, env) };
}
const KEY = throwawayKey();
let world = freshWorld();
const cookie = await sessionCookie(fns, SESSION, 'scooter@westpeek.ventures');

async function call(method, path, body, opts = {}) {
  const headers = { accept: 'application/json' };
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (opts.secret !== false) headers['x-wp-network-os-intake-secret'] = opts.secret || SECRET;
  if (opts.signedIn) headers.cookie = cookie;
  const res = await world.app(new Request(`${opts.host || 'https://network.joinwestpeek.com'}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }));
  const text = await res.text();
  let data = null; try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, data, text, headers: res.headers };
}
const op = (method, path, body) => call(method, path, body, { signedIn: true, secret: false });
const tab = (name) => world.google.state.tabs[name] || [];
const rowsOf = (name) => { const [h = [], ...r] = tab(name); return r.map((row) => Object.fromEntries(h.map((k, i) => [k, row[i] ?? '']))); };

// ---------------------------------------------------------------- 1. the gates
{
  const noSecret = await call('GET', '/api/intake/forms/anything', undefined, { secret: false });
  eq(noSecret.status, 401, 'a door without the shared secret is refused 401');
  const wrong = await call('POST', '/api/intake/form-response', { submission_id: 'x' }, { secret: randomBytes(24).toString('hex') });
  eq(wrong.status, 401, 'a door with the wrong secret is refused 401');
  const unconfigured = await makeApp(fns, { ...world.env, WP_NETWORK_OS_INTAKE_SECRET: '' })(new Request('https://network.joinwestpeek.com/api/intake/give-take/board', { headers: { 'x-wp-network-os-intake-secret': SECRET } }));
  eq(unconfigured.status, 503, 'a door with no secret configured on this deployment refuses 503, never opens');
  for (const path of ['/api/forms', '/api/give-take', '/api/forms/export?form_id=x', '/api/give-take/export?kind=all', '/api/community/admin']) {
    const anon = await call('GET', path, undefined, { secret: SECRET });
    eq(anon.status, 401, `${path} needs a sign-in, even with the intake secret`);
  }
  const outsider = await world.app(new Request('https://network.joinwestpeek.com/api/give-take', { headers: { cookie: await sessionCookie(fns, SESSION, 'someone@else.com') } }));
  eq(outsider.status, 401, 'a signed session for an address not on the allowlist is refused');
  const forged = await world.app(new Request('https://network.joinwestpeek.com/api/give-take', { headers: { cookie: await sessionCookie(fns, 'not-the-secret-0123456789abcdef', 'scooter@westpeek.ventures') } }));
  eq(forged.status, 401, 'a session cookie signed with another secret is refused');
  const evil = await call('GET', '/api/intake/forms/x', undefined, { secret: SECRET });
  ok(evil.status !== 401, 'the doors stay reachable without a session (server to server)');
}

// ---------------------------------------------------------------- 2. Forms: create, draft, publish
world = freshWorld();
let form;
{
  ok(!tab('forms').length, 'the sheet starts without the forms tab');
  const empty = await op('GET', '/api/forms');
  eq(empty.status, 200, 'Forms loads on a sheet that predates it');
  eq(empty.data.forms, [], 'with no forms the list is empty (the screen shows its empty state)');
  eq(tab('forms')[0], HEAD.forms, 'the forms tab was created with exactly its contract headers');
  eq(tab('give_take')[0], HEAD.give_take, 'the give_take tab was created with exactly its contract headers');
  eq(tab('form_responses')[0], HEAD.form_responses, 'the form_responses tab was created with exactly its contract headers');
  eq(rowsOf('contacts').length, 1, 'creating the tabs touched no existing tab');

  const bad = await op('POST', '/api/forms', { title: '', questions: [{ type: 'mystery', label: 'x' }] });
  eq(bad.status, 400, 'a form with no title and an unknown question type is refused');
  ok(bad.data.errors.includes('Give the form a title.') && bad.data.errors.some((e) => /type this site cannot show/.test(e)), 'each problem is named in plain words');
  const reserved = await op('POST', '/api/forms', { title: 'Update', slug: 'update', questions: [{ type: 'short', label: 'Hi' }] });
  eq(reserved.status, 400, 'a form cannot take a page name the community site already serves');

  const created = await op('POST', '/api/forms', { title: 'Founder Dinner RSVP', intro: 'Tell us you are coming.', questions: [
    { type: 'short', label: 'Company', required: false },
    { type: 'choice', label: 'Which night?', required: true, options: ['Thursday', 'Friday'] },
    { type: 'checkboxes', label: 'Dietary needs', options: ['Vegetarian', 'Halal, please', 'None'] },
    { type: 'long', label: 'Anything else?' }
  ] });
  eq(created.status, 200, 'a valid form saves');
  const list = (await op('GET', '/api/forms')).data.forms;
  form = list[0];
  eq(form.status, 'draft', 'a new form is a draft');
  eq(form.slug, 'founder-dinner-rsvp', 'the page name is made from the title');
  eq(form.questions.map((q) => q.id), ['company', 'which_night', 'dietary_needs', 'anything_else'], 'question ids are made from the wording');
  eq((await call('GET', '/api/intake/forms/founder-dinner-rsvp')).status, 404, 'a draft is not served to joinwestpeek.com');

  const dupe = await op('POST', '/api/forms', { title: 'Founder Dinner RSVP', questions: [{ type: 'short', label: 'x' }] });
  eq(dupe.status, 400, 'a second form cannot take the same page name');

  const edited = await op('POST', '/api/forms', { form_id: form.form_id, expected_updated_at: form.updated_at, title: form.title, intro: form.intro, questions: [...form.questions, { type: 'email', label: 'Plus-one email' }] });
  eq(edited.status, 200, 'editing a draft saves');
  const stale = await op('POST', '/api/forms', { form_id: form.form_id, expected_updated_at: form.updated_at, title: 'Overwrite', questions: form.questions });
  eq(stale.status, 409, 'a save from a stale copy is refused, so two people cannot overwrite each other');

  const published = await op('POST', '/api/forms/status', { form_id: form.form_id, action: 'publish' });
  eq(published.data.status, 'open', 'publish opens the form');
  const served = await call('GET', '/api/intake/forms/founder-dinner-rsvp');
  eq(served.status, 200, 'a published form is served');
  eq(Object.keys(served.data.form).sort(), ['intro', 'kind', 'questions', 'slug', 'status', 'title', 'updated_at'], 'the served form carries exactly the FORM contract fields');
  eq(served.data.form.questions.length, 5, 'the edit shows on the served form with no build');
  eq(served.data.form.questions[1], { id: 'which_night', label: 'Which night?', help: '', type: 'choice', required: true, options: ['Thursday', 'Friday'] }, 'a question is served in the contract shape');
  ok(!JSON.stringify(served.data).includes('created_by') && !JSON.stringify(served.data).includes('@westpeek'), 'the served form carries no operator detail');
  eq((await op('POST', '/api/forms', { form_id: form.form_id, title: form.title, slug: 'renamed', questions: form.questions })).status, 400, 'a published form keeps its page name');
  eq((await op('POST', '/api/forms/status', { form_id: form.form_id, action: 'publish' })).status, 409, 'an open form cannot be published twice');
  form = (await op('GET', '/api/forms')).data.forms[0];
}

// ---------------------------------------------------------------- 3. answers: stored, queued for review, never contacts
let responseId;
{
  const contactsBefore = JSON.stringify(tab('contacts'));
  const answer = { submission_id: 'sub_answer_1', host: 'joinwestpeek.com', form_slug: 'founder-dinner-rsvp', form_updated_at: form.updated_at, name: 'Ada Founder', email: 'Ada@Example.com',
    answers: [{ id: 'company', value: 'Ada Labs' }, { id: 'which_night', value: 'Friday' }, { id: 'dietary_needs', value: ['Halal, please'] }, { id: 'anything_else', value: '=HYPERLINK("http://evil")' }],
    newsletter: 'yes', email_confirmed_at: '2026-11-28T12:00:00.000Z', test: false, submitted_at: '2026-11-28T12:00:01.000Z' };
  const sent = await call('POST', '/api/intake/form-response', answer);
  eq(sent.status, 200, 'a valid answer is accepted');
  responseId = sent.data.response_id;
  ok(/^resp_/.test(responseId), 'the door answers with the response id');
  const again = await call('POST', '/api/intake/form-response', answer);
  eq(again.data.response_id, responseId, 'a retry with the same submission id returns the same record');
  eq(rowsOf('form_responses').length, 1, 'a retry writes nothing new');
  const stored = rowsOf('form_responses')[0];
  eq(stored.email, 'ada@example.com', 'the email is stored lower-cased');
  eq(stored.newsletter, 'yes', 'the newsletter box is stored as its own column');
  eq(JSON.parse(stored.answers_json)[2].value, ['Halal, please'], 'a picked choice containing a comma survives whole');
  const intake = rowsOf('intake_queue');
  eq(intake.length, 1, 'the answer also lands in the Intake Queue');
  eq(intake[0].review_status, 'pending_human_review', 'the Intake Queue item waits for review');
  eq(intake[0].intake_id, stored.intake_id, 'the answer row points at its Intake Queue item');
  ok(intake[0].raw_text.includes('Which night?: Friday') && intake[0].raw_text.includes('Newsletter box: ticked'), 'the review item shows the answers and the newsletter choice');
  eq(JSON.stringify(tab('contacts')), contactsBefore, 'no contact is created or changed by a form answer');

  const refusals = [
    [{ ...answer, submission_id: 's2', answers: [{ id: 'which_night', value: 'Sunday' }] }, 400, 'choice_not_on_list', 'a choice that is not on the list'],
    [{ ...answer, submission_id: 's3', answers: [{ id: 'company', value: 'x' }] }, 400, 'missing_required_answer', 'a missing required answer'],
    [{ ...answer, submission_id: 's4', answers: [{ id: 'forged', value: 'x' }, { id: 'which_night', value: 'Friday' }] }, 400, 'unknown_question', 'a question the form does not have'],
    [{ ...answer, submission_id: 's5', email: 'not-an-email' }, 400, 'missing_name_or_email', 'a bad email'],
    [{ ...answer, submission_id: 's6', form_slug: 'no-such-form' }, 404, 'form_not_found', 'an unknown form'],
    [{ ...answer, submission_id: 's7', answers: [{ id: 'which_night', value: ['Friday', 'Thursday'] }] }, 400, 'invalid_answer', 'two answers to a pick-one question']
  ];
  for (const [payload, status, code, what] of refusals) {
    const r = await call('POST', '/api/intake/form-response', payload);
    eq([r.status, r.data.error_code], [status, code], `${what} is refused ${status} ${code}`);
  }
  eq(rowsOf('form_responses').length, 1, 'no refused answer was stored');

  await call('POST', '/api/intake/form-response', { ...answer, submission_id: 'sub_test_1', email: 'tester@example.com', name: 'TEST Person', test: true });
  const seen = (await op('GET', `/api/forms/responses?form_id=${form.form_id}`)).data.responses;
  eq(seen.length, 2, 'See answers lists every answer');
  eq(seen.filter((r) => r.test).length, 1, 'a TEST answer is marked TEST');

  const csv = await op('GET', `/api/forms/export?form_id=${form.form_id}`);
  eq(csv.headers.get('content-type'), 'text/csv; charset=utf-8', 'the export is a CSV');
  ok(csv.text.includes('"Which night?"') && csv.text.includes('"Halal, please"'), 'the export has a column per question, with the answers');
  ok(csv.text.includes(`"'=HYPERLINK`) && !csv.text.includes(',"=HYPERLINK'), 'a formula typed into an answer is neutralised in the export');

  eq((await op('POST', '/api/forms/status', { form_id: form.form_id, action: 'close' })).data.status, 'closed', 'Close closes the form');
  const closedServe = await call('GET', '/api/intake/forms/founder-dinner-rsvp');
  eq(closedServe.data.form.status, 'closed', 'a closed form is still served, as closed, so the page can say so');
  const late = await call('POST', '/api/intake/form-response', { ...answer, submission_id: 'sub_late' });
  eq([late.status, late.data.error_code], [410, 'form_closed'], 'a closed form refuses new answers 410 form_closed');
  eq((await op('GET', `/api/forms/responses?form_id=${form.form_id}`)).data.responses.length, 2, 'closing keeps every answer');
  const closedSummary = (await op('GET', '/api/forms')).data.forms[0];
  ok(closedSummary.next_delete_at.startsWith('2028-') || closedSummary.next_delete_at.startsWith('2029-'), 'a closed form shows when its answers are deleted (24 months on)');
  eq((await op('POST', '/api/forms/status', { form_id: form.form_id, action: 'reopen' })).data.status, 'open', 'a closed form can be reopened');
  eq((await op('GET', '/api/forms')).data.forms[0].next_delete_at, '', 'reopening stops the retention clock');
  await op('POST', '/api/forms/status', { form_id: form.form_id, action: 'close' });
}

// ---------------------------------------------------------------- 4. Update forms
{
  eq((await call('GET', '/api/intake/forms/current-update')).status, 404, 'with no open Update form, current-update is 404 (the site keeps its built page)');
  const t = community.updateTemplate();
  await op('POST', '/api/forms', t);
  const upd = (await op('GET', '/api/forms')).data.forms.find((f) => f.kind === 'update');
  eq(upd.questions.map((q) => q.label).slice(0, 3), ['Company or Project', 'Role or Title', 'City'], "the Update template copies today's questions word for word");
  const served = (await op('GET', '/api/forms')).data.update_template;
  eq(served, JSON.parse(JSON.stringify(t)), 'the Forms screen gets the Update template from the API, the one copy in community.ts');
  eq(t.questions.find((q) => q.id === 'introduction_requested').help, 'Who would help right now?', "the live page's hint on Introduction Requested is carried over");
  eq(t.questions.find((q) => q.id === 'workshop_topics').help, 'What would you want a workshop on?', "the live page's hint on Workshop Topics is carried over");
  ok(t.intro.startsWith('The Update is the lifeblood of West Peek'), "the introduction is the live page's own words");
  await op('POST', '/api/forms/status', { form_id: upd.form_id, action: 'publish' });
  const cur = await call('GET', '/api/intake/forms/current-update');
  eq([cur.status, cur.data.form.slug, cur.data.form.kind], [200, 'the-update', 'update'], 'the open Update form is served as current-update');
}

// ---------------------------------------------------------------- 5. Give and Take
let ask;
{
  const board0 = await call('GET', '/api/intake/give-take/board');
  eq(board0.data.asks, [], 'the board starts empty');
  const askPayload = { submission_id: 'gt_sub_1', host: 'joinwestpeek.com', kind: 'ask', name: 'Asha Asker', email: 'asha@example.com', words: 'Looking for an intro to a Memphis logistics operator. - Asha, 901-555-0100', help_kind: 'introduction', newsletter: 'no', email_confirmed_at: '2026-11-28T12:00:00.000Z', test: false };
  const made = await call('POST', '/api/intake/give-take', askPayload);
  eq(made.status, 200, 'an ask is accepted');
  ok(/^[A-Za-z0-9_-]{6,64}$/.test(made.data.id), 'the ask gets a public id the site accepts');
  eq((await call('POST', '/api/intake/give-take', askPayload)).data.id, made.data.id, 'a retried ask returns the same id');
  eq(rowsOf('give_take').length, 1, 'a retried ask writes nothing new');
  eq(rowsOf('give_take')[0].status, 'waiting', 'a new ask is waiting');
  eq(rowsOf('give_take')[0].reviewer, 'scooter@westpeek.ventures', 'Scooter reviews by default');
  eq(rowsOf('give_take')[0].help_kind, 'Introduction', 'the kind of help is stored in its canonical form');
  eq((await call('GET', '/api/intake/give-take/board')).data.asks, [], 'a waiting ask appears nowhere');
  ok(rowsOf('intake_queue').some((r) => r.source === 'give_and_take' && r.capture_type === 'give_take_ask'), 'the ask lands in the Intake Queue too');
  eq((await call('POST', '/api/intake/give-take', { ...askPayload, submission_id: 'gt_bad', help_kind: 'Money' })).data.error_code, 'invalid_help_kind', 'an unknown kind of help is refused');

  const offerTooSoon = await call('POST', '/api/intake/give-take', { submission_id: 'o0', kind: 'offer', ask_id: made.data.id, name: 'Gil', email: 'gil@example.com', words: 'I can help', share_consent_at: '2026-11-28T13:00:00Z' });
  eq([offerTooSoon.status, offerTooSoon.data.error_code], [404, 'ask_not_found'], 'an offer on an ask not yet approved is refused 404 ask_not_found');

  ask = (await op('GET', '/api/give-take')).data.asks[0];
  eq(ask.status, 'waiting', 'the screen shows the ask as waiting');
  eq(ask.name, 'Asha Asker', 'the reviewer sees who asked, in Network OS only');
  const noCheck = await op('POST', '/api/give-take/review', { gt_id: ask.gt_id, action: 'approve', public_words: 'x' });
  eq(noCheck.status, 400, 'approving without the business-only confirmation is refused');
  ok(/business only/.test(noCheck.data.error), 'and says why in plain words');
  const reassigned = await op('POST', '/api/give-take/review', { gt_id: ask.gt_id, action: 'reassign', reviewer: 'sequoia@westpeek.ventures' });
  eq(reassigned.status, 200, 'an ask can be reassigned to Sequoia');
  eq((await op('POST', '/api/give-take/review', { gt_id: ask.gt_id, action: 'reassign', reviewer: 'random@example.com' })).status, 400, 'an ask cannot be assigned to anyone else');
  ask = (await op('GET', '/api/give-take')).data.asks[0];
  eq(ask.reviewer, 'sequoia@westpeek.ventures', 'the new reviewer is saved and still there after a reload');
  const stale = await op('POST', '/api/give-take/review', { gt_id: ask.gt_id, expected_updated_at: '2000-01-01T00:00:00.000Z', action: 'decline' });
  eq(stale.status, 409, 'a decision from a stale screen is refused');
  const approved = await op('POST', '/api/give-take/review', { gt_id: ask.gt_id, expected_updated_at: ask.updated_at, action: 'approve', public_words: 'Looking for an intro to a Memphis logistics operator.', business_only_confirmed: true });
  eq(approved.data.status, 'approved', 'the reviewer approves it');
  const board = await call('GET', '/api/intake/give-take/board');
  eq(board.data.asks.length, 1, 'the approved ask is on the board');
  eq(Object.keys(board.data.asks[0]).sort(), ['approved', 'ask', 'help', 'id'], 'the board carries exactly id, ask, help and approved');
  eq(board.data.asks[0].ask, 'Looking for an intro to a Memphis logistics operator.', 'the board shows the reviewer-edited words, not the original');
  ok(!/Asha|asha@|901-555/.test(board.text), 'the board never carries the name, email or the phone number the reviewer removed');

  const offer = { submission_id: 'o1', host: 'joinwestpeek.com', kind: 'offer', ask_id: made.data.id, name: 'Gil Giver', email: 'gil@example.com', words: 'I know the COO of a Memphis 3PL.', help_kind: 'Introduction', share_consent_at: '2026-11-28T13:00:00Z', newsletter: 'yes', email_confirmed_at: '2026-11-28T13:00:00Z' };
  eq((await call('POST', '/api/intake/give-take', offer)).status, 200, 'an offer on an approved ask is accepted');
  eq((await call('POST', '/api/intake/give-take', { ...offer, submission_id: 'o2' })).data.error_code, 'already_offered', 'a second offer from the same giver is refused 409 already_offered');
  eq((await call('POST', '/api/intake/give-take', { ...offer, submission_id: 'o3', email: 'ASHA@example.com' })).data.error_code, 'own_ask', 'the asker cannot offer on their own ask (409 own_ask)');
  eq((await call('POST', '/api/intake/give-take', { ...offer, submission_id: 'o4', email: 'x@example.com', share_consent_at: '' })).data.error_code, 'missing_consent', 'an offer without consent to share is refused');
  ok(!/gil|Gil/.test((await call('GET', '/api/intake/give-take/board')).text), 'an offer never appears on the board');
  ask = (await op('GET', '/api/give-take')).data.asks[0];
  eq(ask.offers.length, 1, 'the offer is kept, private, next to its ask');
  eq(ask.offers[0].reviewer, 'sequoia@westpeek.ventures', 'the offer goes to the ask\'s reviewer');

  const noYes = await op('POST', '/api/give-take/review', { gt_id: ask.gt_id, action: 'introduce', offer_id: ask.offers[0].gt_id, both_said_yes: false });
  eq(noYes.status, 400, 'marking introduced without both yeses is refused');
  const intro = await op('POST', '/api/give-take/review', { gt_id: ask.gt_id, action: 'introduce', offer_id: ask.offers[0].gt_id, both_said_yes: true, intro_note: 'Intro sent by email 28 Nov' });
  eq([intro.data.status, intro.data.offer_status], ['introduced', 'introduced'], 'the ask and the offer are both marked introduced');
  eq((await call('GET', '/api/intake/give-take/board')).data.asks, [], 'an introduced ask leaves the board');
  ask = (await op('GET', '/api/give-take')).data.asks[0];
  ok(ask.delete_at.startsWith('2027-'), 'an ended ask shows its deletion date, 12 months on');

  // TEST asks: shown on a preview Network OS, never on production
  await call('POST', '/api/intake/give-take', { submission_id: 'gt_test', kind: 'ask', name: 'TEST', email: 'test-asker@example.com', words: 'TEST ask', test: true });
  const testAsk = (await op('GET', '/api/give-take')).data.asks.find((a) => a.test);
  await op('POST', '/api/give-take/review', { gt_id: testAsk.gt_id, action: 'approve', business_only_confirmed: true });
  eq((await call('GET', '/api/intake/give-take/board')).data.asks.length, 0, 'a TEST ask never shows on the production board');
  eq((await call('GET', '/api/intake/give-take/board', undefined, { host: 'https://work-wpc-e1d13d5c.west-peek-network-os.pages.dev' })).data.asks.length, 1, 'a TEST ask shows on a preview board, for the end-to-end test');
  eq((await call('GET', '/api/intake/give-take/board', undefined, { host: 'https://west-peek-network-os.pages.dev' })).data.asks.length, 0, 'the bare pages.dev alias is production, so no TEST asks there');
  // The fake-entry run after landing: a joinwestpeek.com PREVIEW asks production Network OS for TEST asks.
  const withTest = await call('GET', '/api/intake/give-take/board?include_test=1');
  eq(withTest.data.asks.map((a) => a.ask), ['TEST ask'], 'production returns the TEST ask only to a caller that asks with include_test=1 (a joinwestpeek.com preview)');
  ok(!/test-asker@|"TEST"/.test(withTest.text), 'and still carries no name or email');
  eq((await call('GET', '/api/intake/give-take/board?include_test=true')).data.asks.length, 0, 'only include_test=1 turns it on, nothing looser');
  eq((await call('GET', '/api/intake/give-take/board?include_test=1', undefined, { secret: false })).status, 401, 'include_test=1 without the shared secret is still refused');

  const exp = await op('GET', '/api/give-take/export?kind=all');
  ok(exp.text.includes('"ask"') && exp.text.includes('"offer"') && exp.text.includes('gil@example.com'), 'export of both carries asks and gives');
  const asksOnly = await op('GET', '/api/give-take/export?kind=ask');
  ok(!asksOnly.text.includes('gil@example.com'), 'exporting asks leaves the gives out');
  ok((await op('GET', '/api/give-take/export?kind=offer')).text.includes('gil@example.com'), 'exporting gives carries the gives');
  eq((await op('GET', '/api/give-take/export?kind=everything')).status, 400, 'an unknown export kind is refused');
}

// ---------------------------------------------------------------- 6. deleting: retention, Delete answers, TEST, a person
{
  const contactsBefore = JSON.stringify(tab('contacts'));
  const now = Date.now();
  const r0 = await op('POST', '/api/community/admin', { action: 'retention' });
  eq(r0.data.result.deleted, { form_responses: 0, give_take: 0, intake_queue: 0 }, 'today nothing is due, so nothing is deleted');

  const later = new Date(now + 13 * 31 * 86400_000).toISOString();
  const r1 = await fns.store.runRetention(world.env, { force: true, now: later });
  eq(r1.deleted.give_take, 2, '13 months after the introduction, the ask and its offer are deleted together');
  ok(rowsOf('give_take').every((r) => r.test === 'true'), 'only the still-open TEST ask remains');
  eq(rowsOf('form_responses').length, 2, 'form answers are not due yet (24 months)');
  const muchLater = new Date(now + 25 * 31 * 86400_000).toISOString();
  const r2 = await fns.store.runRetention(world.env, { force: true, now: muchLater });
  eq(r2.deleted.form_responses, 2, '24 months after the form closed, its answers are deleted');
  ok(!rowsOf('intake_queue').some((r) => r.source === 'site_form_answers'), 'their Intake Queue items go with them');
  eq(JSON.stringify(tab('contacts')), contactsBefore, 'retention never touches contacts ("Keep the person\'s contact")');

  // Delete answers with a 30-day undo, on the open Update form
  const upd = (await op('GET', '/api/forms')).data.forms.find((f) => f.kind === 'update');
  await call('POST', '/api/intake/form-response', { submission_id: 'u1', form_slug: 'the-update', name: 'Una', email: 'una@example.com', answers: [], newsletter: 'no' });
  eq((await op('POST', '/api/forms/responses', { form_id: upd.form_id, action: 'delete' })).data.changed, 1, 'Delete answers marks them');
  eq((await op('GET', '/api/forms')).data.forms.find((f) => f.kind === 'update').answers, 0, 'deleted answers are hidden at once');
  eq((await op('POST', '/api/forms/responses', { form_id: upd.form_id, action: 'undo' })).data.changed, 1, 'Undo brings them back');
  await op('POST', '/api/forms/responses', { form_id: upd.form_id, action: 'delete' });
  const r3 = await fns.store.runRetention(world.env, { force: true, now: new Date(now + 29 * 86400_000).toISOString() });
  eq(r3.deleted.form_responses, 0, 'within 30 days a deleted answer can still be undone');
  const r4 = await fns.store.runRetention(world.env, { force: true, now: new Date(now + 31 * 86400_000).toISOString() });
  eq(r4.deleted.form_responses, 1, 'after 30 days it is gone for good');

  // Clear TEST entries, and remove one person
  await call('POST', '/api/intake/form-response', { submission_id: 'u2', form_slug: 'the-update', name: 'Real', email: 'real@example.com', answers: [], newsletter: 'no' });
  await call('POST', '/api/intake/form-response', { submission_id: 'u3', form_slug: 'the-update', name: 'Fake', email: 'fake@example.com', answers: [], newsletter: 'no', test: true });
  const cleared = await op('POST', '/api/community/admin', { action: 'clear_test' });
  eq([cleared.data.deleted.form_responses, cleared.data.deleted.give_take], [1, 1], 'Clear TEST entries deletes the TEST answer and the TEST ask');
  eq(rowsOf('form_responses').map((r) => r.email), ['real@example.com'], 'and leaves the real answer alone');
  eq((await op('POST', '/api/community/admin', { action: 'remove_person', email: 'real@example.com', confirm: 'other@example.com' })).status, 400, 'removing a person needs the address typed twice');
  const removed = await op('POST', '/api/community/admin', { action: 'remove_person', email: 'REAL@example.com', confirm: 'real@example.com' });
  eq(removed.data.deleted.form_responses, 1, 'a person who asked to be removed has their answers deleted');
  eq(rowsOf('form_responses').length, 0, 'none of their answers remain');
  eq(JSON.stringify(tab('contacts')), contactsBefore, 'and their contact is left as it is');

  const access = await op('GET', '/api/community/admin');
  eq(access.data.sign_ins, ['scooter@westpeek.ventures', 'sequoia@westpeek.ventures', 'info@westpeek.ventures'], 'who can sign in is read from the allowlist');
  ok(access.data.sheet_shared_with.some((p) => p.who === 'sequoia@westpeek.ventures' && p.role === 'owner'), "who the sheet is shared with is read from Google Drive");
}

// ---------------------------------------------------------------- 6b. retention runs from the doors, with nobody opening Network OS
{
  world = freshWorld();
  await op('POST', '/api/forms', { title: 'Old Form', questions: [{ type: 'short', label: 'Q' }] });
  const old = (await op('GET', '/api/forms')).data.forms[0];
  await op('POST', '/api/forms/status', { form_id: old.form_id, action: 'publish' });
  await call('POST', '/api/intake/form-response', { submission_id: 'old1', form_slug: 'old-form', name: 'Olga', email: 'olga@example.com', answers: [{ id: 'q', value: 'x' }], newsletter: 'no' });
  await op('POST', '/api/forms/status', { form_id: old.form_id, action: 'close' });
  // Backdate the close 25 months, as if the form closed long ago; nobody opens Forms after that.
  const [fh, ...fr] = world.google.state.tabs.forms;
  fr[0][fh.indexOf('closed_at')] = new Date(Date.now() - 25 * 31 * 86400_000).toISOString();
  eq(rowsOf('form_responses').length, 1, 'the old answer is still there before any door is called');
  const contactsBefore = JSON.stringify(tab('contacts'));
  // Opening Forms above already ran this sheet's 6-hour check; the same sheet under a new id starts a
  // fresh clock, as a new server would, so the next run is the door's own.
  world.env.GOOGLE_SHEET_ID = `${world.env.GOOGLE_SHEET_ID}_later`;
  world.app = makeApp(fns, world.env);
  const page = await call('GET', '/api/intake/forms/old-form');
  eq(page.status, 200, 'the form page door answers as usual');
  eq(rowsOf('form_responses').length, 0, 'a joinwestpeek.com door call carried out the 24-month deletion, with nobody opening Network OS');
  ok(!rowsOf('intake_queue').some((r) => r.source === 'site_form_answers'), 'its Intake Queue item went with it');
  eq(JSON.stringify(tab('contacts')), contactsBefore, 'and contacts were not touched');
}

// ---------------------------------------------------------------- 7. outages and broken data
{
  world.google.state.fail = 503;
  const down = await op('GET', '/api/forms');
  eq(down.status, 503, 'Sheets down: Forms answers 503');
  ok(/Nothing was changed/.test(down.data.error) && !/at |Error:/.test(down.data.error), 'in plain words, with no stack');
  const doorDown = await call('POST', '/api/intake/form-response', { submission_id: 'down1', form_slug: 'the-update', name: 'A', email: 'a@example.com', answers: [] });
  eq(doorDown.status, 503, 'Sheets down: the answer door says 503, so the site tells the person to retry, never "thanks"');
  const share = await op('GET', '/api/community/admin');
  ok(share.data.sheet_shared_with === null && /Could not read/.test(share.data.sheet_sharing_error), 'Drive down: the sharing list says it could not be read, never an empty list');
  world.google.state.fail = 429;
  eq((await op('GET', '/api/give-take')).status, 429, 'Sheets quota: Give and Take answers 429 with a wait message');
  world.google.state.fail = 0;

  world = freshWorld();
  world.google.state.tabs.forms = [['form_id', 'title']];
  const mismatch = await op('GET', '/api/forms');
  eq(mismatch.status, 503, 'an existing forms tab with the wrong headers fails closed, never repaired silently');
  eq(world.google.state.tabs.forms[0], ['form_id', 'title'], 'and its header row is left untouched');
  const none = await makeApp(fns, { ...world.env, GOOGLE_SHEET_ID: '' })(new Request('https://network.joinwestpeek.com/api/forms', { headers: { cookie } }));
  eq((await none.json()).error_code, 'SHEETS_NOT_CONFIGURED', 'a deployment with no sheet says so, in words');
}

// ---------------------------------------------------------------- 8. the pure rules' edges
{
  eq(community.addMonths('2026-08-31T10:00:00.000Z', 6), '2027-02-28T10:00:00.000Z', '31 Aug + 6 months is the last day of February');
  eq(community.addMonths('2027-02-29T00:00:00.000Z', 12), '', 'an impossible date gives no deletion date (never deletes early)');
  eq(community.addMonths('2026-02-29', 1), '', 'a date that is not real is not a date');
  eq(community.addMonths('2027-08-31T00:00:00.000Z', 6), '2028-02-29T00:00:00.000Z', 'into a leap February');
  eq(community.addMonths('2026-03-08T07:30:00.000Z', 24), '2028-03-08T07:30:00.000Z', 'a US clock change does not move a UTC date');
  eq(community.responseDeleteAt({}, { status: 'open', closed_at: '' }), '', 'an answer to an open form has no deletion date');
  eq(community.giveTakeDeleteAt({ status: 'waiting' }), '', 'a waiting ask has no deletion date');
  eq(community.csvCell('+cmd'), `"'+cmd"`, 'a + formula is neutralised');
  eq(community.csvCell('say "hi"'), '"say ""hi"""', 'quotes are escaped');
  eq(community.nextFormStatus('closed', 'publish'), null, 'a closed form is reopened, not published');
  eq(community.isPreviewHost('evil.work.west-peek-network-os.pages.dev'), false, 'a nested host is not a preview');
  const many = community.validateFormInput({ title: 'Many', questions: Array.from({ length: 41 }, (_, i) => ({ type: 'short', label: `Q${i}` })) });
  ok(many.errors.some((e) => /up to 40/.test(e)), 'more than 40 questions is refused');
  const one = community.validateFormInput({ title: 'One', questions: [{ type: 'short', label: 'Email' }] });
  eq(one.form.questions[0].id, 'email_answer', 'a question worded like a built-in field gets an id that does not collide');
}

console.log(`COMMUNITY FORMS + GIVE AND TAKE OK ${checks} checks`);
