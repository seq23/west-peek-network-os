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
import { fakeGoogle, loadFunctions, makeApp, playFakeEntryRun, sessionCookie, throwawayKey } from '../integration/community-harness.mjs';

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
  const google = fakeGoogle({ contacts: [HEAD.contacts, HEAD.contacts.map((h) => h === 'contact_id' ? 'contact_1' : h === 'email' ? 'existing@example.com' : h === 'full_name' ? 'Existing Person' : '')], intake_queue: [HEAD.intake_queue], provider_replay_guard: [HEAD.provider_replay_guard] });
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
  fr.at(-1)[fh.indexOf('closed_at')] = new Date(Date.now() - 25 * 31 * 86400_000).toISOString(); // the newest row of the form is the record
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

// ---------------------------------------------------------------- 6c. rows typed by hand have no id: each goes, or stays, by what it says itself
{
  world = freshWorld();
  await op('POST', '/api/forms', { title: 'Old Form', questions: [{ type: 'short', label: 'Q' }] });
  const form = (await op('GET', '/api/forms')).data.forms[0];
  await op('POST', '/api/forms/status', { form_id: form.form_id, action: 'publish' });
  await call('POST', '/api/intake/form-response', { submission_id: 'h1', form_slug: 'old-form', name: 'Olga', email: 'olga@example.com', answers: [{ id: 'q', value: 'x' }], newsletter: 'no' });
  await call('GET', '/api/give-take/board');
  await op('GET', '/api/give-take');
  const type = (name, row) => { const [headers] = world.google.state.tabs[name]; world.google.state.tabs[name].push(headers.map((h) => row[h] ?? '')); };
  const longAgo = new Date(Date.now() - 14 * 31 * 86400_000).toISOString();
  type('form_responses', { name: 'Typed and asked to be deleted', form_id: form.form_id, delete_requested_at: longAgo });
  type('form_responses', { name: 'Typed and still wanted', form_id: form.form_id });
  type('give_take', { name: 'Typed ask, long over', kind: 'ask', ended_at: longAgo });
  type('give_take', { name: 'Typed offer, still open', kind: 'offer' });
  type('give_take', { name: 'Typed ask, still open', kind: 'ask' });

  await fns.store.runRetention(world.env, { force: true });
  eq(rowsOf('form_responses').map((r) => r.name), ['Olga', 'Typed and still wanted'], 'a due typed answer goes; the typed answer that is not due stays');
  eq(rowsOf('give_take').map((r) => r.name), ['Typed offer, still open', 'Typed ask, still open'], 'a due typed ask goes; it takes no other blank row with it, offer or ask');
}

