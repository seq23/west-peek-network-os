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
  const res = await wall();
  eq(res.data.count, count + 3, 'held goals are counted');
  ok(!res.text.includes('Unscreened words') && !res.text.includes('Unknown status words'), 'only an explicit shown is public');
  eq([res.data.goals[0].goal, res.data.goals[0].label], ['Newest shown goal', 'Sam from Harlem'], 'newest first, with the chosen name');
  eq(Object.keys(res.data.goals[0]).sort(), ['goal', 'goal_id', 'label'], 'a card is three fields');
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

// 11. The sheet is down: nothing answers ok.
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
