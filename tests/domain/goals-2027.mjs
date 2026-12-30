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
  const google = fakeGoogle({ contacts: [HEAD.contacts, member], intake_queue: [HEAD.intake_queue], provider_replay_guard: [HEAD.provider_replay_guard], goals_2027_actions: [HEAD.goals_2027_actions] });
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
// A side tab gains a newer row per change; the newest speaks for the goal.
const nowOf = (name) => [...new Map(rowsOf(name).map((r) => [r.goal_id, r])).values()];
// One per person: a change adds a newer row for the same contact_id.
const contactByEmail = (email) => [...new Map(rowsOf('contacts').filter((r) => r.email === email).map((r) => [r.contact_id, r])).values()];
const contactRows = (email) => rowsOf('contacts').filter((r) => r.email === email);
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
  const before = JSON.stringify(contactRows('existing@example.com'));
  const real = await submit({ email: 'existing@example.com', test: true, goal: 'TEST goal on a real address' });
  eq([real.data.ok, real.data.result], [true, 'unchanged'], 'the real member is left alone');
  eq(JSON.stringify(contactRows('existing@example.com')), before, 'not one cell changed');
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
  eq(Object.keys(res.data.goals[0]).sort(), ['goal', 'goal_id', 'label', 'matched', 'need', 'open_to_intros'], 'an open card: goal, role and city, and what they need');
  ok(!/@|Jordan Guest|contact_/.test(res.text), 'no email, name or contact id on the wall');
  // A row emptied by hand in the sheet is nobody: it is not counted in the public number.
  const emptied = tab[0].map(() => '');
  emptied[tab[0].indexOf('updated_at')] = new Date().toISOString();
  tab.push(emptied);
  eq((await wall()).data.count, count + 3, 'a row with no goal_id is not counted');
  tab.pop();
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
  const extras = nowOf('goals_2027_extras');
  eq(rowsOf('goals_2027_extras').map((r) => r.work), ['', 'Howard University'], 'a newer row is added; the first is not written over');
  eq(extras.map((r) => [r.offer_help, r.work, r.linkedin, r.instagram.length, r.website]), [['yes', 'Howard University', 'linkedin.com/in/jordan', 60, 'jordan.example']], 'one row, the offer kept, long values cut');
  const [contact] = contactByEmail('detail@example.com');
  ok(['work_or_school: Howard University', 'linkedin: linkedin.com/in/jordan', 'personal_website: jordan.example'].every((part) => contact.context_summary.includes(part)), 'the details are on the member record');
  const [seen] = (await op('GET', '/api/goals-2027')).data.goals;
  eq([seen.offer_help, seen.work, seen.linkedin, seen.website], ['yes', 'Howard University', 'linkedin.com/in/jordan', 'jordan.example'], 'partners see them');
  const open = await wall();
  eq(Object.keys(open.data.goals[0]).sort(), ['goal', 'goal_id', 'label', 'matched', 'need', 'open_to_intros'], 'a wall card is goal, label, need and two yes/no marks');
  ok(!/Howard|jordan|detail@/i.test(open.text), 'no detail on the public wall');

  // A TEST goal on a real member's address never writes details onto that member.
  await submit({ submission_id: 'd_2', email: 'existing@example.com', test: true });
  const before = JSON.stringify(contactRows('existing@example.com'));
  eq((await tell({ submission_id: 'd_2', email: 'existing@example.com' })).status, 200, 'the TEST details are kept on the goal');
  eq(JSON.stringify(contactRows('existing@example.com')), before, 'the real record is untouched');

  // Remove me and Clear TEST take the extras with the goal.
  await op('POST', '/api/community/admin', { action: 'clear_test' });
  eq(nowOf('goals_2027_extras').map((r) => r.work), ['Howard University'], 'the TEST extras are gone, the real one stays');
  const fetchSheet = world.google.fetch;
  globalThis.fetch = (input, init) => {
    if (String(input).endsWith(':batchUpdate') && JSON.parse(init.body).requests.some(
      (request) => request.deleteDimension?.range.sheetId === world.google.state.ids.goals_2027_extras
    )) {
      return Promise.resolve(new Response('{}', { status: 503 }));
    }
    return fetchSheet(input, init);
  };
  const removal = { action: 'remove_person', email: 'detail@example.com', confirm: 'detail@example.com' };
  try {
    eq((await op('POST', '/api/community/admin', removal)).status, 503, 'an extras deletion outage fails removal');
  } finally {
    globalThis.fetch = fetchSheet;
  }
  const removed = await op('POST', '/api/community/admin', removal);
  eq([removed.data.deleted.goals_2027_extras, rowsOf('goals_2027_extras').length], [2, 0], 'remove me takes the details too');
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
  world.google.state.tabs.introductions = [HEAD.introductions, ...rows.map((r) => HEAD.introductions.map((h) => r[h] || ''))];
  ok(headers.every((h) => HEAD.introductions.includes(h)), 'the fake intro rows use real columns');
  world.env.INTRO_SEND_GUARD = { idFromName: () => 'x', get: () => ({ fetch: async () => { throw new Error('a goal-wall intro reached the send guard'); } }) };

  const need = 'raising capital seed investor';
  const found = await op('POST', '/api/introductions/candidates', { subject: { contact_id: 'friend' }, need_text: need });
  const ids = found.data.candidates.map((c) => c.contact.contact_id);
  ok(ids.includes('other') && !ids.includes(wallMember.contact_id), 'a wall member is never suggested; other contacts are');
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

