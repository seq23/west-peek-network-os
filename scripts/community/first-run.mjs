#!/usr/bin/env node
/**
 * npm run first-run -- --url <deployed Network OS>   (or FIRST_RUN_URL)
 *
 * Plays Scooter's first session with Forms and Give and Take, and exits non-zero on any failure.
 *
 * 1. DEPLOYED (--url): what a stranger can reach on that deployment. /api/health answers; the app
 *    asks for sign-in; the Forms and Give and Take APIs refuse without a session; the
 *    joinwestpeek.com doors refuse without the shared secret. A deployed Network OS signs in only
 *    through Google, which no script can do, so the signed-in session is played in step 2.
 * 2. SIGNED IN, in a real browser, on the BUILT app and the SHIPPING functions over a fake sheet
 *    (scripts/community/local-preview.mjs), signed in as scooter@westpeek.ventures:
 *    Forms: first-run help shows; New form; write a question; Save draft; reload: still there;
 *    Publish; the joinwestpeek.com door serves it; a TEST answer arrives; See answers shows it.
 *    Give and Take: a TEST ask arrives; it shows Waiting; tick business only; Approve; reload: it is
 *    Approved; the board door carries its words and no name.
 * Prints one line starting FIRST_RUN OK when every step passed.
 */
import { chromium } from '@playwright/test';
import { startLocalPreview } from './local-preview.mjs';

const steps = [];
const fail = (message) => { console.error(`FIRST_RUN FAIL ${message}`); for (const s of steps) console.error(`  ok: ${s}`); process.exit(1); };
const step = (cond, message) => { if (!cond) fail(message); steps.push(message); };

const argUrl = (() => { const i = process.argv.indexOf('--url'); return i > 0 ? process.argv[i + 1] : ''; })();
const deployed = (argUrl || process.env.FIRST_RUN_URL || '').replace(/\/$/, '');

async function get(url, init) {
  try { return await fetch(url, { redirect: 'manual', ...init }); } catch (error) { fail(`${url} could not be reached: ${error instanceof Error ? error.message : error}`); }
}

