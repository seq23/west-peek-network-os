/**
 * The 2027 goal wall (Scooter, 24 Dec 2026), on the shipping middleware and handlers against an
 * in-memory Google Sheet: a submission creates or links a member and saves the goal, the public wall
 * never carries an email, TEST submissions never rewrite a real member, and a failed save is never ok.
 */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { fakeGoogle, loadFunctions, makeApp, sessionCookie, throwawayKey } from '../integration/community-harness.mjs';

let checks = 0;
const ok = (c, m) => { assert.ok(c, m); checks += 1; };
const eq = (a, b, m) => { assert.deepEqual(a, b, m); checks += 1; };

const fns = await loadFunctions();
const SECRET = randomBytes(24).toString('hex');
const SESSION = 'test-session-secret-0123456789abcdef';
const HEAD = Object.fromEntries(Object.entries((await import('../../_sheets_schema_contract.json', { with: { type: 'json' } })).default.tabs).map(([k, v]) => [k, v.headers]));
const KEY = throwawayKey();
const member = HEAD.contacts.map((h) => ({ contact_id: 'contact_1', email: 'existing@example.com', full_name: 'Existing Person', tags: 'Founder', context_summary: 'Met at a dinner' })[h] || '');

let worlds = 0;
function freshWorld() {
  const google = fakeGoogle({ contacts: [HEAD.contacts, member], intake_queue: [HEAD.intake_queue], provider_replay_guard: [HEAD.provider_replay_guard] });
  globalThis.fetch = google.fetch;
  const env = { WP_NETWORK_OS_INTAKE_SECRET: SECRET, APP_SESSION_SECRET: SESSION, ADMIN_EMAIL_ALLOWLIST: 'partner@example.com', GOOGLE_SHEET_ID: `goals_sheet_${++worlds}`, GOOGLE_SERVICE_ACCOUNT_EMAIL: 'sa@test.iam.gserviceaccount.com', GOOGLE_PRIVATE_KEY: KEY };
  return { google, env, app: makeApp(fns, env) };
}
let world = freshWorld();
const cookie = await sessionCookie(fns, SESSION, 'partner@example.com');