// 14. The tap-only answers, the one-tap "I can help with that", the flag and the partner's Matched mark.
{
  world = freshWorld();
  const door = (body) => call('POST', '/api/intake/goals-2027', body);
  await submit({ submission_id: 'own_1', email: 'owner@example.com', name: 'Olive Owner', goal: 'Open a bakery' });
  await submit({ submission_id: 'own_2', email: 'closed@example.com', name: 'Cleo Closed', goal: 'Write a book', intro_opt_in: false });
  await submit({ submission_id: 'own_3', email: 'held@example.com', name: 'Hal Held', goal: 'Held goal', wall_status: 'held' });
  await submit({ submission_id: 'help_1', email: 'harper@example.com', name: 'Harper Helper', goal: 'Run a marathon', offer_help: true });
  const goalOf = (ref) => rowsOf('goals_2027').find((r) => r.submission_id === ref).goal_id;
  let outbound = 0;
  const sheetFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    if (!/googleapis\.com/.test(String(input)) || String(input).includes('gmail')) outbound += 1;
    return sheetFetch(input, init);
  };

  // Step one: only the goal's own reference and email, written over, on the member record.
  const wants = (over = {}) => door({ kind: 'wants', submission_id: 'own_1', email: 'owner@example.com', wants: ['dinner', 'workshop', 'nonsense'], ways: [], ...over });
  eq((await wants({ email: 'closed@example.com' })).status, 404, "another person's email cannot write on this goal");
  eq((await wants({ wants: [], ways: ['nonsense'] })).status, 400, 'nothing chosen is not saved');
  eq([(await wants()).data.ok, (await wants()).data.ok], [true, true], 'saved, and saved again');
  eq((await door({ kind: 'wants', submission_id: 'help_1', email: 'harper@example.com', wants: [], ways: ['call', 'advice'] })).data.ok, true, 'how they could help is enough on its own');
  // Step two: the three newer questions sit with those answers, the older ones stay where they were.
  const details = await door({ kind: 'details', submission_id: 'own_1', email: 'owner@example.com', next_step: 'A first wholesale order', pain_point: '=HYPERLINK("x")', industry: 'Food', work: 'Howard' });
  eq(details.data.ok, true, 'the second step saves');
  eq((await door({ kind: 'details', submission_id: 'own_1', email: 'owner@example.com', industry: 'Bakery' })).data.ok, true, 'one question alone saves');
  const [row] = nowOf('goals_2027_wants').filter((r) => r.goal_id === goalOf('own_1'));
  eq([row.wants, row.ways, row.next_step, row.industry], ['workshop,dinner', '', 'A first wholesale order', 'Bakery'], 'one row, known choices only, nothing wiped');
  eq(nowOf('goals_2027_wants').length, 2, 'one set of answers per goal');
  eq(rowsOf('goals_2027_wants').length, 4, 'each change adds a row, the same answers sent twice do not');
  ok(row.pain_point.startsWith("'="), 'a formula typed into an answer is stored as words');
  const [person] = contactByEmail('owner@example.com');
  ok(person.context_summary.includes('next_step: A first wholesale order') && person.context_summary.includes('industry: '), 'the answers are on the person');
  const seen = (await op('GET', '/api/goals-2027')).data.goals.find((g) => g.name === 'Olive Owner');
  eq([seen.wants, seen.next_step, seen.industry, seen.work], [['A workshop on it', 'A dinner with the right people'], 'A first wholesale order', 'Bakery', 'Howard'], 'the partner sees them');

  // One tap: no name, email or ways are taken from the caller.
  const offer = (over = {}) => door({ kind: 'offer', submission_id: 'offer_1', goal_id: goalOf('own_1'), ref: 'help_1', email: 'Harper@example.com', name: 'Forged Name', ways: ['intro'], ...over });
  eq((await offer({ ref: 'nope' })).data.error_code, 'helper_not_found', 'an unknown reference offers nothing');
  eq((await offer({ email: 'owner@example.com' })).data.error_code, 'helper_not_found', 'a reference with another email offers nothing');
  eq((await offer({ ref: goalOf('help_1') })).status, 404, 'the id the wall shows is not a reference');
  eq((await offer({ goal_id: goalOf('own_3') })).data.error_code, 'goal_not_found', 'a goal off the wall takes none');
  eq((await offer({ goal_id: goalOf('help_1') })).data.error_code, 'not_open', 'nobody offers on their own goal');
  eq(rowsOf('goals_2027_help_offers').length, 0, 'a refused tap stores nothing');
  eq([(await offer()).data.result, (await offer()).data.result, (await offer({ submission_id: 'offer_2' })).data.result], ['offer_saved', 'duplicate_ignored', 'duplicate_ignored'], 'one offer, however often it is tapped');
  const [flag] = rowsOf('goals_2027_help_offers');
  eq([flag.helper_name, flag.helper_email, flag.how_they_can_help, flag.goal_owner_name, flag.goal, flag.matched], ['Harper Helper', 'harper@example.com', 'Share their experience on a call, Offer advice', 'Olive Owner', 'Open a bakery', ''], 'the goals sheet row says who, their email, the goal and how');

  const list = async () => (await op('GET', '/api/goals-2027')).data.offers;
  const [shown] = await list();
  eq([shown.helper_email, shown.owner_email, shown.goal, shown.ways.length, shown.matched], ['harper@example.com', 'owner@example.com', 'Open a bakery', 2, false], 'the screen shows it flagged');
  const read = await wall();
  eq(read.data.helping, true, 'the wall says it can save offers');
  eq([read.data.approved_offers, read.data.matches], [undefined, undefined], 'no totals');
  ok(!/@|Harper|Olive/.test(read.text) && read.data.goals.every((g) => g.matched === false), 'an offer puts no name, address or mark on the wall');

  // Matched is the partner's own mark, with an undo.
  const mark = (matched, offer_id = shown.offer_id) => op('POST', '/api/goals-2027', { offer_id, matched });
  eq((await call('POST', '/api/goals-2027', { offer_id: shown.offer_id, matched: true }, { secret: SECRET })).status, 401, 'the site secret cannot mark');
  eq((await mark('yes')).status, 400, 'a mark is true or false');
  eq((await mark(true, 'offer_nope')).status, 404, 'an unknown offer');
  const cardOf = async () => (await wall()).data.goals.find((g) => g.goal_id === goalOf('own_1')).matched;
  eq([(await mark(true)).data.ok, await cardOf()], [true, true], 'marked, and the card says so');
  const heldRows = JSON.stringify(rowsOf('goals_2027_help_offers'));
  eq([(await list())[0].matched, rowsOf('goals_2027_actions').at(-1).by], [true, 'partner@example.com'], 'who marked it is kept');
  eq([(await mark(false)).data.ok, await cardOf()], [true, false], 'undone');
  eq(JSON.stringify(rowsOf('goals_2027_help_offers')), heldRows, 'no offer row is written over by the mark or the undo');
  eq((await list())[0].matched, false, 'the partners list shows it undone');
  // The newest line wins whatever order the tab is in.
  const [headRow, ...lines] = world.google.state.tabs.goals_2027_actions;
  world.google.state.tabs.goals_2027_actions.splice(0, Infinity, headRow, ...lines.reverse());
  eq(await cardOf(), false, 'a sorted actions tab reads the same');
  // Typed straight into the sheet counts too, for an offer no partner has pressed a button on.
  const tab = world.google.state.tabs.goals_2027_help_offers;
  world.google.state.tabs.goals_2027_actions.splice(1);
  tab[1][tab[0].indexOf('matched')] = 'Yes';
  eq(await cardOf(), true, 'a yes typed in the sheet marks the card');
  eq(outbound, 0, 'no email and no other outside call from any of it');
  globalThis.fetch = sheetFetch;

  // A TEST offer is cleared; a removed person takes their answers and offers, as helper or as owner.
  await submit({ submission_id: 'help_2', email: 'dee@example.com', name: 'Dee Helper', goal: 'Learn to sail', offer_help: true });
  eq((await offer({ submission_id: 'offer_3', ref: 'help_2', email: 'dee@example.com' })).data.ok, true, 'a second helper');
  eq((await offer({ submission_id: 'offer_4', goal_id: goalOf('help_1'), ref: 'help_2', email: 'dee@example.com', test: true })).data.error_code, undefined, 'a TEST offer is saved');
  await op('POST', '/api/community/admin', { action: 'clear_test' });
  eq(rowsOf('goals_2027_help_offers').length, 2, 'the TEST offer is cleared');
  await op('POST', '/api/community/admin', { action: 'remove_person', email: 'dee@example.com', confirm: 'dee@example.com' });
  eq(rowsOf('goals_2027_help_offers').map((r) => r.helper_email), ['harper@example.com'], "a helper's removal takes their offer");
  await op('POST', '/api/community/admin', { action: 'remove_person', email: 'owner@example.com', confirm: 'owner@example.com' });
  eq([rowsOf('goals_2027_help_offers').length, rowsOf('goals_2027_wants').map((r) => r.ways)], [0, ['call,advice']], 'remove me takes their offers and answers');
}