// ---------------------------------------------------------------- 6b. Scooter's 1 Dec asks: the member count, clearing named test entries, the retention proof
{
  world = freshWorld();
  const C = HEAD.contacts;
  const contact = (o) => C.map((h) => o[h] ?? '');
  const sat = '2026-11-28T18:00:00.000Z';
  const sun = '2026-11-29T19:00:00.000Z';
  world.google.state.tabs.contacts.push(
    contact({ contact_id: 'c_scooter_real', full_name: 'Scooter Taylor', email: 'scooter@westpeek.ventures', created_at: '2025-01-01T00:00:00.000Z', updated_at: sat, created_by: 'gmail_trigger', context_summary: 'Website form: test' }),
    contact({ contact_id: 'c_scooter_test', full_name: 'Scooter Taylor', email: 'scooter.test@example.com', company: 'TEST', created_at: sat, created_by: 'site_form:joinwestpeek.com:community_join_home' }),
    contact({ contact_id: 'c_scooter_manual', full_name: 'Scooter Test Manual', email: 'scooter.manual@example.com', created_at: sat, created_by: 'operator:sequoia@westpeek.ventures' }),
    contact({ contact_id: 'c_jade_1', full_name: 'Jade W', email: 'jade.fixture@example.com', company: 'Test Company', created_at: sun, created_by: 'site_form:joinwestpeek.com:community_join_home' }),
    contact({ contact_id: 'c_jade_2', full_name: 'Jade W', email: 'Jade.Fixture@example.com', company: 'Test Company', created_at: sun, created_by: 'site_form:joinwestpeek.com:give_and_take' }),
    contact({ contact_id: 'c_jade_untagged', full_name: 'Jade W', email: 'jade.fixture@example.com', company: 'Real Co', created_at: sun, created_by: 'site_form:joinwestpeek.com:community_join_home' }),
    contact({ contact_id: 'c_other', full_name: 'Other Member', email: 'Other@Example.com', created_at: '2026-01-01T00:00:00.000Z' }),
    contact({ contact_id: 'c_other_dupe', full_name: 'Other Member', email: 'other@example.com', created_at: '2026-02-01T00:00:00.000Z' }),
    contact({ contact_id: 'c_archived', full_name: 'Gone', email: 'gone@example.com', status: 'archived' }),
    contact({ contact_id: 'c_archived_append', full_name: 'Append Archived', email: 'append.archived@example.com', status: 'active', created_at: '2026-01-01T00:00:00.000Z', updated_at: '2026-01-01T00:00:00.000Z' }),
    contact({ contact_id: 'c_archived_append', full_name: 'Append Archived', email: 'append.archived@example.com', status: 'archived', created_at: '2026-01-01T00:00:00.000Z', updated_at: '2026-06-01T00:00:00.000Z' }),
    contact({ contact_id: 'c_proof', full_name: 'Proof', email: 'proof@example.com', proof_fixture: 'true' }),
    contact({ contact_id: 'c_proof_cleaned', full_name: 'Cleaned Proof', email: 'cleaned.proof@example.com', proof_status: 'proof_cleaned' }),
    contact({ contact_id: 'c_noemail', full_name: 'Phone Only', created_at: '2026-01-01T00:00:00.000Z', updated_at: '2026-01-01T00:00:00.000Z' }),
    contact({ contact_id: 'c_noemail', full_name: 'Phone Only', created_at: '2026-01-01T00:00:00.000Z', updated_at: '2026-03-01T00:00:00.000Z', context_summary: 'updated' })
  );
  // Counted: Existing Person, Scooter (real), Jade untagged, Other (once for two rows), Phone Only (once despite 2 ledger rows) = 5.
  // Excluded: c_archived, c_archived_append (older active row superseded by newer archived row), c_proof, c_proof_cleaned, test rows.
  const count = await call('GET', '/api/intake/member-count');
  eq([count.status, count.data.count], [200, 5], 'the member count collapses append-only contact history: one per active member, excluding append-archived, cleaned-proof and test rows');
  ok(!/@|Scooter|Jade/.test(count.text), 'the count door returns a number only, never a name or an address');
  eq((await call('GET', '/api/intake/member-count', undefined, { secret: false })).status, 401, 'the count door needs the shared secret');
  // A real homepage join clears the 60s member-count cache immediately on the same sheet id.
  const joined = await call('POST', '/api/intake/site-form', { submission_id: 'join_live_count_1', host: 'joinwestpeek.com', form: 'community_join_home', name: 'New Joiner', email: 'new@example.com', role: 'Student', college: 'Morehouse College', city: 'Atlanta' });
  eq([joined.status, joined.data.result], [200, 'created'], 'a homepage join creates a new member');
  eq((await call('GET', '/api/intake/member-count')).data.count, 6, 'a new homepage sign-up raises the live member count immediately without waiting for the 60s cache');
  // Network OS operator mutations (create, append-only archive/restore, intake convert) also refresh the count immediately.
  const added = await op('POST', '/api/contacts/create', { full_name: 'Added In OS', email: 'added.os@example.com' });
  eq(added.status, 200, 'operator adds a person in Network OS');
  eq((await call('GET', '/api/intake/member-count')).data.count, 7, 'adding a contact in Network OS raises the live count immediately');
  const archived = await op('POST', '/api/contacts/status', { contact_id: added.data.contact.contact_id, status: 'archived' });
  eq(archived.status, 200, 'operator archives the contact (append-only)');
  eq((await call('GET', '/api/intake/member-count')).data.count, 6, 'archiving a contact drops the live count immediately even though the older active row stays in the sheet');
  const restored = await op('POST', '/api/contacts/status', { contact_id: added.data.contact.contact_id, status: 'active' });
  eq(restored.status, 200, 'operator restores the contact');
  eq((await call('GET', '/api/intake/member-count')).data.count, 7, 'restoring the contact raises the live count immediately');
  const archivedBack = await op('POST', '/api/contacts/status', { contact_id: added.data.contact.contact_id, status: 'archived' });
  eq(archivedBack.status, 200, 're-archive keeps baseline count at 6');
  eq((await call('GET', '/api/intake/member-count')).data.count, 6, 'baseline member count returns to 6');
  const emptyList = await makeApp(fns, { ...world.env, GOOGLE_SHEET_ID: 'sheet_empty_list' });
  const savedContacts = world.google.state.tabs.contacts.splice(1);
  const empty = await emptyList(new Request('https://network.joinwestpeek.com/api/intake/member-count', { headers: { 'x-wp-network-os-intake-secret': SECRET } }));
  ok(empty.status === 503 && (await empty.json()).count === undefined, 'an empty network list gives no number (never "Join the other 0")');
  world.google.state.tabs.contacts.push(...savedContacts);
  world.google.state.fail = 503;
  world.env.GOOGLE_SHEET_ID = `${world.env.GOOGLE_SHEET_ID}_c`; world.app = makeApp(fns, world.env);
  const countDown = await call('GET', '/api/intake/member-count');
  ok(countDown.status === 503 && countDown.data.ok === false && countDown.data.count === undefined, 'Sheets down: no number, so the button keeps its plain label');
  world.google.state.fail = 0;

  // An append-only second row for a TEST contact is deduplicated in dry-run output and both rows are deleted on apply.
  world.google.state.tabs.contacts.push(
    contact({ contact_id: 'c_scooter_test', full_name: 'Scooter Taylor', email: 'scooter.test@example.com', company: 'TEST', created_at: sat, updated_at: sun, status: 'archived', created_by: 'site_form:joinwestpeek.com:community_join_home' })
  );
  // Converting a real form answer in Intake Queue also raises the live count immediately.
  await op('POST', '/api/forms', { title: 'Clear test', slug: 'clear-test', questions: [{ type: 'short', label: 'Note' }] });
  const cf = rowsOf('forms').find((f) => f.slug === 'clear-test');
  await op('POST', '/api/forms/status', { form_id: cf.form_id, action: 'publish' });
  await call('POST', '/api/intake/form-response', { submission_id: 'e2e_test_1', form_slug: 'clear-test', name: 'TEST Person', email: 'e2e@example.com', answers: [{ id: 'note', label: 'Note', value: 'hi' }], test: true });
  await call('POST', '/api/intake/form-response', { submission_id: 'jade_real', form_slug: 'clear-test', name: 'Jade W', email: 'jade.fixture@example.com', answers: [{ id: 'note', label: 'Note', value: 'real words' }] });
  const convResp = await call('POST', '/api/intake/form-response', { submission_id: 'convert_live_1', form_slug: 'clear-test', name: 'Converted Member', email: 'converted.member@example.com', answers: [{ id: 'note', label: 'Note', value: 'real' }] });
  eq((await call('GET', '/api/intake/member-count')).data.count, 6, 'warm count cache before intake convert (answer alone does not add a contact)');
  const converted = await op('POST', '/api/intake/review', { intake_id: convResp.data.intake_id, action: 'convert', relationship_owner: 'Scooter' });
  eq(converted.status, 200, 'converting an intake item adds the person to contacts');
  eq((await call('GET', '/api/intake/member-count')).data.count, 7, 'converting an intake item into a contact raises the live count immediately');
  await op('POST', '/api/contacts/status', { contact_id: converted.data.contact.contact_id, status: 'archived' });
  eq((await call('GET', '/api/intake/member-count')).data.count, 6, 'archiving converted contact returns baseline to 6');
  const targets = [
    { name: 'scooter', from: '2026-11-28T06:00:00.000Z', to: '2026-11-29T06:00:00.000Z' },
    { email: 'jade.fixture@example.com', from: '2026-11-29T06:00:00.000Z', to: '2026-11-30T06:00:00.000Z' }
  ];
  const before = JSON.stringify(world.google.state.tabs);
  const dry = await call('POST', '/api/intake/test-entries', { targets, include_flagged_test: true });
  eq(dry.status, 200, 'the clear door answers a dry run');
  eq(JSON.stringify(world.google.state.tabs), before, 'a dry run changes nothing');
  eq(dry.data.clear.filter((m) => m.tab === 'contacts').map((m) => m.id).sort(), ['c_jade_1', 'c_jade_2', 'c_scooter_test'], 'it picks his TEST sign-up and both Test Company rows, by address in any case');
  ok(dry.data.clear.some((m) => m.tab === 'form_responses') && dry.data.clear.filter((m) => m.tab === 'form_responses').length === 1, 'and the flagged TEST answer, not Jade\'s later real answer');
  const keptIds = dry.data.kept.map((k) => k.id);
  ok(keptIds.includes('c_scooter_real'), "Scooter's real contact, which a test only updated, is kept and reported");
  ok(keptIds.includes('c_scooter_manual'), 'a network-list row an operator made by hand is kept, even with "test" in it');
  ok(keptIds.includes('c_jade_untagged'), 'a row from that address on that day with nothing marking it a test is kept and reported');
  ok(!/jade\.fixture@/.test(dry.text) && /j\*\*\*@example\.com/.test(dry.text), 'the report masks addresses');
  eq((await call('POST', '/api/intake/test-entries', { targets, apply: true })).data.error_code, 'confirm_required', 'deleting needs the confirm words');
  eq((await call('POST', '/api/intake/test-entries', { targets: [{ name: 'scooter', from: '2026-11-01T00:00:00Z', to: '2026-11-30T00:00:00Z' }] })).status, 400, 'a window over 14 days is refused');
  eq((await call('POST', '/api/intake/test-entries', { targets: [{ name: 'al', from: sat, to: sun }] })).status, 400, 'a name under 3 letters is refused');
  eq((await call('POST', '/api/intake/test-entries', { targets }, { secret: false })).status, 401, 'the clear door needs the shared secret');
  eq((await call('GET', '/api/intake/member-count')).data.count, 6, 'warm the member-count cache before clearing test contacts');
  const done = await call('POST', '/api/intake/test-entries', { targets, include_flagged_test: true, apply: true, confirm: 'DELETE TEST ENTRIES' });
  ok(done.status === 200 && done.data.verified_gone === true, 'after deleting, a fresh read finds none of them');
  const callsBeforeRecount = world.google.state.calls.length;
  eq((await call('GET', '/api/intake/member-count')).data.count, 6, 'clearing test contacts clears the member-count cache too');
  ok(world.google.state.calls.length > callsBeforeRecount, 'the count re-read the sheet after test-entry clearing rather than serving a stale cache entry');
  const left = rowsOf('contacts').map((r) => r.contact_id);
  ok(!left.includes('c_scooter_test') && !left.includes('c_jade_1') && !left.includes('c_jade_2'), 'his TEST sign-up and the Test Company rows are out of the network list');
  ok(['c_scooter_real', 'c_jade_untagged', 'c_other', 'contact_1'].every((id) => left.includes(id)), 'every real contact is still there');
  ok(!rowsOf('form_responses').some((r) => r.email === 'e2e@example.com') && !rowsOf('intake_queue').some((r) => r.parsed_email === 'e2e@example.com'), 'the TEST answer and its review item are gone');
  ok(rowsOf('form_responses').some((r) => r.submission_id === 'jade_real') && rowsOf('intake_queue').some((r) => /real words/.test(r.raw_text)), "Jade's later real answer and its review item stay");

  // The retention proof on the sheet: TEST records either side of each line.
  const realResponses = rowsOf('form_responses').length;
  const proof = await call('POST', '/api/intake/retention-proof');
  eq(proof.status, 200, 'the retention proof passes on the sheet');
  eq(proof.data.checks.map((c) => c.pass), [true, true, true, true, true], 'past 24 months deleted, 23 kept; past 12 months deleted with its offer, 11 kept; nothing left behind');
  eq(rowsOf('form_responses').length, realResponses, 'real answers are untouched by the proof');
  ok(!rowsOf('forms').some((f) => /retention-proof/.test(f.slug)) && !rowsOf('give_take').some((g) => /retention proof/i.test(g.name)), 'no proof record is left in Forms or Give and Take');
  eq((await call('POST', '/api/intake/retention-proof', undefined, { secret: false })).status, 401, 'the proof door needs the shared secret');
  const plan = community.retentionProofRecords('2027-03-31T12:00:00.000Z', 'wpno-retention-1');
  const nowMs = Date.parse('2027-03-31T12:00:00.000Z');
  ok(Date.parse(community.responseDeleteAt(plan.responses[0], plan.forms[0])) <= nowMs, 'on the 31st, the 24-month record is past its date');
  ok(Date.parse(community.responseDeleteAt(plan.responses[1], plan.forms[1])) > nowMs, 'and the 23-month one is not');
  ok(Date.parse(community.giveTakeDeleteAt(plan.giveTake[0])) <= nowMs && Date.parse(community.giveTakeDeleteAt(plan.giveTake[2])) > nowMs, 'the 12- and 11-month asks fall either side of the line');
}