async function call(method, path, body, opts = {}) {
  const headers = { accept: 'application/json' };
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (opts.secret !== false) headers['x-wp-network-os-intake-secret'] = opts.secret || SECRET;
  if (opts.signedIn) headers.cookie = cookie;
  if (opts.signedIn) headers.origin = 'https://network.joinwestpeek.com';
  const res = await world.app(new Request(`https://network.joinwestpeek.com${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }));
  const text = await res.text();
  let data = null; try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, data, text };
}
const op = (method, path, body) => call(method, path, body, { signedIn: true, secret: false });
const rowsOf = (name) => { const [h = [], ...r] = world.google.state.tabs[name] || []; return r.map((row) => Object.fromEntries(h.map((k, i) => [k, row[i] ?? '']))); };
const contactByEmail = (email) => rowsOf('contacts').filter((r) => r.email === email);
let n = 0;
const submit = (over = {}, opts) => call('POST', '/api/intake/goals-2027', {
  submission_id: `sub_${++n}`, host: 'joinwestpeek.com', name: 'Jordan Guest', email: `guest${n}@example.com`, city: 'Brooklyn',
  describe: 'creative', goal: 'Finish my short film', wall_name: '', intro_opt_in: true, wall_status: 'shown', ...over
}, opts);
const wall = (query = '') => call('GET', `/api/intake/goals-2027${query}`);

// 1. The gates.
{
  eq((await submit({}, { secret: false })).status, 401, 'no shared secret: refused');
  eq((await submit({}, { secret: randomBytes(24).toString('hex') })).status, 401, 'wrong secret: refused');
  eq((await call('GET', '/api/intake/goals-2027', undefined, { secret: false })).status, 401, 'the wall read needs the secret too');
  eq((await call('GET', '/api/goals-2027', undefined, { secret: false })).status, 401, 'the view needs a sign-in');
  eq((await call('GET', '/api/goals-2027', undefined, { secret: SECRET })).status, 401, 'the site secret does not open the view');
  eq((await call('POST', '/api/goals-2027', { goal_id: 'x', wall_status: 'hidden' }, { secret: SECRET })).status, 401, 'the site secret cannot change the wall');
  // The view keeps its own lock: each handler refuses even if the middleware ever let the path through.
  for (const method of ['GET', 'POST']) {
    const request = new Request('https://network.joinwestpeek.com/api/goals-2027', { method });
    const direct = await fns.routes[`${method} /api/goals-2027`]({ request, env: world.env, params: {} });
    eq(direct.status, 401, `the view refuses on its own without a sign-in (${method})`);
  }
  eq(rowsOf('goals_2027').length, 0, 'nothing saved by a refused call');
}

// 2. A new guest becomes a member with the goal on the record; the tab is created.
{
  const res = await submit({ email: 'New.Guest@example.com' });
  eq([res.status, res.data.ok, res.data.result, res.data.wall_status], [200, true, 'created', 'shown'], 'saved as a new member');
  eq(res.data.card.label, 'A creative in Brooklyn', 'the wall label is the description, not the name');
  ok(!res.text.includes('example.com') && !res.text.includes('Jordan'), 'the answer carries no email or name');
  const [contact] = contactByEmail('new.guest@example.com');
  ok(contact && contact.full_name === 'Jordan Guest', 'the member record exists');
  ok(contact.context_summary.includes('goal_2027: Finish my short film'), 'the goal is on the record');
  ok(contact.context_summary.includes('open_to_intros: yes'), 'the introduction answer is on the record');
  ok(!contact.tags.includes('no-intros') && !contact.tags.includes('TEST'), 'an opted-in real guest carries no skip tag');
  const [row] = rowsOf('goals_2027');
  eq([row.contact_id, row.goal, row.intro_opt_in, row.test], [contact.contact_id, 'Finish my short film', 'yes', ''], 'the goal row links to the member');
}

// 3. The same submission twice saves once.
{
  const before = rowsOf('goals_2027').length;
  const first = await submit({ submission_id: 'retry_1', email: 'retry@example.com' });
  const again = await submit({ submission_id: 'retry_1', email: 'retry@example.com' });
  eq([again.data.ok, again.data.result, again.data.card.goal_id], [true, 'duplicate_ignored', first.data.card.goal_id], 'a retry returns the first card');
  eq(rowsOf('goals_2027').length, before + 1, 'one goal row');
  eq(contactByEmail('retry@example.com').length, 1, 'one member');
}

// 4. An existing member is linked, keeps what they had, and no-intros is not forced on them.
{
  const res = await submit({ email: 'existing@example.com', intro_opt_in: false, goal: 'Open a second studio' });
  eq(res.data.result, 'updated', 'linked to the existing member');
  eq(contactByEmail('existing@example.com').length, 1, 'no second record');
  const [contact] = contactByEmail('existing@example.com');
  ok(contact.tags.includes('Founder') && contact.context_summary.includes('Met at a dinner'), 'what was on the record stays');
  ok(contact.context_summary.includes('goal_2027: Open a second studio'), 'the goal is added');
  ok(!contact.tags.includes('no-intros'), 'an existing member keeps their introduction setting');
  eq(rowsOf('goals_2027').at(-1).contact_id, 'contact_1', 'the row links to them');
}

// 5. No yes to introductions: the NEW member is tagged so introductions skip them.
{
  await submit({ email: 'quiet@example.com', intro_opt_in: false });
  ok(contactByEmail('quiet@example.com')[0].tags.includes('no-intros'), 'no-intros on a new member who did not opt in');
}

// 6. A TEST submission: tagged TEST, hidden from the live wall, and never rewrites a real member.
{
  const count = (await wall()).data.count;
  const before = JSON.stringify(contactByEmail('existing@example.com')[0]);
  const real = await submit({ email: 'existing@example.com', test: true, goal: 'TEST goal on a real address' });
  eq([real.data.ok, real.data.result], [true, 'unchanged'], 'the real member is left alone');
  eq(JSON.stringify(contactByEmail('existing@example.com')[0]), before, 'not one cell changed');
  await submit({ email: 'tester@example.com', test: true, goal: 'TEST goal' });
  const tags = contactByEmail('tester@example.com')[0].tags;
  ok(tags.includes('TEST') && tags.includes('no-intros'), 'a TEST member is tagged and skipped by introductions');
  eq((await wall()).data.count, count, 'TEST entries are not counted on the live wall');
  ok(!(await wall()).text.includes('TEST goal'), 'TEST goals are not on the live wall');
  eq((await wall('?include_test=1')).data.count, count + 2, 'the preview asks for them');
}

// 7. The public wall: newest first, no names or emails, unscreened goals counted but not shown.
{
  const count = (await wall()).data.count;
  await submit({ goal: 'Unscreened words', wall_status: undefined });
  await submit({ goal: 'Unknown status words', wall_status: 'approved' });
  await submit({ goal: 'Newest shown goal', wall_name: 'Sam from Harlem', describe: 'astronaut' });
  eq(rowsOf('goals_2027').at(-1).wall_name, '', 'a name sent by an old copy of the page is not stored');
  // A name typed into the earlier wall-name box is still on its row: it must not reach the wall.
  const tab = world.google.state.tabs.goals_2027;
  tab.at(-1)[tab[0].indexOf('wall_name')] = 'Sam from Harlem';
  const res = await wall();
  eq(res.data.count, count + 3, 'held goals are counted');
  ok(!res.text.includes('Unscreened words') && !res.text.includes('Unknown status words'), 'only an explicit shown is public');
  eq([res.data.goals[0].goal, res.data.goals[0].label], ['Newest shown goal', 'A community member in Brooklyn'], 'newest first, role and city only');
  ok(!res.text.includes('Sam from Harlem'), 'no chosen name on the wall, not even an old one');
  eq(Object.keys(res.data.goals[0]).sort(), ['goal', 'goal_id', 'label', 'matched', 'open_to_intros'], 'a card is three fields');
  ok(!/@|Jordan Guest|contact_/.test(res.text), 'no email, name or contact id on the wall');
}

// 8. Partners see everyone and can take a goal off the wall or put it back.
{
  const list = await op('GET', '/api/goals-2027');
  eq(list.status, 200, 'signed in: the view opens');
  eq(list.data.goals.length, rowsOf('goals_2027').length, 'everyone who submitted is listed');
  ok(list.data.goals[0].goal === 'Newest shown goal' && list.data.goals[0].name && list.data.goals[0].email && list.data.goals[0].created_at, 'name, email, goal and time, newest first');
  const id = list.data.goals[0].goal_id;
  const count = (await wall()).data.count;
  eq((await op('POST', '/api/goals-2027', { goal_id: id, wall_status: 'hidden' })).status, 200, 'hide');
  const hidden = await wall();
  eq(hidden.data.count, count - 1, 'a hidden goal leaves the count');
  ok(!hidden.text.includes('Newest shown goal'), 'and the wall');
  await op('POST', '/api/goals-2027', { goal_id: id, wall_status: 'shown' });
  ok((await wall()).text.includes('Newest shown goal'), 'show puts it back');
  eq((await op('POST', '/api/goals-2027', { goal_id: 'goal_nope', wall_status: 'hidden' })).status, 404, 'an unknown goal is not found');
  eq((await op('POST', '/api/goals-2027', { goal_id: id, wall_status: 'deleted' })).status, 400, 'only show or hide');
}

// 9. Bad input saves nothing.
{
  const before = rowsOf('goals_2027').length;
  for (const [over, code] of [[{ name: ' ' }, 'missing_name'], [{ email: 'nope' }, 'invalid_email'], [{ city: '' }, 'missing_city'], [{ goal: '' }, 'missing_goal']]) {
    const res = await submit(over);
    eq([res.status, res.data.ok, res.data.error_code], [400, false, code], code);
  }
  eq((await submit({ submission_id: '' })).status, 400, 'no submission id: refused');
  eq(rowsOf('goals_2027').length, before, 'no row from bad input');
  const long = await submit({ goal: 'g'.repeat(500) });
  eq(long.data.card.goal.length, 180, 'the goal is cut to the field limit');
}

// 10. "Remove me" and "Clear TEST entries" take the goal rows with them.
{
  const signedIn = (body) => op('POST', '/api/community/admin', body);
  await submit({ email: 'leaver@example.com', goal: 'Remove me goal' });
  const removed = await signedIn({ action: 'remove_person', email: 'leaver@example.com', confirm: 'leaver@example.com' });
  eq(removed.status, 200, 'remove person answers 200');
  eq(removed.data.deleted.goals_2027, 1, 'the operator is told the goal was deleted');
  ok(!rowsOf('goals_2027').some((r) => r.email === 'leaver@example.com'), 'their goal row is gone');
  ok(rowsOf('goals_2027').some((r) => r.test), 'TEST rows exist before the clear');
  const cleared = await signedIn({ action: 'clear_test' });
  eq(cleared.status, 200, 'clear TEST answers 200');
  ok(!rowsOf('goals_2027').some((r) => r.test), 'TEST goal rows are gone');
  ok(rowsOf('goals_2027').length > 0, 'real goals stay');
}

// 11. The two new roles and the second opt-in (Scooter, 24 Dec 2026).
{
  world = freshWorld();
  eq((await submit({ describe: 'student', city: 'Baltimore' })).data.card.label, 'A student in Baltimore', 'student is a role');
  eq((await submit({ describe: 'investor', city: 'Minneapolis' })).data.card.label, 'An investor in Minneapolis', 'investor is a role');
  eq(rowsOf('goals_2027').map((r) => r.describe), ['student', 'investor'], 'the role is stored');
  eq(rowsOf('goals_2027_extras').length, 0, 'no extras row when the second box is not ticked');

  const helper = await submit({ email: 'helper@example.com', intro_opt_in: false, offer_help: true });
  eq(rowsOf('goals_2027_extras').map((r) => [r.goal_id, r.offer_help]), [[helper.data.card.goal_id, 'yes']], 'the offer to help is stored against the goal');
  const [contact] = contactByEmail('helper@example.com');
  ok(contact.context_summary.includes('offers_to_help: yes') && contact.context_summary.includes('open_to_intros: no'), 'both answers are on the record');
  ok(!contact.tags.includes('no-intros'), 'offering help is a yes to being introduced');

  const first = await submit({ submission_id: 'again_1', email: 'again@example.com' });
  await submit({ submission_id: 'again_1', email: 'again@example.com', offer_help: true });
  eq(rowsOf('goals_2027_extras').filter((r) => r.goal_id === first.data.card.goal_id).map((r) => r.offer_help), ['yes'], 'a retry records the offer the first write lost');
  await submit({ submission_id: 'again_1', email: 'again@example.com', offer_help: true });
  eq(rowsOf('goals_2027_extras').filter((r) => r.goal_id === first.data.card.goal_id).length, 1, 'never a second extras row');
}

// 12. "Tell us more": saved for partners, never on the wall, only by the guest who sent the goal.
{
  world = freshWorld();
  const saved = await submit({ submission_id: 'd_1', email: 'detail@example.com', offer_help: true });
  const tell = (over = {}) => call('POST', '/api/intake/goals-2027', { kind: 'details', submission_id: 'd_1', email: 'Detail@example.com', work: 'Howard University', linkedin: 'linkedin.com/in/jordan', instagram: '@jordan', website: 'jordan.example', ...over });
  eq((await tell({ email: 'someone.else@example.com' })).status, 404, 'another email cannot add to this goal');
  eq((await tell({ submission_id: 'd_nope' })).status, 404, 'an unknown submission cannot add');
  eq((await tell({ submission_id: saved.data.card.goal_id })).status, 404, 'the id the wall shows is not enough');
  eq((await tell({ work: ' ', linkedin: '', instagram: '', website: '' })).data.error_code, 'missing_details', 'nothing to save');
  eq((await call('POST', '/api/intake/goals-2027', { kind: 'details', submission_id: 'd_1' }, { secret: false })).status, 401, 'details need the shared secret');
  eq(rowsOf('goals_2027_extras').map((r) => r.work), [''], 'a refused call stores nothing');

  const done = await tell({ instagram: 'i'.repeat(200) });
  eq([done.status, done.data.ok, done.data.result], [200, true, 'details_saved'], 'saved');
  eq(rowsOf('goals_2027').length, 1, 'no second goal');
  const extras = rowsOf('goals_2027_extras');
  eq(extras.map((r) => [r.offer_help, r.work, r.linkedin, r.instagram.length, r.website]), [['yes', 'Howard University', 'linkedin.com/in/jordan', 60, 'jordan.example']], 'one row, the offer kept, long values cut');
  const [contact] = contactByEmail('detail@example.com');
  ok(['work_or_school: Howard University', 'linkedin: linkedin.com/in/jordan', 'personal_website: jordan.example'].every((part) => contact.context_summary.includes(part)), 'the details are on the member record');
  const [seen] = (await op('GET', '/api/goals-2027')).data.goals;
  eq([seen.offer_help, seen.work, seen.linkedin, seen.website], ['yes', 'Howard University', 'linkedin.com/in/jordan', 'jordan.example'], 'partners see them');
  const open = await wall();
  eq(Object.keys(open.data.goals[0]).sort(), ['goal', 'goal_id', 'label', 'matched', 'open_to_intros'], 'a wall card is three fields and two yes/no marks');
  ok(!/Howard|jordan|detail@/i.test(open.text), 'no detail on the public wall');

  // A TEST goal on a real member's address never writes details onto that member.
  await submit({ submission_id: 'd_2', email: 'existing@example.com', test: true });
  const before = JSON.stringify(contactByEmail('existing@example.com')[0]);
  eq((await tell({ submission_id: 'd_2', email: 'existing@example.com' })).status, 200, 'the TEST details are kept on the goal');
  eq(JSON.stringify(contactByEmail('existing@example.com')[0]), before, 'the real record is untouched');

  // Remove me and Clear TEST take the extras with the goal.
  await op('POST', '/api/community/admin', { action: 'clear_test' });
  eq(rowsOf('goals_2027_extras').length, 1, 'the TEST extras are gone, the real one stays');
  const removed = await op('POST', '/api/community/admin', { action: 'remove_person', email: 'detail@example.com', confirm: 'detail@example.com' });
  eq([removed.data.deleted.goals_2027_extras, rowsOf('goals_2027_extras').length], [1, 0], 'remove me takes the details too');
}

// 13. No automated introductions for anyone on the goal wall (Scooter, 25 Dec 2026).
{
  world = freshWorld();
  const person = (id, extra = {}) => HEAD.contacts.map((h) => ({ contact_id: id, email: `${id}@example.com`, full_name: id, status: 'active', priority: 'High', person_type: 'founder', context_summary: 'raising capital seed investor', ...extra })[h] || '');
  await submit({ email: 'wall@example.com', goal: 'raising capital seed investor' });
  world.google.state.tabs.contacts.push(person('friend'), person('other', { person_type: 'investor' }));
  const intro = (id, a, b) => ({ intro_id: id, status: 'drafted', person_a_id: a.contact_id, person_a_email: a.email, person_a_name: 'A', person_b_id: b.contact_id, person_b_email: b.email, person_b_name: 'B' });
  const wallMember = contactByEmail('wall@example.com')[0];
  ok(wallMember.tags.includes('nye-2027-goals') && !wallMember.tags.includes('no-intros'), 'an opted-in guest carries the wall tag and no other skip tag');
  const friend = { contact_id: 'friend', email: 'friend@example.com' };
  const headers = ['intro_id', 'status', 'person_a_id', 'person_a_email', 'person_a_name', 'person_b_id', 'person_b_email', 'person_b_name'];
  const rows = [intro('intro_wall', friend, wallMember), intro('intro_wall_a', { contact_id: 'external:wall@example.com', email: 'wall@example.com' }, friend)];
  const need = 'raising capital seed investor';
  world.google.state.tabs.introductions = [HEAD.introductions];
  const found = await op('POST', '/api/introductions/candidates', { subject: { contact_id: 'friend' }, need_text: need });
  const ids = found.data.candidates.map((c) => c.contact.contact_id);
  ok(ids.includes('other') && !ids.includes(wallMember.contact_id), 'a wall member is never suggested; other contacts are');
  world.google.state.tabs.introductions = [HEAD.introductions, ...rows.map((r) => HEAD.introductions.map((h) => r[h] || ''))];
  ok(headers.every((h) => HEAD.introductions.includes(h)), 'the fake intro rows use real columns');
  world.env.INTRO_SEND_GUARD = { idFromName: () => 'x', get: () => ({ fetch: async () => { throw new Error('a goal-wall intro reached the send guard'); } }) };

  for (const route of ['candidates', 'recommend']) {
    const res = await op('POST', `/api/introductions/${route}`, { mode: 'targeted', subject: { contact_id: wallMember.contact_id }, need_text: need });
    eq([res.status, res.data.error], [409, 'Introductions from the 2027 goal wall are sent by hand.'], `${route} refuses for a wall member`);
  }
  for (const route of ['draft', 'submit', 'send']) {
    for (const id of ['intro_wall', 'intro_wall_a']) {
      const res = await op('POST', `/api/introductions/${route}`, { intro_id: id });
      if (route === 'send' && res.data.error === 'This introduction is not ready to send.') continue;
      eq([res.status, res.data.error], [409, 'Introductions from the 2027 goal wall are sent by hand.'], `${route} refuses ${id}`);
    }
  }
  const approved = world.google.state.tabs.introductions.slice(1);
  approved.forEach((r) => { r[HEAD.introductions.indexOf('status')] = 'approved'; });
  for (const id of ['intro_wall', 'intro_wall_a']) {
    const res = await op('POST', '/api/introductions/send', { intro_id: id });
    eq([res.status, res.data.error], [409, 'Introductions from the 2027 goal wall are sent by hand.'], `an approved ${id} is never sent`);
  }

  // The weekly run: a second, untagged row with a wall member's address is the same person.
  world.google.state.tabs.introductions = [HEAD.introductions];
  world.google.state.tabs.contacts.push(person('twin', { email: 'Wall@Example.com', person_type: 'investor' }));
  const weekly = await op('POST', '/api/introductions/recommend', { mode: 'recommended' });
  const suggested = weekly.data.introductions.flatMap((r) => [r.person_a_id, r.person_b_id]);
  ok(suggested.includes('friend') && suggested.includes('other'), 'the weekly run still suggests other contacts');
  ok(!suggested.includes(wallMember.contact_id) && !suggested.includes('twin'), 'the weekly run never suggests a wall member or their untagged duplicate');
}

// 14. What would help, "I can help with that", approval, the owner's yes or not now, Matched and the wall's numbers.
{
  world = freshWorld();
  const door = (body) => call('POST', '/api/intake/goals-2027', body);
  await submit({ submission_id: 'own_1', email: 'owner@example.com', name: 'Olive Owner', goal: 'Open a bakery' });
  await submit({ submission_id: 'own_2', email: 'closed@example.com', name: 'Cleo Closed', goal: 'Write a book', intro_opt_in: false });
  await submit({ submission_id: 'own_3', email: 'held@example.com', name: 'Hal Held', goal: 'Held goal', wall_status: 'held' });
  const goalOf = (ref) => rowsOf('goals_2027').find((r) => r.submission_id === ref).goal_id;

  // What would help most: only the goal's own reference and email, written over, on the member record.
  const wants = (over = {}) => door({ kind: 'wants', submission_id: 'own_1', email: 'owner@example.com', wants: ['dinner', 'workshop', 'nonsense'], topic: 'Pricing bread', ...over });
  eq((await wants({ email: 'closed@example.com' })).status, 404, "another person's email cannot write on this goal");
  eq((await wants({ wants: [], topic: '' })).status, 400, 'nothing chosen is not saved');
  eq([(await wants()).data.ok, (await wants()).data.ok], [true, true], 'saved, and saved again');
  eq(rowsOf('goals_2027_wants').map((r) => [r.goal_id, r.wants, r.topic]), [[goalOf('own_1'), 'workshop,dinner', 'Pricing bread']], 'one row, known choices only');
  ok(contactByEmail('owner@example.com')[0].context_summary.includes('workshop_or_podcast_topic: Pricing bread'), 'the answers are on the person');
  const seen = (await op('GET', '/api/goals-2027')).data.goals.find((g) => g.name === 'Olive Owner');
  eq([seen.wants, seen.topic], [['A workshop on it', 'A dinner with the right people'], 'Pricing bread'], 'the partner sees them');

  // The wall says who can be helped, as a yes or no.
  const cards = (await wall()).data.goals;
  eq(cards.map((c) => [c.goal, c.open_to_intros]), [['Write a book', false], ['Open a bakery', true]], 'open to introductions, per card');

  const offer = (over = {}) => door({ kind: 'offer', submission_id: 'off_1', goal_id: goalOf('own_1'), ways: ['intro', 'advice'], note: 'I ran a bakery.', name: 'Harper Helper', email: 'harper@example.com', ...over });
  eq([(await offer({ goal_id: goalOf('own_2') })).status, (await offer({ goal_id: goalOf('own_3') })).status, (await offer({ goal_id: 'goal_nope' })).status], [409, 404, 404], 'not open, not shown, not there');
  eq((await offer({ note: 'write me at harper@example.com' })).data.error_code, 'contact_in_offer', 'no address in the words the owner will read');
  eq([(await offer({ ways: ['x'] })).status, (await offer({ email: 'nope' })).status, (await offer({ name: '' })).status], [400, 400, 400], 'a way, an email and a name are needed');
  eq((await offer()).data, { ok: true, result: 'offer_saved' }, 'saved');
  await offer();
  await offer({ submission_id: 'off_1b' });
  eq(rowsOf('goals_2027_offers').map((r) => r.status), ['pending'], 'one waiting offer, however often it is sent');
  eq([(await wall()).data.approved_offers, (await wall()).data.matches], [0, 0], 'a waiting offer is not counted');
  eq((await call('POST', '/api/goals-2027', { offer_id: 'x', action: 'approve' }, { secret: SECRET })).status, 401, 'the site secret cannot approve');

  const id = rowsOf('goals_2027_offers')[0].offer_id;
  const press = (action, offer_id = id) => op('POST', '/api/goals-2027', { offer_id, action });
  const mail = [];
  const claims = new Set();
  world.env.INTRO_SEND_GUARD = { idFromName: (n) => n, get: (name) => ({ fetch: async (req) => {
    const { action } = await req.json();
    if (action !== 'claim') return Response.json({ complete: true });
    if (claims.has(name)) return new Response('claimed', { status: 409 });
    claims.add(name);
    return Response.json({ claimed: true });
  } }) };
  world.env.TOKEN_ENCRYPTION_SECRET = 'test-token-secret-0123456789abcdef';
  const sealed = await fns.tokens.encryptTokenPayload(world.env, { access_token: 'ya29.test' });
  world.google.state.tabs.oauth_tokens = [HEAD.oauth_tokens, HEAD.oauth_tokens.map((h) => ({ token_id: 't1', provider: 'google', status: 'active', user_email: 'partner@example.com', scope: 'https://www.googleapis.com/auth/gmail.send', encrypted_payload: sealed.ciphertext, encryption_iv: sealed.iv })[h] || '')];
  const sheetFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    if (!String(input).includes('gmail.googleapis.com')) return sheetFetch(input, init);
    mail.push(Buffer.from(JSON.parse(init.body).raw, 'base64url').toString());
    return Response.json({ id: `m${mail.length}`, threadId: 't' });
  };

  eq((await press('send')).status, 409, 'nothing is sent before approval');
  eq((await press('matched')).status, 409, 'and nothing is matched');
  eq((await press('approve')).data.ok, true, 'approved');
  eq([mail.length, (await wall()).data.approved_offers], [0, 1], 'approving sends nothing and counts one');
  const before = (await op('GET', '/api/goals-2027')).data.offers[0];
  ok(before.preview.body.includes('I ran a bakery.') && !/@/.test(before.preview.body), 'the partner sees the message first');
  eq((await press('send')).data.ok, true, 'sent');
  eq(mail.length, 1, 'one message');
  const [head, ...rest] = mail[0].split('\r\n\r\n');
  const body = rest.join('\r\n\r\n');
  ok(head.includes('To: owner@example.com') && !head.includes('harper') && !/^(Cc|Bcc):/m.test(head), 'to the goal owner only');
  ok(!/@/.test(body) && !body.includes('Helper') && body.includes('Harper offered to:'), 'no address, first name only');
  const token = body.match(/https:\/\/joinwestpeek\.com\/nye\/reply#token=([\w-]{43})&answer=yes/)[1];
  ok(body.includes(`#token=${token}&answer=not_now`), 'both links');
  ok(!JSON.stringify(rowsOf('goals_2027_offers')).includes(token), 'only the token hash is stored');
  ok(!(await op('GET', '/api/goals-2027')).text.includes('reply_token_hash'), 'the view never carries the hash');
  eq([(await press('send')).status, (await press('decline')).status, mail.length], [409, 409, 1], 'never sent twice, not declined once sent');

  const reply = (over = {}) => door({ kind: 'reply', submission_id: 'r_1', token, answer: 'yes', ...over });
  eq((await reply({ token: 'a'.repeat(43) })).status, 404, 'a guessed token opens nothing');
  eq((await reply({ answer: 'maybe' })).status, 400, 'yes or not now only');
  eq((await press('matched')).status, 409, 'not matched before their yes');
  eq((await reply()).data.ok, true, 'their yes is saved');
  const again = await reply({ answer: 'not_now' });
  eq([again.status, again.data.error_code], [409, 'already_answered'], 'one answer');
  eq([(await wall()).data.matches, mail.length], [0, 1], 'a yes sends no introduction and is not yet a match');
  eq((await press('matched')).data.ok, true, 'matched by the partner');
  const after = await wall();
  eq([after.data.approved_offers, after.data.matches, after.data.goals.find((c) => c.goal === 'Open a bakery').matched], [1, 1, true], 'the wall shows the numbers and the mark');
  ok(!/@|Harper|Olive/.test(after.text), 'still no name or address on the wall');

  // A second helper: declined is silent; a TEST offer on a real goal is never sent to a real person.
  await offer({ submission_id: 'off_2', email: 'dee@example.com', name: 'Dee Decline' });
  const dee = rowsOf('goals_2027_offers').at(-1).offer_id;
  eq([(await press('decline', dee)).data.ok, mail.length], [true, 1], 'declined, nobody emailed');
  await offer({ submission_id: 'off_3', email: 'tess@example.com', name: 'TEST Tess', test: true });
  const tess = rowsOf('goals_2027_offers').at(-1).offer_id;
  await press('approve', tess);
  eq([(await press('send', tess)).status, mail.length], [409, 1], 'a TEST offer is not sent to a real goal owner');
  eq((await wall()).data.approved_offers, 1, 'and is not counted on the live wall');

  // The sheet fails after the one-use claim: nothing leaves, and the message says so.
  await offer({ submission_id: 'off_4', email: 'finn@example.com', name: 'Finn Fail' });
  const finn = rowsOf('goals_2027_offers').at(-1).offer_id;
  await press('approve', finn);
  const guard = world.env.INTRO_SEND_GUARD;
  world.env.INTRO_SEND_GUARD = { idFromName: (n) => n, get: () => ({ fetch: async () => { world.google.state.fail = 503; return Response.json({ claimed: true }); } }) };
  const failed = await press('send', finn);
  world.google.state.fail = 0;
  world.env.INTRO_SEND_GUARD = guard;
  eq([failed.status, failed.data.error.startsWith('Nothing was sent'), mail.length], [503, true, 1], 'a failed write before sending sends nothing and says so');
  await press('decline', finn);
  await op('POST', '/api/community/admin', { action: 'remove_person', email: 'finn@example.com', confirm: 'finn@example.com' });

  // Hidden goals leave the numbers; removal takes offers with them.
  await op('POST', '/api/community/admin', { action: 'clear_test' });
  eq(rowsOf('goals_2027_offers').length, 2, 'the TEST offer is cleared');
  await op('POST', '/api/community/admin', { action: 'remove_person', email: 'dee@example.com', confirm: 'dee@example.com' });
  eq(rowsOf('goals_2027_offers').map((r) => r.helper_email), ['harper@example.com'], "a helper's removal takes their offer");
  await op('POST', '/api/goals-2027', { goal_id: goalOf('own_1'), wall_status: 'hidden' });
  eq([(await wall()).data.approved_offers, (await wall()).data.matches], [0, 0], 'a hidden goal counts nothing');
  await op('POST', '/api/community/admin', { action: 'remove_person', email: 'owner@example.com', confirm: 'owner@example.com' });
  eq([rowsOf('goals_2027_offers').length, rowsOf('goals_2027_wants').length], [0, 0], 'remove me takes offers and answers');
  globalThis.fetch = sheetFetch;
}

// 14b. The role filter: a role's only goal stays on the wall however many newer goals other roles add.
{
  world = freshWorld();
  await submit({ describe: 'investor', goal: 'The only investor goal' });
  for (let i = 1; i <= 41; i += 1) await submit({ goal: `Creative goal ${i}` });
  const { data } = await wall();
  const goals = data.goals.map((g) => g.goal);
  eq(goals.filter((g) => g.startsWith('Creative goal')).length, 40, 'the newest 40 of a role');
  eq([goals[0], goals.at(-2), goals.at(-1)], ['Creative goal 41', 'Creative goal 2', 'The only investor goal'], 'newest first, and the older role is still there');
  eq(data.count, 42, 'the count is everyone');
}

// 15. The sheet is down: nothing answers ok.
{
  world = freshWorld();
  world.google.state.fail = 503;
  const post = await submit();
  ok(post.status >= 500 && post.data.ok === false, 'a failed save is not ok');
  const read = await wall();
  ok(read.status >= 500 && read.data.ok === false && read.data.count === undefined, 'a failed read is not a count of zero');
  const view = await op('GET', '/api/goals-2027');
  ok(view.status >= 500 && view.data.ok === false, 'the view says it could not load');
  eq((await call('PUT', '/api/intake/goals-2027', {})).status, 404, 'no other method is routed by the harness');
}

console.log(`goals-2027: ${checks} checks passed`);