// 14b. The role filter and the helper's list: an older open goal stays on the wall however many newer goals there are.
{
  world = freshWorld();
  await submit({ describe: 'investor', goal: 'The only investor goal' });
  await submit({ goal: 'Older open creative goal' });
  for (let i = 1; i <= 41; i += 1) await submit({ goal: `Creative goal ${i}`, intro_opt_in: false });
  const { data } = await wall();
  const goals = data.goals.map((g) => g.goal);
  eq(goals.filter((g) => g.startsWith('Creative goal')).length, 40, 'the newest 40 of a role that are not open');
  ok(goals.includes('Older open creative goal') && goals.includes('The only investor goal'), 'open goals and the older role are still there');
  eq(data.count, 43, 'the count is everyone');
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

// 16. "What specifically do you need help with most?" (Scooter, 27 Dec 2026): saved with the goal, on the wall for
// open goals only, and carried on the offer so goal, need and helper sit on one row.
{
  world = freshWorld();
  const door = (body) => call('POST', '/api/intake/goals-2027', { host: 'joinwestpeek.com', ...body });
  const long = `  Introductions   to ${'x'.repeat(300)}`;
  await submit({ submission_id: 'need_1', email: 'nina@example.com', name: 'Nina Needs', goal: 'Open a studio', need: long });
  await submit({ submission_id: 'need_2', email: 'shy@example.com', name: 'Sam Shy', goal: 'Write a book', intro_opt_in: false, need: 'A private editor' });
  await submit({ submission_id: 'need_3', email: 'old@example.com', name: 'Old Goal', goal: 'Run a marathon' });
  await submit({ submission_id: 'need_h', email: 'harper@example.com', name: 'Harper Helper', goal: 'Help people' });
  await submit({ submission_id: 'need_5', email: 'pat@example.com', name: 'Pat Public', goal: 'Fix up a house', intro_opt_in: false, need: 'A carpenter', need_public: true });
  const goalOf = (ref) => rowsOf('goals_2027').find((r) => r.submission_id === ref).goal_id;
  const needOf = (ref) => rowsOf('goals_2027_needs').filter((r) => r.goal_id === goalOf(ref)).map((r) => r.need);
  eq([needOf('need_1')[0].length, needOf('need_1')[0].startsWith('Introductions to x')], [180, true], 'the need is tidied and capped at the door');
  eq(needOf('need_3'), [], 'a submission without a need (the live page today) still saves');

  const card = (cards, goal) => cards.find((c) => c.goal === goal);
  let cards = (await wall()).data.goals;
  eq(card(cards, 'Open a studio').need, needOf('need_1')[0], 'an open goal shows what they need');
  eq(card(cards, 'Run a marathon').need, '', 'an older goal has an empty need');
  eq(card(cards, 'Fix up a house').need, 'A carpenter', 'told it would show: it shows without the introductions box');
  eq(card(cards, 'Write a book').need, '', 'an older goal closed to introductions was never told, so its need stays off');
  ok(!JSON.stringify(cards).includes('private editor'), 'nowhere on the wall');
  eq(rowsOf('goals_2027_need_told').map((r) => [r.goal_id, r.told]), [[goalOf('need_5'), 'yes']], 'only the sender who was told is marked');

  const offer = (over) => door({ kind: 'offer', ref: 'need_h', email: 'harper@example.com', ...over });
  eq((await offer({ submission_id: 'o_1', goal_id: goalOf('need_1') })).data.ok, true, 'the offer saves');
  eq((await offer({ submission_id: 'o_2', goal_id: goalOf('need_3') })).data.ok, true, 'an older goal can still be offered help');
  eq(rowsOf('goals_2027_help_offers').map((r) => [r.goal, r.need, r.helper_name]), [['Open a studio', needOf('need_1')[0], 'Harper Helper'], ['Run a marathon', '', 'Harper Helper']], 'goal, need and helper on one row');
  const view = (await op('GET', '/api/goals-2027')).data;
  eq(view.goals.find((g) => g.goal === 'Write a book').need, 'A private editor', 'partners see the need of a closed goal too');
  eq(view.offers.map((o) => o.need), ['', needOf('need_1')[0]], 'and on each offer, newest first');

  // No introductions wanted, no offers: the door refuses one however it is posted (Scooter, 28 Dec 2026).
  const offered = () => rowsOf('goals_2027_help_offers').length;
  const kept = offered();
  eq((await offer({ submission_id: 'o_closed', goal_id: goalOf('need_2') })).data.error_code, 'not_open', 'a goal closed to introductions takes no offer');
  eq(offered(), kept, 'and nothing is stored');
  // A goal with no answer at all is closed, and an offer saved while it was open stays for the partners.
  const goalsTab = world.google.state.tabs.goals_2027;
  const marathon = goalsTab.find((r) => r.includes(goalOf('need_3')));
  const answer = goalsTab[0].indexOf('intro_opt_in');
  marathon[answer] = '';
  eq((await offer({ submission_id: 'o_blank', goal_id: goalOf('need_3') })).data.error_code, 'not_open', 'no introductions answer counts as closed');
  eq((await op('GET', '/api/goals-2027')).data.offers.length, kept, 'saved offers are kept');
  marathon[answer] = 'yes';

  // The marker never lands (a changed header): no goal is saved without it, and a retry saves both once.
  const toldHeader = world.google.state.tabs.goals_2027_need_told[0];
  world.google.state.tabs.goals_2027_need_told[0] = toldHeader.map((h) => (h === 'told' ? 'tell' : h));
  const half = { submission_id: 'need_6', email: 'mo@example.com', name: 'Mo Mid', goal: 'Plant a garden', intro_opt_in: false, need: 'Seeds', need_public: true };
  const failed = await submit(half);
  world.google.state.tabs.goals_2027_need_told[0] = toldHeader;
  eq(failed.status, 503, 'a marker that fails to save is not ok');
  ok(!rowsOf('goals_2027').some((r) => r.submission_id === 'need_6'), 'and no goal is on the sheet without it');
  eq((await submit(half)).data.ok, true, 'the retry saves');
  eq(card((await wall()).data.goals, 'Plant a garden')?.need, 'Seeds', 'the goal arrives with its need');
  eq(rowsOf('goals_2027_needs').filter((r) => r.need === 'Seeds').length, 1, 'the retry writes over the same need row');

  // The need cannot be read (a changed header): the offer is still saved.
  await submit({ submission_id: 'need_4', email: 'lee@example.com', name: 'Lee Late', goal: 'Launch a podcast', need: 'An editor' });
  const header = world.google.state.tabs.goals_2027_needs[0];
  world.google.state.tabs.goals_2027_needs[0] = header.map((h) => (h === 'need' ? 'needs' : h));
  const lost = await offer({ submission_id: 'o_3', goal_id: goalOf('need_4') });
  eq([lost.status, lost.data.ok], [200, true], 'a broken need column never loses an offer');
  eq(rowsOf('goals_2027_help_offers').filter((r) => r.goal === 'Launch a podcast').map((r) => [r.need, r.helper_email]), [['', 'harper@example.com']], 'saved without the need');
  world.google.state.tabs.goals_2027_needs[0] = header;

  // A retry records the need the first write lost.
  const rowsBefore = rowsOf('goals_2027_needs').length;
  await submit({ submission_id: 'need_3', email: 'old@example.com', name: 'Old Goal', goal: 'Run a marathon', need: 'A running partner' });
  eq([needOf('need_3'), rowsOf('goals_2027_needs').length], [['A running partner'], rowsBefore + 1], 'the retry adds it once');

  // Remove me takes the need with the goal; Clear TEST takes a TEST need.
  await op('POST', '/api/community/admin', { action: 'remove_person', email: 'nina@example.com', confirm: 'nina@example.com' });
  ok(!JSON.stringify(rowsOf('goals_2027_needs')).includes('Introductions to'), 'remove me takes the need');
  await submit({ submission_id: 'need_t', email: 'tess@example.com', name: 'Tess Test', goal: 'TEST goal', need: 'TEST need', need_public: true, test: true });
  const testGoal = goalOf('need_t');
  const patGoal = goalOf('need_5');
  await op('POST', '/api/community/admin', { action: 'remove_person', email: 'pat@example.com', confirm: 'pat@example.com' });
  ok(!rowsOf('goals_2027_need_told').some((r) => r.goal_id === patGoal), 'remove me takes the marker');
  await op('POST', '/api/community/admin', { action: 'clear_test' });
  ok(!rowsOf('goals_2027_need_told').some((r) => r.goal_id === testGoal), 'clearing TEST entries takes a TEST marker');
  ok(!JSON.stringify(rowsOf('goals_2027_needs')).includes('TEST need'), 'clearing TEST entries takes a TEST need');
}

// Google allows 60 reads a minute for the whole site (28 Dec 2026: a rush made saves fail).
{
  world = freshWorld();
  const sheetCalls = (from, method) => world.google.state.calls.slice(from).filter((c) => c.startsWith(`${method} /v4/spreadsheets/`));
  const readsOf = async (act) => { const from = world.google.state.calls.length; const res = await act(); return [res, sheetCalls(from, 'GET').length]; };
  await submit({ submission_id: 'cost_a', email: 'ada@example.com', need: 'A venue', need_public: true });
  let [res, reads] = await readsOf(() => submit({ submission_id: 'cost_b', email: 'bea@example.com', need: 'A band', need_public: true, offer_help: true }));
  eq([res.status, reads], [200, 1], 'a new member saving a goal, a need and an offer of help: one read');
  // A member already on file costs one more: their own row, and nobody else's (#22: never the whole tab).
  [res, reads] = await readsOf(() => submit({ submission_id: 'cost_c', email: 'existing@example.com', need: 'A space' }));
  eq([res.status, reads], [200, 2], 'an existing member saving a goal: the shared read and their row');
  [res, reads] = await readsOf(() => submit({ submission_id: 'cost_c', email: 'existing@example.com', need: 'A space' }));
  eq([res.status, reads], [200, 1], 'the same goal sent again: one read');
  const goalId = rowsOf('goals_2027').find((r) => r.submission_id === 'cost_a').goal_id;
  [res, reads] = await readsOf(() => call('POST', '/api/intake/goals-2027', { kind: 'offer', submission_id: 'cost_offer', goal_id: goalId, ref: 'cost_b', email: 'bea@example.com' }));
  eq([res.status, reads], [200, 1], 'an offer: one read');
  [res, reads] = await readsOf(() => wall());
  eq([res.status, reads, res.data.goals.length], [200, 1, 3], 'a wall read: one read');

  // A tab somebody removed is put back and the save still lands.
  delete world.google.state.tabs.goals_2027_needs;
  eq((await submit({ submission_id: 'cost_d', email: 'dot@example.com', need: 'A grant' })).status, 200, 'a missing tab is made again');
  ok(rowsOf('goals_2027_needs').some((r) => r.need === 'A grant'), 'and the need is in it');

  // Passing 429s: waited out, a little longer each time, and one goal saved.
  const realTimeout = globalThis.setTimeout;
  const waits = [];
  globalThis.setTimeout = (fn, ms, ...rest) => { waits.push(ms); return realTimeout(fn, 0, ...rest); };
  try {
    world.google.state.failReads = [429, 429];
    eq((await submit({ submission_id: 'busy_a', email: 'eve@example.com' })).status, 200, 'a 429 then success saves the goal');
    eq(rowsOf('goals_2027').filter((r) => r.submission_id === 'busy_a').length, 1, 'exactly one goal row');
    eq(contactByEmail('eve@example.com').length, 1, 'and one contact');
    ok(waits.length === 2 && waits[0] >= 1000 && waits[0] < 2000 && waits[1] >= 2000 && waits[1] < 3000, `the waits grow and are spread: ${waits}`);
    ok(waits[0] !== 1000 || waits[1] !== 2000, 'the spread is random, so a burst does not return together');

    // A 429 that lasts is an honest failure, and the waits fit well inside the site's 20 s.
    waits.length = 0;
    const from = world.google.state.calls.length;
    const before = [rowsOf('goals_2027').length, rowsOf('contacts').length];
    world.google.state.failReads = Array(20).fill(429);
    const lost = await submit({ submission_id: 'busy_b', email: 'fay@example.com' });
    world.google.state.failReads = [];
    ok(lost.status === 429 && lost.data.ok === false && lost.data.error_code === 'SHEETS_BUSY', `a lasting 429 is a failure, never success: ${lost.status}`);
    eq([rowsOf('goals_2027').length, rowsOf('contacts').length], before, 'nothing was written');
    eq(sheetCalls(from, 'GET').length, 3, 'three tries and no more');
    ok(waits.reduce((a, b) => a + b, 0) <= 5_000, `at most five seconds of waiting: ${waits}`);
  } finally {
    globalThis.setTimeout = realTimeout;
  }

  // A write Google refuses is never sent a second time.
  let from = world.google.state.calls.length;
  world.google.state.failWrites = [429];
  eq((await submit({ submission_id: 'busy_c', email: 'gus@example.com' })).status, 429, 'a refused write is a failure');
  eq(sheetCalls(from, 'POST').length, 1, 'sent once');

  // A write whose answer does not show the row is not called saved.
  const google = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const res = await google(input, init);
    if (!String(input).includes(':append')) return res;
    const data = await res.json();
    delete data.updates.updatedData;
    return new Response(JSON.stringify(data), { status: res.status });
  };
  from = world.google.state.calls.length;
  const unproven = await submit({ submission_id: 'busy_d', email: 'hal@example.com' });
  globalThis.fetch = google;
  ok(unproven.status >= 500 && unproven.data.ok === false, `no proof of the written row is a failure: ${unproven.status}`);
  eq(sheetCalls(from, 'GET').length, 1, 'and it costs no extra read');
}