if (deployed) {
  const health = await get(`${deployed}/api/health`);
  step(health.status === 200 && (await health.json().catch(() => null)) !== null, `deployed: /api/health answers 200 JSON (${health.status})`);
  const home = await get(`${deployed}/`, { headers: { accept: 'text/html' } });
  step([302, 401].includes(home.status), `deployed: the app asks for sign-in (${home.status})`);
  for (const path of ['/api/forms', '/api/goals-2027', '/api/give-take', '/api/give-take/export?kind=all', '/api/community/admin']) {
    const r = await get(`${deployed}${path}`);
    step(r.status === 401, `deployed: ${path} refuses without a sign-in (${r.status})`);
  }
  for (const path of ['/api/intake/forms/current-update', '/api/intake/give-take/board', '/api/intake/member-count', '/api/intake/fake-entry-check', '/api/intake/goals-2027']) {
    const r = await get(`${deployed}${path}`);
    step([401, 503].includes(r.status), `deployed: ${path} refuses without the shared secret (${r.status})`);
  }
  for (const path of ['/api/intake/test-entries', '/api/intake/retention-proof']) {
    const r = await get(`${deployed}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    step([401, 503].includes(r.status), `deployed: ${path} refuses without the shared secret (${r.status})`);
  }
} else {
  steps.push('deployed: no --url given, deployed checks skipped');
}

const preview = await startLocalPreview();
const browser = await chromium.launch().catch(() => chromium.launch({ channel: 'chrome' }));
try {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  const signedOut = await get(`${preview.url}/`, { headers: { accept: 'text/html' } });
  step(signedOut.status === 302, 'local: signed out, the app sends you to sign in');
  await context.addCookies([{ name: 'wpn_session', value: preview.sessionValue, url: preview.url }]);
  await page.goto(preview.url);
  const openMenu = async (label) => {
    const toggle = page.getByRole('button', { name: /^Menu$/ });
    if (await toggle.isVisible().catch(() => false)) await toggle.click();
    await page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: label, exact: true }).click();
  };

  await openMenu('Forms');
  await page.getByRole('heading', { name: 'How this works' }).waitFor();
  step(await page.getByText('No forms yet').waitFor({ timeout: 10000 }).then(() => true, () => false), 'Forms: a new person sees what it is and the empty state');
  await page.getByRole('button', { name: 'New form' }).click();
  await page.getByLabel('Title').fill('Founder dinner RSVP');
  await page.getByLabel('Wording').first().fill('Which night works?');
  await page.getByLabel('Answer type').first().selectOption('choice');
  await page.getByLabel('Choices, one per line').first().fill('Thursday\nFriday');
  await page.getByRole('button', { name: 'Save draft' }).click();
  await page.getByText('Saved as a draft').waitFor();
  step(true, 'Forms: a new form saves as a draft');
  await page.reload();
  await openMenu('Forms');
  await page.getByRole('heading', { name: 'Founder dinner RSVP' }).waitFor();
  step(await page.getByText('Draft', { exact: true }).isVisible(), 'Forms: after a reload the draft is still there');
  const doorDraft = await get(`${preview.url}/api/intake/forms/founder-dinner-rsvp`, { headers: { 'x-wp-network-os-intake-secret': preview.secret } });
  step(doorDraft.status === 404, 'Forms: a draft is not on joinwestpeek.com');
  page.once('dialog', (d) => d.accept());
  await page.getByRole('button', { name: 'Publish' }).click();
  await page.getByText('Live at').waitFor();
  const door = await get(`${preview.url}/api/intake/forms/founder-dinner-rsvp`, { headers: { 'x-wp-network-os-intake-secret': preview.secret } });
  const served = await door.json();
  step(door.status === 200 && served.form.questions[0].label === 'Which night works?', 'Forms: published, the joinwestpeek.com door serves it with its question');
  const answer = await get(`${preview.url}/api/intake/form-response`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-wp-network-os-intake-secret': preview.secret }, body: JSON.stringify({ submission_id: `fr_${Date.now()}`, host: 'joinwestpeek.com', form_slug: 'founder-dinner-rsvp', name: 'TEST Person', email: 'test-person@example.com', answers: [{ id: served.form.questions[0].id, value: 'Friday' }], newsletter: 'no', test: true }) });
  step(answer.status === 200, 'Forms: a TEST answer is taken');
  await page.reload();
  await openMenu('Forms');
  await page.getByRole('button', { name: 'See answers' }).click();
  await page.getByRole('cell', { name: 'test-person@example.com' }).waitFor();
  step(await page.getByRole('cell', { name: 'Friday' }).isVisible(), 'Forms: See answers shows the TEST answer');

  await get(`${preview.url}/api/intake/give-take`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-wp-network-os-intake-secret': preview.secret }, body: JSON.stringify({ submission_id: `gt_${Date.now()}`, kind: 'ask', name: 'TEST Asker', email: 'test-asker@example.com', words: 'TEST: looking for a warm intro to a logistics operator in Memphis.', help_kind: 'Introduction', test: true }) });
  await openMenu('Give & Take');
  step(await page.locator('main .eyebrow', { hasText: /^Give & Take$/ }).isVisible(), 'Give & Take: heading uses the ampersand');
  await page.getByRole('heading', { name: /TEST: looking for a warm intro/ }).waitFor();
  step(await page.getByText('Waiting', { exact: true }).first().isVisible(), 'Give & Take: the TEST ask shows as Waiting');
  step(await page.getByRole('button', { name: 'Approve', exact: true }).isDisabled(), 'Give & Take: Approve waits for the business-only check');
  await page.getByLabel(/Business only, with no personal details/).check();
  page.once('dialog', (d) => d.accept());
  await page.getByRole('button', { name: 'Approve', exact: true }).click();
  await page.getByText('Approved. It shows on the board').waitFor();
  await page.reload();
  await openMenu('Give & Take');
  await page.getByRole('button', { name: /^Approved \(1\)$/ }).click();
  step(await page.getByRole('heading', { name: /TEST: looking for a warm intro/ }).isVisible(), 'Give & Take: after a reload the ask is still Approved');
  const board = await (await get(`${preview.url}/api/intake/give-take/board`, { headers: { 'x-wp-network-os-intake-secret': preview.secret } })).text();
  step(board.includes('warm intro') && !board.includes('TEST Asker') && !board.includes('test-asker@'), 'Give & Take: the board door carries the words and no name (TEST shown because this is a preview)');
  // Scooter, 1 Dec 2026: the Join button's real number. The built app's sheet is the local fake, so
  // this proves the door counts the list and answers a number only.
  const countRes = await get(`${preview.url}/api/intake/member-count`, { headers: { 'x-wp-network-os-intake-secret': preview.secret } });
  const countBody = await countRes.json().catch(() => ({}));
  step(countRes.status === 200 && Number.isInteger(countBody.count) && countBody.count >= 1 && Object.keys(countBody).sort().join() === 'count,ok', `member count door: a number only (${countBody.count})`);
  // 2027 Goals (Scooter, 25 Dec 2026): the answers, a one-tap offer flagged, his Matched mark.
  const goalDoor = async (body) => (await get(`${preview.url}/api/intake/goals-2027`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-wp-network-os-intake-secret': preview.secret }, body: JSON.stringify(body) })).status;
  const goalWall = async () => (await get(`${preview.url}/api/intake/goals-2027?include_test=1`, { headers: { 'x-wp-network-os-intake-secret': preview.secret } })).json();
  const card = async (goal) => (await goalWall()).goals.find((g) => g.goal === goal);
  await openMenu('2027 Goals');
  step(await page.getByText('No offers yet').waitFor({ timeout: 10000 }).then(() => true, () => false), '2027 Goals: the empty state says what will appear');
  const guest = (ref, name, email, goal) => goalDoor({ submission_id: ref, host: 'preview.joinwestpeek.com', name, email, city: 'Memphis', describe: 'creative', goal, intro_opt_in: true, offer_help: true, wall_status: 'shown', test: true });
  step(await guest('fr_goal_1', 'TEST Owner', 'test-owner@example.com', 'TEST: open a neighborhood bakery') === 200 && await guest('fr_goal_2', 'TEST Helper', 'test-helper@example.com', 'TEST: run a marathon') === 200, '2027 Goals: two TEST goals are saved');
  step(await goalDoor({ kind: 'wants', submission_id: 'fr_goal_1', email: 'test-owner@example.com', wants: ['dinner'], ways: [] }) === 200 && await goalDoor({ kind: 'details', submission_id: 'fr_goal_1', email: 'test-owner@example.com', next_step: 'TEST: a first order', industry: 'TEST: food' }) === 200, '2027 Goals: both question steps are saved');
  step(await goalDoor({ kind: 'wants', submission_id: 'fr_goal_2', email: 'test-helper@example.com', wants: [], ways: ['advice'] }) === 200, '2027 Goals: how the helper could help is saved');
  const goalId = (await card('TEST: open a neighborhood bakery')).goal_id;
  step(await goalDoor({ kind: 'offer', submission_id: 'fr_offer_1', goal_id: goalId, ref: 'fr_goal_2', email: 'test-helper@example.com', test: true }) === 200, '2027 Goals: one tap saves a TEST offer');
  const reopen = async () => { await page.reload(); await openMenu('2027 Goals'); await page.getByRole('heading', { name: /TEST Helper → TEST Owner/ }).waitFor(); };
  await reopen();
  step(await page.getByText('A dinner with the right people').isVisible() && await page.getByText('TEST: a first order').isVisible(), '2027 Goals: the answers show with the person');
  step(await page.getByRole('heading', { name: /🚩 TEST Helper → TEST Owner/ }).isVisible() && await page.getByText('Can help by: Offer advice.').isVisible() && await page.getByText('test-helper@example.com').first().isVisible(), '2027 Goals: the offer is flagged with who, their email and how');
  await page.getByRole('button', { name: /^Mark Matched:/ }).click();
  await page.getByText('Marked Matched. Their card on the wall says so.').waitFor();
  await reopen();
  step(await page.getByRole('button', { name: /^Undo Matched:/ }).isVisible() && (await card('TEST: open a neighborhood bakery')).matched === true, '2027 Goals: after a reload it is Matched, and the wall card says so');
  step(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), '2027 Goals: fits a 390px phone with no sideways scroll');
  const shots = process.env.GOALS_SHOTS_DIR;
  if (shots) {
    await page.screenshot({ path: `${shots}/goals-390.png`, fullPage: true });
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.screenshot({ path: `${shots}/goals-1280.png`, fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
  }
  step(errors.length === 0, `no page errors (${errors.join(' | ') || 'none'})`);
} finally {
  await browser.close();
  await preview.close();
}

console.log(`FIRST_RUN OK network-os ${steps.length} steps${deployed ? ` (deployed ${deployed} + signed-in session on the built app)` : ' (signed-in session on the built app; no --url)'}`);