// ---------------------------------------------------------------- 6b. the fake-entry run's results (Scooter, 1 Dec 2026)
{
  // "run the full end-to-end test with TEST entries on the live systems (review queue, saving, the
  // 6-digit code with a real email, export, the consent box ...) and send me the results"
  const fresh = async (skip) => { world = freshWorld(); await playFakeEntryRun(world.app, { secret: SECRET, cookie, skip }); return call('GET', '/api/intake/fake-entry-check'); };
  const before = await fresh('');
  const tabsBefore = JSON.stringify(world.google.state.tabs);
  eq(before.status, 200, 'after a whole fake-entry run, the check passes');
  ok(before.data.ok === true && before.data.checks.length === 10 && before.data.checks.every((c) => c.pass), `all ten checks pass: ${JSON.stringify(before.data.checks.filter((c) => !c.pass))}`);
  ok(before.data.checks.some((c) => c.check.includes('Give & Take')) && rowsOf('intake_queue').some((r) => r.email_subject.includes('Give & Take')), 'Give & Take uses the ampersand in review-queue subjects and fake-entry results');
  eq(JSON.stringify(world.google.state.tabs), tabsBefore, 'the check is read only: the sheet is unchanged');
  ok(!/@westpeek\.ventures|TEST Asker|TEST Giver|TEST Fake Entry/.test(before.text), 'the results carry no name and no address');
  eq((await call('GET', '/api/intake/fake-entry-check', undefined, { secret: false })).status, 401, 'the check door needs the shared secret');
  eq((await call('GET', '/api/intake/fake-entry-check?since=2020-01-01')).status, 400, 'a since older than 14 days is refused, so an old run never stands in');
  eq((await call('GET', `/api/intake/fake-entry-check?since=${encodeURIComponent(new Date(Date.now() + 3600_000).toISOString())}`)).status, 400, 'a since in the future is refused');

  world = freshWorld();
  const empty = await call('GET', '/api/intake/fake-entry-check');
  ok(empty.status === 422 && empty.data.ok === false && empty.data.checks.filter((c) => c.pass).length === 1, 'no run at all fails every check but "no TEST ask on the production board"; nothing done never reads as clean');

  const failing = async (skip) => (await fresh(skip)).data.checks.filter((c) => !c.pass).map((c) => c.check.split(':')[0]);
  ok((await failing('unticked')).includes('consent box'), 'no unticked-box answer: the consent-box check fails');
  ok((await failing('ticked')).includes('consent box'), 'no ticked-box answer: the consent-box check fails');
  const noCode = await failing('code');
  ok(noCode.includes('6-digit code') && noCode.length === 1, `entries without the email code: only the code check fails (${noCode})`);
  const notApproved = await failing('approve');
  ok(['review queue', 'board', 'introductions by hand'].every((k) => notApproved.includes(k)), 'asks never approved: the review, board and introduction checks fail');
  ok((await failing('introduce')).includes('introductions by hand'), 'never introduced: the introduction check fails');

  world = freshWorld();
  await playFakeEntryRun(world.app, { secret: SECRET, cookie, inbox: 'someone@gmail.com' });
  const outside = (await call('GET', '/api/intake/fake-entry-check')).data.checks.find((c) => c.check.startsWith('6-digit code'));
  ok(!outside.pass && /outside/.test(outside.detail), 'a code sent to an address outside the firm inboxes fails: the test must reach a real inbox we read');

  world = freshWorld();
  await playFakeEntryRun(world.app, { secret: SECRET, cookie });
  const [h, ...rest] = world.google.state.tabs.intake_queue;
  world.google.state.tabs.intake_queue = [h, ...rest.slice(1)];
  const lost = (await call('GET', '/api/intake/fake-entry-check')).data.checks.find((c) => c.check.startsWith('review queue: every'));
  ok(!lost.pass && /no Intake Queue item/.test(lost.detail), 'an entry whose review item is missing fails the review-queue check');

  const R = (o) => ({ test: 'true', created_at: new Date().toISOString(), ...o });
  // Enough rows to pass "saving" if they counted: two proof-fixture answers, and two asks and an offer from before the run.
  const old = '2026-01-01T00:00:00.000Z';
  const pure = community.fakeEntryChecks({ forms: [], intake_queue: [],
    form_responses: [R({ response_id: 'r1', proof_fixture: 'true', newsletter: 'no' }), R({ response_id: 'r2', proof_fixture: 'true', newsletter: 'yes' })],
    give_take: [R({ gt_id: 'g1', kind: 'ask', created_at: old }), R({ gt_id: 'g2', kind: 'ask', created_at: old }), R({ gt_id: 'g3', kind: 'offer', created_at: old })] }, new Date(Date.now() - 86400_000).toISOString());
  ok(pure.find((c) => c.check.startsWith('saving: the TEST form')).pass === false && pure.find((c) => c.check.startsWith('saving: the TEST asks')).pass === false, 'a retention-proof fixture and a TEST row from before the run do not count');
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

// ---------------------------------------------------------------- row safety: rows move, answers drop, two partners act at once
{
  const isDelete = (method, path, body) => path === ':batchUpdate' && body.requests.some((r) => r.deleteDimension);
  const isAppend = (name) => (method, path) => path === `/values/${name}!A:A:append`;
  const isMarks = (method, path) => method === 'GET' && path === '';
  const state = () => world.google.state;
  const snapshot = () => JSON.stringify(state().tabs);
  const emails = (name) => rowsOf(name).map((r) => r.email).filter(Boolean).sort();
  const sheetRow = (name, record) => tab(name)[0].map((h) => record[h] ?? '');
  const remove = (email) => op('POST', '/api/community/admin', { action: 'remove_person', email, confirm: email });
  const answerFrom = (email, slug) => call('POST', '/api/intake/form-response', { submission_id: `rs_${email}`, form_slug: slug, name: email.split('@')[0], email, answers: [], newsletter: 'no' });
  const formRows = (id) => rowsOf('forms').filter((r) => r.form_id === id);
  const newest = (id) => formRows(id).sort((a, b) => Date.parse(a.updated_at) - Date.parse(b.updated_at)).at(-1);

  // A sheet that stores "true" as TRUE, two published forms, two guests with an answer each, one ask.
  async function scene() {
    world = freshWorld();
    state().coerce = true;
    const forms = [];
    for (const title of ['Supper one', 'Supper two']) {
      await op('POST', '/api/forms', { title, questions: [{ type: 'short', label: 'Company' }] });
      const made = (await op('GET', '/api/forms')).data.forms.find((f) => f.title === title);
      await op('POST', '/api/forms/status', { form_id: made.form_id, action: 'publish' });
      forms.push((await op('GET', '/api/forms')).data.forms.find((f) => f.title === title));
    }
    eq((await answerFrom('ada@example.com', forms[0].slug)).status, 200, 'row safety: the first guest answers');
    eq((await answerFrom('bea@example.com', forms[0].slug)).status, 200, 'row safety: the second guest answers');
    eq((await call('POST', '/api/intake/give-take', { submission_id: 'rs_ask', kind: 'ask', name: 'Cal', email: 'cal@example.com', words: 'An intro please', help_kind: 'introduction', newsletter: 'no', test: false })).status, 200, 'row safety: a third guest asks');
    return forms;
  }
  const stranger = () => sheetRow('form_responses', { response_id: 'resp_stranger', email: 'dee@example.com', created_at: new Date().toISOString() });

  // A row added above after the request began and before the delete read the tab: only the right rows go.
  await scene();
  state().hooks.push({ on: isMarks, before: () => tab('form_responses').splice(1, 0, stranger()) });
  let res = await remove('ada@example.com');
  eq([res.status, res.data.deleted.form_responses], [200, 1], 'a row added above before the read: the delete succeeds');
  eq(emails('form_responses'), ['bea@example.com', 'dee@example.com'], 'and only the asked-for guest is gone');

  // A row added above BETWEEN the read and the delete (the API deletes by position): said, never "done".
  await scene();
  state().hooks.push({ on: isDelete, before: () => tab('form_responses').splice(1, 0, stranger()) });
  res = await remove('ada@example.com');
  eq([res.status, res.data.ok, res.data.error_code], [503, false, 'SHEETS_UNCONFIRMED'], 'a row added mid-delete is reported as unconfirmed, not as success');
  ok(!/Nothing was (changed|deleted)/i.test(res.data.error), 'and it never says nothing changed');

  // The same, for a hand-typed row with no id at the end of the tab, shifted by a row added above it.
  await scene();
  tab('form_responses').push(sheetRow('form_responses', { email: 'eve@example.com', name: 'Eve' }));
  state().hooks.push({ on: isDelete, before: () => tab('form_responses').splice(tab('form_responses').length - 1, 0, stranger()) });
  res = await remove('eve@example.com');
  eq([res.status, res.data.error_code], [503, 'SHEETS_UNCONFIRMED'], 'a hand-typed last row shifted mid-delete is reported');
  res = await remove('eve@example.com');
  eq([res.status, emails('form_responses').includes('eve@example.com')], [200, false], 'the retry removes the guest');
  ok(tab('form_responses').every((row) => row.some((cell) => cell !== '')), 'rows are removed, never emptied: no blank row is left');

  // Two partners delete at once: the second to write is refused whole, and its retry is exact.
  await scene();
  let other;
  let afterOther;
  state().hooks.push({ on: isDelete, before: async () => { other = await remove('bea@example.com'); afterOther = snapshot(); } });
  res = await remove('ada@example.com');
  eq(other.status, 200, "the other partner's delete goes through");
  eq([res.status, res.data.error_code], [409, 'SHEETS_ROWS_MOVED'], 'the overlapping delete is refused');
  eq(snapshot(), afterOther, 'and it changed nothing');
  res = await remove('ada@example.com');
  eq([res.status, res.data.deleted.form_responses, emails('form_responses')], [200, 1, []], 'the retry deletes exactly the other guest');
  eq(emails('give_take'), ['cal@example.com'], "and the third guest's ask is untouched");

  // The sheet cannot be read: refused, nothing changed.
  await scene();
  let before = snapshot();
  state().hooks.push({ on: isMarks, after: () => new Response('{"error":"down"}', { status: 403 }) });
  res = await remove('ada@example.com');
  ok(res.status >= 500 && res.data.ok === false, 'an unreadable sheet refuses the delete');
  eq(snapshot(), before, 'and nothing is changed');

  // The delete happened but Google's answer was lost: "could not be confirmed", and a retry takes no second row.
  await scene();
  state().hooks.push({ on: isDelete, after: () => { throw new TypeError('connection reset'); } });
  res = await remove('ada@example.com');
  eq([res.status, res.data.error_code], [503, 'SHEETS_UNCONFIRMED'], 'a lost answer to a delete is unconfirmed');
  ok(!/Nothing was (changed|deleted)/i.test(res.data.error), 'it does not claim nothing changed');
  res = await remove('ada@example.com');
  eq([res.status, res.data.deleted.form_responses, emails('form_responses')], [200, 0, ['bea@example.com']], 'the retry deletes nothing more');

  // Blank ids name no row: other people's hand-typed rows with blank ids all stay.
  await scene();
  tab('form_responses').push(sheetRow('form_responses', { email: 'eve@example.com', name: 'Eve' }), sheetRow('form_responses', { email: 'fay@example.com', name: 'Fay' }));
  tab('intake_queue').push(sheetRow('intake_queue', { source: 'typed_by_hand', parsed_email: 'fay@example.com' }));
  const intakeBefore = rowsOf('intake_queue').length;
  res = await remove('eve@example.com');
  eq([res.status, res.data.deleted.form_responses, res.data.deleted.intake_queue], [200, 1, 0], 'one blank-id row goes');
  eq([emails('form_responses'), rowsOf('intake_queue').length], [['ada@example.com', 'bea@example.com', 'fay@example.com'], intakeBefore], "no other blank-id row goes with it");
  eq((await remove('')).status, 400, 'an empty address is refused');

  // Ids handed to the delete itself: a blank one names no row, so no hand-typed row without an id goes.
  await scene();
  await remove('nobody@example.com'); // creates the tabs the sheet lacks
  tab('form_responses').push(sheetRow('form_responses', { email: 'eve@example.com', name: 'Eve' }));
  tab('intake_queue').push(sheetRow('intake_queue', { source: 'typed_by_hand' }));
  before = snapshot();
  await fns.store.deleteRecords(world.env, { responseIds: [''], intakeIds: [' '], gtIds: [''] });
  eq(snapshot(), before, 'a blank chosen id deletes no row');

  // The delete marker is read BEFORE the rows: another delete landing right after our rows read refuses ours.
  await scene();
  await remove('nobody@example.com');
  state().hooks.push({ on: (method, path) => path === '/values:batchGet', after: async () => { other = await remove('ada@example.com'); afterOther = snapshot(); } });
  res = await remove('bea@example.com');
  eq([other.status, res.status, res.data.error_code], [200, 409, 'SHEETS_ROWS_MOVED'], 'rows that moved after the read are never deleted by position');
  eq(snapshot(), afterOther, 'and the refused delete changed nothing');

  // A header moved by hand: refused, nothing deleted.
  await scene();
  const head = tab('form_responses')[0];
  [head[1], head[2]] = [head[2], head[1]];
  before = snapshot();
  res = await remove('ada@example.com');
  ok(res.status >= 500 && res.data.ok === false, 'a moved header refuses the delete');
  // A tab the sheet did not have yet may be created (headers only); no row of an existing tab changes.
  const was = JSON.parse(before), is = JSON.parse(snapshot());
  for (const name of Object.keys(was)) eq(is[name], was[name], `and nothing is deleted on ${name}`);
  ok(Object.keys(is).every((name) => name in was || is[name].length === 1), 'a tab created on the way holds its headers only');

  // Several tabs go in one write: all of it or none.
  await scene();
  await remove('nobody@example.com'); // creates the tabs the sheet lacks, so the next write is the delete itself
  before = snapshot();
  state().failWrites = [500];
  res = await remove('ada@example.com');
  eq([res.status, res.data.error_code], [503, 'SHEETS_UNCONFIRMED'], 'a failed write is not reported as finished');
  eq(snapshot(), before, 'and no tab was half deleted');
  let writes = [];
  state().hooks.push({ on: (method, path, body) => { if (isDelete(method, path, body)) writes.push(body.requests.filter((r) => r.deleteDimension).length); return false; } });
  res = await remove('ada@example.com');
  eq([res.status, writes], [200, [2]], 'the answer and its Intake Queue item are removed by one request');

  // Publish, close, reopen: a row added above or removed mid-change never lands the change on another form.
  let forms = await scene();
  let one = JSON.stringify(newest(forms[0].form_id));
  state().hooks.push({ on: isAppend('forms'), before: () => tab('forms').splice(1, 0, sheetRow('forms', { form_id: 'form_stranger', title: 'Typed by hand', status: 'draft' })) });
  res = await op('POST', '/api/forms/status', { form_id: forms[1].form_id, action: 'close' });
  eq([res.status, newest(forms[1].form_id).status], [200, 'closed'], 'the status change lands on its own form');
  eq([JSON.stringify(newest(forms[0].form_id)), newest('form_stranger').status], [one, 'draft'], 'and on no other');
  state().hooks.push({ on: isAppend('forms'), before: () => { state().tabs.forms = tab('forms').filter((row) => !row.includes('form_stranger')); } });
  res = await op('POST', '/api/forms/status', { form_id: forms[1].form_id, action: 'reopen' });
  eq([res.status, newest(forms[1].form_id).status, JSON.stringify(newest(forms[0].form_id))], [200, 'open', one], 'a row removed above mid-change moves nothing');

  // Someone else changes, or deletes, the same form mid-change: refused, and our row is taken out.
  forms = await scene();
  let id = forms[1].form_id;
  state().hooks.push({ on: isAppend('forms'), before: () => tab('forms').push(sheetRow('forms', { ...newest(id), title: 'Renamed by the other partner', updated_at: new Date(Date.now() + 5000).toISOString() })) });
  res = await op('POST', '/api/forms/status', { form_id: id, action: 'close' });
  eq([res.status, res.data.error_code], [409, 'SHEETS_CHANGED_ELSEWHERE'], 'a change made meanwhile refuses ours');
  eq([newest(id).title, newest(id).status], ['Renamed by the other partner', 'open'], "and theirs stands");
  state().hooks.push({ on: isAppend('forms'), before: () => { state().tabs.forms = tab('forms').filter((row) => !row.includes(id)); } });
  res = await op('POST', '/api/forms/status', { form_id: id, action: 'close' });
  eq([res.status, res.data.error_code, formRows(id).length], [409, 'SHEETS_CHANGED_ELSEWHERE', 0], 'a form deleted meanwhile is not brought back');

  // Delete answers, and its answer lost.
  forms = await scene();
  state().hooks.push({ on: isAppend('form_responses'), after: () => { throw new TypeError('connection reset'); } });
  res = await op('POST', '/api/forms/responses', { form_id: forms[0].form_id, action: 'delete' });
  eq([res.status, res.data.error_code], [503, 'SHEETS_UNCONFIRMED'], 'a lost answer to a write is unconfirmed');
  ok(!/Nothing was changed/i.test(res.data.error), 'not "nothing was changed"');

  // Give and Take review, on a sheet that reads "true" back as TRUE.
  await scene();
  const asked = (await op('GET', '/api/give-take')).data.asks[0];
  res = await op('POST', '/api/give-take/review', { gt_id: asked.gt_id, action: 'approve', public_words: 'An intro please', business_only_confirmed: true });
  eq([res.status, res.data.ok], [200, true], 'approving reports success although the sheet rewrote "true"');
  eq((await call('GET', '/api/intake/give-take/board')).data.asks.length, 1, 'and the ask is on the board');
}

console.log(`COMMUNITY FORMS + GIVE AND TAKE OK ${checks} checks`);