// The contacts tab is thousands of rows: reading it whole lost 79 website submissions (#22). No save reads it
// whole. They read the columns that match an email and, for a member on file, that one row.
{
  world = freshWorld();
  await submit({ submission_id: 'first', email: 'ada@example.com' });
  const read = async (act) => {
    const real = globalThis.fetch;
    const ranges = [];
    globalThis.fetch = async (input, init = {}) => {
      const url = new URL(String(input.url || input));
      if ((init.method || 'GET') === 'GET' && url.host === 'sheets.googleapis.com') {
        const asked = url.searchParams.getAll('ranges');
        ranges.push(...(asked.length ? asked : [decodeURIComponent(url.pathname.split('/values/')[1] || '')]));
      }
      return real(input, init);
    };
    const res = await act();
    globalThis.fetch = real;
    eq(res.status, 200, 'saved');
    return ranges.filter((r) => r.startsWith('contacts!'));
  };
  const columns = (ranges) => ranges.filter((r) => /^contacts!([A-Z]+)2:\1$/.test(r)).length;
  const rowReads = (ranges) => ranges.filter((r) => /^contacts!A(\d+):ZZ\1$/.test(r) && r !== 'contacts!A1:ZZ1');
  for (const [what, onFile, act] of [
    ['a new member', false, () => submit({ submission_id: 'new', email: 'new@example.com' })],
    ['a member on file', true, () => submit({ submission_id: 'old', email: 'existing@example.com' })],
    ['"Tell us more"', true, () => call('POST', '/api/intake/goals-2027', { kind: 'details', submission_id: 'first', email: 'ada@example.com', work: 'A studio' })],
    ['"what would help"', true, () => call('POST', '/api/intake/goals-2027', { kind: 'wants', submission_id: 'first', email: 'ada@example.com', wants: ['dinner'] })]
  ]) {
    const ranges = await read(act);
    ok(!ranges.includes('contacts!A:ZZ'), `${what}: the contacts tab is not read whole (${ranges})`);
    eq([columns(ranges), rowReads(ranges).length], [6, onFile ? 1 : 0], `${what}: six match columns, and a row only for a match`);
  }
  ok(contactByEmail('ada@example.com')[0].context_summary.includes('work_or_school: A studio'), 'the answers still reach their record');

  // A row removed above between the two reads: refused, never a copy of somebody else's record.
  const before = rowsOf('contacts').length;
  world.google.state.hooks.push({ on: (method, path) => method === 'GET' && /values\/contacts!A\d+:ZZ\d+$/.test(path), before: () => { world.google.state.tabs.contacts.splice(1, 1); } });
  const moved = await submit({ submission_id: 'moved', email: 'ada@example.com' });
  ok(moved.status >= 500 && moved.data.ok === false, `a moved row is a failure: ${moved.status}`);
  eq(rowsOf('contacts').length, before - 1, 'and no contact row is added');
}

// Two saves of one submission at the same moment leave two rows with one goal_id (review, 28 Dec 2026).
{
  world = freshWorld();
  // Saved first, so the tabs exist as they do on the live sheet.
  await submit({ submission_id: 'solo_1', email: 'sol@example.com', goal: 'Learn to swim', offer_help: true });
  const same = { submission_id: 'twin_1', email: 'tia@example.com', name: 'Tia Twin', goal: 'Open a studio' };
  eq((await Promise.all([submit(same), submit(same)])).map((r) => r.status), [200, 200], 'both saves are answered');
  const twins = () => rowsOf('goals_2027').filter((r) => r.submission_id === 'twin_1');
  eq([twins().length, new Set(twins().map((r) => r.goal_id)).size], [2, 1], 'two rows, one goal id');
  const id = twins()[0].goal_id;
  const shownAs = async () => (await op('GET', '/api/goals-2027')).data.goals.filter((g) => g.goal === 'Open a studio').map((g) => g.wall_status);
  const cards = async () => (await wall()).data.goals.filter((g) => g.goal === 'Open a studio').length;

  // One copy hidden in its own cell and the other not (hidden before the actions tab): it stays hidden.
  const [header, ...sheet] = world.google.state.tabs.goals_2027;
  const second = sheet.filter((row) => row[header.indexOf('submission_id')] === 'twin_1')[1];
  second[header.indexOf('wall_status')] = 'hidden';
  eq([await cards(), (await wall()).data.count], [0, 1], 'one hidden copy hides the goal');
  eq(await shownAs(), ['hidden'], 'and partners are told it is hidden');
  const offered = await call('POST', '/api/intake/goals-2027', { kind: 'offer', submission_id: 'twin_offer', goal_id: id, ref: 'solo_1', email: 'sol@example.com' });
  eq(offered.status, 404, 'and nobody can offer help on it');

  eq((await op('POST', '/api/goals-2027', { goal_id: id, wall_status: 'shown' })).status, 200, 'put back');
  eq([await cards(), (await wall()).data.count], [1, 2], 'one card, counted once');
  eq(await shownAs(), ['shown'], 'partners see it once');
  eq((await op('POST', '/api/goals-2027', { goal_id: id, wall_status: 'hidden' })).status, 200, 'take it off the wall');
  eq([await cards(), (await wall()).data.count], [0, 1], 'gone from the public wall and the count');

  // A blank row is not a goal.
  world.google.state.tabs.goals_2027.push(header.map(() => ''));
  eq((await op('GET', '/api/goals-2027')).data.goals.map((g) => g.goal).sort(), ['Learn to swim', 'Open a studio'], 'partners see no blank card');
  eq((await op('POST', '/api/goals-2027', { goal_id: '', wall_status: 'hidden' })).status, 404, 'no goal id names no row');
  ok(world.google.state.tabs.goals_2027.at(-1).every((cell) => !cell), 'and the blank row is left as it was');
}

// A contact is many rows. If a partner changes someone's email, their next goal must still save, on the
// newest row, with the newer email kept (review, 28 Dec 2026).
{
  const tab = () => world.google.state.tabs.contacts;
  const change = (email, over) => {
    const from = rowsOf('contacts').filter((r) => r.email === email).at(-1);
    tab().push(HEAD.contacts.map((h) => ({ ...from, updated_at: '2027-01-02T00:00:00.000Z', ...over })[h] || ''));
  };
  world = freshWorld();
  await submit({ submission_id: 'g_1', email: 'moved@example.com', goal: 'Run a race' });
  change('moved@example.com', { email: 'new-address@example.com', tags: 'Archived' });
  const res = await submit({ submission_id: 'g_2', email: 'moved@example.com', goal: 'Learn to swim' });
  eq([res.status, res.data.ok, res.data.result], [200, true, 'updated'], 'the goal saves');
  ok(rowsOf('goals_2027').some((r) => r.goal === 'Learn to swim'), 'and its row is there');
  const last = rowsOf('contacts').at(-1);
  eq([last.email, last.tags.includes('Archived')], ['new-address@example.com', true], 'the newer email is kept and they stay archived');

  // Someone who holds the address now comes before someone who only held it once.
  world = freshWorld();
  await submit({ submission_id: 'g_1', email: 'desk@example.com', goal: 'Run a race' });
  const [first] = rowsOf('contacts').filter((r) => r.email === 'desk@example.com');
  change('desk@example.com', { email: 'gone@example.com' });
  tab().push(HEAD.contacts.map((h) => ({ contact_id: 'contact_now', email: 'desk@example.com', full_name: 'Holds It Now', created_at: '2027-01-01T00:00:00.000Z', updated_at: '2027-01-01T00:00:00.000Z' })[h] || ''));
  await submit({ submission_id: 'g_3', email: 'desk@example.com', goal: 'Read more' });
  const added = rowsOf('contacts').at(-1);
  ok(added.contact_id === 'contact_now' && added.contact_id !== first.contact_id, 'the goal goes on the person who has the address');
}

// Hide and put-back add a line to their own tab, so rows that move (Remove a person, Clear test entries, a
// hand delete or sort) cannot put a hide on the wrong goal. A hide also adds a marker row for that goal to
// the goals tab, so an emptied actions tab still hides it (reviews, 28 Dec 2026).
{
  const three = async () => {
    world = freshWorld();
    for (const [id, goal] of [['top_1', 'Run a race'], ['mid_1', 'Learn to swim'], ['low_1', 'Open a studio']]) await submit({ submission_id: id, email: `${id}@example.com`, goal });
  };
  const idOf = (goal) => rowsOf('goals_2027').find((r) => r.goal === goal).goal_id;
  const set = (id, wall_status) => op('POST', '/api/goals-2027', { goal_id: id, wall_status });
  const onWall = async () => (await wall()).data.goals.map((g) => g.goal).sort();
  const listed = async (goal) => (await op('GET', '/api/goals-2027')).data.goals.find((g) => g.goal === goal)?.wall_status;
  const tab = (name) => world.google.state.tabs[name];
  const line = (over) => tab('goals_2027_actions').push(HEAD.goals_2027_actions.map((h) => ({ action_id: `act_hand_${tab('goals_2027_actions').length}`, ...over })[h] || ''));
  // Every write the app sends while `run` goes, as the path and body.
  const writes = async (run) => {
    const real = world.google.fetch;
    const sent = [];
    globalThis.fetch = async (input, init = {}) => {
      const url = String(input.url || input);
      if (url.includes('sheets.googleapis.com') && (init.method || 'GET') !== 'GET') sent.push(decodeURIComponent(url) + (init.body || ''));
      return real(input, init);
    };
    await run();
    globalThis.fetch = real;
    return sent;
  };

  await three();
  const goalsBefore = JSON.stringify(tab('goals_2027'));
  const sent = await writes(async () => {
    eq((await set(idOf('Learn to swim'), 'hidden')).status, 200, 'hide');
  });
  eq([sent.length, sent[0].includes('values/goals_2027!A:A:append'), sent[1].includes('values/goals_2027_actions!A:A:append')], [2, true, true], 'two writes, both added rows: the marker, then a line');
  eq(tab('goals_2027').slice(0, -1), JSON.parse(goalsBefore), 'no cell of any goal row changes');
  const marker = rowsOf('goals_2027').at(-1);
  eq([Object.keys(marker).filter((k) => marker[k]).sort(), marker.goal_id, marker.wall_status], [['created_at', 'goal_id', 'updated_at', 'wall_status'], idOf('Learn to swim'), 'hidden'], 'the marker says nothing about the person');
  const [first] = rowsOf('goals_2027_actions');
  eq([first.goal_id, first.action, first.by, Number.isNaN(Date.parse(first.at))], [idOf('Learn to swim'), 'hidden', 'partner@example.com', false], 'goal, action, partner and time');
  eq(await onWall(), ['Open a studio', 'Run a race'], 'off the public wall');
  eq((await wall()).data.count, 2, 'and the count');
  eq([await listed('Learn to swim'), await listed('Open a studio')], ['hidden', 'shown'], 'partners see which');
  const resent = async (id, goal) => (await submit({ submission_id: id, email: `${id}@example.com`, goal })).data.wall_status;
  eq([await resent('mid_1', 'Learn to swim'), await resent('low_1', 'Open a studio')], ['hidden', 'shown'], 'and a resend is told the same');
  const helpSwim = (submission_id) => call('POST', '/api/intake/goals-2027', { kind: 'offer', submission_id, goal_id: idOf('Learn to swim'), ref: 'low_1', email: 'low_1@example.com' });
  eq([(await helpSwim('offer_hidden')).status, rowsOf('goals_2027_help_offers').length], [404, 0], 'nobody can offer help on a goal hidden by a line');

  // Rows move under the lines: each still names its goal.
  tab('goals_2027').splice(1, 1);
  eq(await onWall(), ['Open a studio'], 'a row removed above changes nothing about who is hidden');
  const back = await writes(async () => {
    eq((await set(idOf('Learn to swim'), 'shown')).status, 200, 'put back');
  });
  eq([back.length, back[0].includes('values/goals_2027_actions!A:A:append')], [1, true], 'a put-back writes the line only');
  eq(await onWall(), ['Learn to swim', 'Open a studio'], 'on the wall again');
  const taken = await helpSwim('offer_shown');
  ok(taken.status !== 404, 'and once put back it is found again');
  eq((await set(idOf('Open a studio'), 'hidden')).status, 200, 'another partner hides the neighbour');
  eq(await onWall(), ['Learn to swim'], 'and it stays hidden');

  // The newest line by time wins, not the lowest row: the tab may be sorted by hand.
  const [head, ...lines] = tab('goals_2027_actions');
  tab('goals_2027_actions').splice(0, Infinity, head, ...lines.reverse());
  eq(await onWall(), ['Learn to swim'], 'a sorted actions tab reads the same');

  // A goal hidden in its own cell before the actions tab stays hidden until a partner puts it back.
  await three();
  tab('goals_2027')[2][HEAD.goals_2027.indexOf('wall_status')] = 'hidden';
  eq(await onWall(), ['Open a studio', 'Run a race'], 'an old hide still counts');
  eq(await listed('Learn to swim'), 'hidden', 'and partners see it as hidden');
  eq((await submit({ submission_id: 'mid_1', email: 'mid_1@example.com', goal: 'Learn to swim' })).data.wall_status, 'hidden', 'and its sender is not told it is showing');
  eq((await set(idOf('Learn to swim'), 'shown')).status, 200, 'put back');
  eq((await onWall()).length, 3, 'it shows again');

  // A tie, a word that is not "shown", and a time that cannot be read all hide.
  await three();
  const id = idOf('Learn to swim');
  line({ goal_id: id, action: 'shown', at: '2027-01-02T00:00:00.000Z' });
  line({ goal_id: id, action: 'hidden', at: '2027-01-02T00:00:00.000Z' });
  eq((await onWall()).length, 2, 'on a tie, hidden');
  eq((await set(id, 'shown')).status, 200, 'a press beats every line it saw, even one dated ahead of this clock');
  eq((await onWall()).length, 3, 'and shows');
  line({ goal_id: idOf('Run a race'), action: 'hide', at: '2027-01-02T00:00:00.000Z' });
  eq((await onWall()).length, 2, 'a mistyped action hides');
  line({ goal_id: id, action: 'hidden', at: 'last night' });
  eq((await onWall()).length, 1, 'a hidden line with no readable time hides');
  let res = await set(id, 'shown');
  eq([res.status, res.data.error_code], [409, 'WALL_UNCONFIRMED'], 'a put-back that another line outweighs is not reported as done');
  await three();
  tab('goals_2027')[2][HEAD.goals_2027.indexOf('wall_status')] = 'hidden';
  line({ goal_id: idOf('Learn to swim'), action: 'shown', at: '' });
  eq((await onWall()).length, 2, 'a shown line with no time does not lift a hide kept in the goal row');

  // The tab missing, or with another header: nothing is read as "not hidden".
  for (const [broken, label] of [[() => { delete world.google.state.tabs.goals_2027_actions; }, 'missing'], [() => { tab('goals_2027_actions')[0] = ['something', 'else']; }, 'header changed']]) {
    await three();
    const hide = idOf('Learn to swim');
    await set(hide, 'hidden');
    broken();
    const seen = await wall();
    eq([seen.status, seen.data.ok, seen.text.includes('Learn to swim'), seen.text.includes('Run a race')], [503, false, false, false], `${label}: the wall says it cannot be read`);
    eq((await op('GET', '/api/goals-2027')).status, 503, `${label}: so does the partner list`);
    eq((await set(hide, 'shown')).status, 503, `${label}: a put-back is refused`);
    const offer = await call('POST', '/api/intake/goals-2027', { kind: 'offer', submission_id: 'o_1', goal_id: idOf('Run a race'), ref: 'low_1', email: 'low_1@example.com' });
    eq(offer.status, 503, `${label}: an offer is not taken on a goal that may be hidden`);
    // A crowd can still send goals, and nobody is told theirs is showing.
    const fresh = await submit({ submission_id: 'new_1', email: 'new@example.com', goal: 'Read more' });
    eq([fresh.status, fresh.data.ok], [200, true], `${label}: a new goal is still saved`);
    const retry = await submit({ submission_id: 'mid_1', email: 'mid_1@example.com', goal: 'Learn to swim' });
    eq([retry.status, retry.data.wall_status], [200, 'held'], `${label}: a resend answers "held", never "shown"`);
    ok(label !== 'missing' || !tab('goals_2027_actions'), 'and no page load made the tab');
  }

  // The read fails before the line is added: nothing changed, and said so.
  await three();
  let swim = idOf('Learn to swim');
  world.google.state.failReads.push(400);
  res = await set(swim, 'hidden');
  eq([res.status, rowsOf('goals_2027_actions').length], [503, 0], 'refused, nothing written');

  // The write fails, or its answer is lost: not known, so never "done" and never "nothing was changed".
  await three();
  swim = idOf('Learn to swim');
  world.google.state.failWrites.push(500, 500, 500, 500);
  res = await set(swim, 'hidden');
  world.google.state.failWrites.length = 0;
  eq([res.status, res.data.error_code], [409, 'WALL_UNCONFIRMED'], 'a failed write is not reported as done');
  eq(/Nothing was changed/.test(res.data.error), false, 'and does not claim nothing changed');
  eq((await set('goal_nope', 'hidden')).status, 404, 'an unknown goal is not found');
}

// An actions tab emptied below a good header, and a press that half fails (review, 28 Dec 2026).
{
  const tab = (name) => world.google.state.tabs[name];
  const fill = async () => {
    world = freshWorld();
    for (const [id, goal] of [['top_1', 'Run a race'], ['mid_1', 'Learn to swim'], ['low_1', 'Open a studio']]) await submit({ submission_id: id, email: `${id}@example.com`, goal });
  };
  const idOf = (goal) => rowsOf('goals_2027').find((r) => r.goal === goal).goal_id;
  const set = (goal, wall_status) => op('POST', '/api/goals-2027', { goal_id: idOf(goal), wall_status });
  const onWall = async () => (await wall()).data.goals.map((g) => g.goal).sort();
  const listed = async () => Object.fromEntries((await op('GET', '/api/goals-2027')).data.goals.map((g) => [g.goal, g.wall_status]));
  const wipe = () => tab('goals_2027_actions').splice(1);
  const column = HEAD.goals_2027.indexOf('wall_status');

  await fill();
  await set('Learn to swim', 'hidden');
  wipe();
  eq(await onWall(), ['Open a studio', 'Run a race'], 'an emptied actions tab keeps the hidden goal off');
  eq((await wall()).data.count, 2, 'and uncounted');
  eq(await listed(), { 'Run a race': 'shown', 'Learn to swim': 'hidden', 'Open a studio': 'shown' }, 'and partners still see it as hidden');
  eq((await set('Learn to swim', 'shown')).status, 200, 'it can still be put back');
  eq((await onWall()).length, 3, 'and shows');
  wipe();
  eq((await onWall()).length, 2, 'emptied again, a put-back goal falls back to hidden, the safe side');

  // Two saves of one submission leave two rows: both are marked.
  await fill();
  tab('goals_2027').push([...tab('goals_2027')[2]]);
  eq((await set('Learn to swim', 'hidden')).status, 200, 'hide a doubled goal');
  eq(tab('goals_2027').filter((r) => r[column] === 'hidden').length, 1, 'one marker speaks for both');
  wipe();
  eq(await onWall(), ['Open a studio', 'Run a race'], 'and still does with the lines gone');

  // The marker write fails: not done, no line, and the button is still there to press again.
  await fill();
  world.google.state.failWrites.push(500);
  let res = await set('Learn to swim', 'hidden');
  eq([res.status, res.data.error_code, rowsOf('goals_2027_actions').length], [409, 'WALL_UNCONFIRMED', 0], 'unconfirmed, nothing added');
  eq((await listed())['Learn to swim'], 'shown', 'the list still offers to take it off');
  eq((await set('Learn to swim', 'hidden')).status, 200, 'pressing again works');

  // The marker is written and the line fails: hidden anyway, and not reported as done.
  await fill();
  world.google.state.failWrites.push(0, 500);
  res = await set('Learn to swim', 'hidden');
  eq([res.status, res.data.error_code, rowsOf('goals_2027_actions').length], [409, 'WALL_UNCONFIRMED', 0], 'the line failed');
  eq(await onWall(), ['Open a studio', 'Run a race'], 'the marker alone hides it');

  // A row above is deleted between the read and the first write: the hide stays on its own goal.
  await fill();
  const real = world.google.fetch;
  let moved = false;
  globalThis.fetch = async (input, init = {}) => {
    if (!moved && String(input.url || input).includes('sheets.googleapis.com') && (init.method || 'GET') !== 'GET') {
      moved = true;
      tab('goals_2027').splice(1, 1);
    }
    return real(input, init);
  };
  res = await set('Learn to swim', 'hidden');
  globalThis.fetch = real;
  eq([moved, res.status], [true, 200], 'hidden, with a row moved under the press');
  eq(await onWall(), ['Open a studio'], 'and the neighbour is still on the wall');
  wipe();
  eq(await onWall(), ['Open a studio'], 'also with the lines gone');

  // The goal itself is deleted during the press: not reported as hidden.
  await fill();
  const fresh = world.google.fetch;
  globalThis.fetch = async (input, init = {}) => {
    if (String(input).includes('goals_2027_actions') && init.method === 'POST') tab('goals_2027').splice(2, 1);
    return fresh(input, init);
  };
  res = await set('Learn to swim', 'hidden');
  globalThis.fetch = fresh;
  eq([res.status, res.data.error_code], [409, 'WALL_UNCONFIRMED'], 'a goal that is gone is not reported as done');
  eq((await onWall()).includes('Learn to swim'), false, 'and its marker brings nothing back');
  eq((await set('Run a race', 'hidden')).status, 200, 'other goals are still hidden as usual');

  // Deletes take a goal's marker with it, count goals not markers, and do not ask anyone to check one.
  for (const action of [{ action: 'remove_person', email: 'mid_1@example.com', confirm: 'mid_1@example.com' }, { action: 'clear_test' }]) {
    world = freshWorld();
    await submit({ submission_id: 'mid_1', email: 'mid_1@example.com', goal: 'Learn to swim', test: true });
    await submit({ submission_id: 'low_1', email: 'low_1@example.com', goal: 'Open a studio' });
    await set('Learn to swim', 'hidden');
    await set('Open a studio', 'hidden');
    const other = idOf('Open a studio');
    const done = await op('POST', '/api/community/admin', action);
    eq([done.status, done.data.deleted.goals_2027, done.data.kept], [200, 1, []], `${action.action}: one goal, nothing to check by hand`);
    eq(rowsOf('goals_2027').map((r) => r.goal_id), [other, other], `${action.action}: the other goal and its marker stay`);
  }

  // Partners' presses come out of the same 60 reads a minute as the guests' goals.
  await fill();
  await listed();
  const reads = async (run) => {
    const from = world.google.state.calls.length;
    await run();
    return world.google.state.calls.slice(from).filter((c) => c.startsWith('GET /v4/spreadsheets/')).length;
  };
  eq(await reads(() => listed()), 1, 'the list is one read');
  eq(await reads(() => set('Learn to swim', 'hidden')), 2, 'a press is two: the look and the check');
  await call('POST', '/api/intake/goals-2027', { kind: 'offer', submission_id: 'o_1', goal_id: idOf('Run a race'), ref: 'low_1', email: 'low_1@example.com' });
  const offerId = rowsOf('goals_2027_help_offers')[0].offer_id;
  const mark = () => op('POST', '/api/goals-2027', { offer_id: offerId, matched: true });
  eq(await reads(async () => eq((await mark()).status, 200, 'mark it matched')), 1, 'a Matched press is one read');

  // Mark Matched with the actions tab broken: refused, nothing written, and no tab made.
  for (const [broken, label] of [[() => { delete world.google.state.tabs.goals_2027_actions; }, 'missing'], [() => { tab('goals_2027_actions')[0] = ['something', 'else']; }, 'header changed']]) {
    broken();
    const before = JSON.stringify([tab('goals_2027_actions'), tab('goals_2027_help_offers')]);
    res = await op('POST', '/api/goals-2027', { offer_id: offerId, matched: false });
    eq([res.status, res.data.ok], [503, false], `${label}: the mark is refused`);
    eq(JSON.stringify([tab('goals_2027_actions'), tab('goals_2027_help_offers')]), before, `${label}: nothing is written`);
    tab('goals_2027_actions') || (world.google.state.tabs.goals_2027_actions = [HEAD.goals_2027_actions]);
    tab('goals_2027_actions')[0] = HEAD.goals_2027_actions;
  }

  // The line's write fails, or its answer is lost: never "Nothing was changed".
  world.google.state.failWrites.push(500);
  res = await mark();
  eq([res.status, res.data.error_code], [409, 'MATCH_UNCONFIRMED'], 'unconfirmed');
  eq(/Nothing was changed/.test(res.data.error), false, 'and does not claim nothing changed');
}

// "Delete their answers" and "Clear TEST entries" delete only rows the sheet shows to be theirs. Rows typed
// by hand have no goal_id, so one blank id must never stand for them all (review, 28 Dec 2026).
{
  const tab = (name) => world.google.state.tabs[name];
  const put = (name, over) => tab(name).push(HEAD[name].map((h) => over[h] || ''));
  const has = (name) => rowsOf(name).map((r) => r.name || r.industry || r.work || r.helper_email || r.goal).sort();
  const admin = (body) => op('POST', '/api/community/admin', body);
  const typed = async () => {
    world = freshWorld();
    await submit({ submission_id: 'app_1', email: 'leaver@example.com', name: 'App Leaver', goal: 'Run a race' });
    put('goals_2027', { name: 'Typed Leaver', email: 'leaver@example.com', goal: 'Typed by hand, theirs' });
    put('goals_2027', { name: 'Typed Other', email: 'other@example.com', goal: 'Typed by hand, another person' });
    put('goals_2027', { name: 'Typed Nobody', goal: 'Typed by hand, no email' });
    put('goals_2027_extras', { work: 'A note with no goal id' });
  };

  await typed();
  let res = await admin({ action: 'remove_person', email: 'leaver@example.com', confirm: 'leaver@example.com' });
  eq(res.status, 200, 'remove person answers');
  eq(has('goals_2027'), ['Typed Nobody', 'Typed Other'], 'their rows go, another person and the unnamed row stay');
  eq(has('goals_2027_extras'), ['A note with no goal id'], 'and a side row with no goal id stays');
  eq(res.data.kept, ['goals_2027 row 3 (Typed Nobody)', 'goals_2027_extras row 2'], 'the rows that cannot be told apart are named');

  await typed();
  put('goals_2027', { name: 'Typed Test', goal: 'Typed by hand, a test', test: 'true' });
  res = await admin({ action: 'clear_test' });
  eq(res.status, 200, 'clear TEST answers');
  eq(has('goals_2027'), ['App Leaver', 'Typed Leaver', 'Typed Nobody', 'Typed Other'], 'only the row marked test goes');
  eq(has('goals_2027_extras'), ['A note with no goal id'], 'and no side row without an id');
  eq(res.data.kept, [], 'nothing to check by hand');

  // One goal_id on two people's rows (a row copied in the sheet): each keeps what is not proven theirs.
  await typed();
  put('goals_2027', { goal_id: 'goal_shared', name: 'Shared Leaver', email: 'leaver@example.com', goal: 'One' });
  put('goals_2027', { goal_id: 'goal_shared', name: 'Shared Other', email: 'other@example.com', goal: 'Two' });
  put('goals_2027_extras', { goal_id: 'goal_shared', work: 'Whose note' });
  res = await admin({ action: 'remove_person', email: 'leaver@example.com', confirm: 'leaver@example.com' });
  eq(has('goals_2027'), ['Shared Other', 'Typed Nobody', 'Typed Other'], 'the other person on the same id stays');
  eq(has('goals_2027_extras'), ['A note with no goal id', 'Whose note'], 'and the shared note stays');
  ok(res.data.kept.some((k) => k.includes('Shared Other')) && res.data.kept.includes('goals_2027_extras row 3'), 'both are named for a hand check');
}

// A goal typed into the sheet with no goal_id is never public, and a partner can see it and hide it.
{
  world = freshWorld();
  await submit({ email: 'form@example.com', goal: 'Sent by the form' });
  const tab = world.google.state.tabs.goals_2027;
  const typed = (cells) => tab[0].map((key) => cells[key] || '');
  tab.push(typed({ name: 'Ty Typed', email: 'ty@example.com', goal: 'Typed by hand', wall_status: 'shown' }));
  tab.push(typed({ goal: 'No name on this one' }));
  tab.push(typed({ name: 'Ty Typed', email: 'ty@example.com', goal: 'Typed by hand', wall_status: 'shown' }));
  tab.push(typed({ name: 'Blank Row' }));
  const sheet = JSON.stringify(tab);
  const listed = async () => (await op('GET', '/api/goals-2027')).data.goals;
  const first = await listed();
  eq(first.map((g) => [g.goal, Boolean(g.typed)]), [['No name on this one', true], ['Typed by hand', true], ['Sent by the form', false]], 'typed rows are listed first, the same words once, a row with no goal not at all');
  const publicWall = await wall();
  eq([publicWall.data.count, publicWall.data.goals.map((g) => g.goal)], [1, ['Sent by the form']], 'typed rows are not counted or shown, even marked shown');
  const card = first[1];
  eq((await op('POST', '/api/goals-2027', { goal_id: 'typed_nope', wall_status: 'hidden' })).status, 404, 'an unknown typed key');
  eq((await call('POST', '/api/goals-2027', { goal_id: card.goal_id, wall_status: 'hidden' }, { secret: SECRET })).status, 401, 'the site secret cannot hide');
  eq((await op('POST', '/api/goals-2027', { goal_id: card.goal_id, wall_status: 'hidden' })).status, 200, 'a partner hides it');
  eq((await listed()).map((g) => g.goal), ['No name on this one', 'Sent by the form'], 'it leaves the list');
  eq(JSON.stringify(tab), sheet, 'nothing is written into the goal rows');
}

console.log(`goals-2027: ${checks} checks passed`);
