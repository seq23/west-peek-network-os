# RUNBOOK — west-peek-network-os

Read this before changing anything. It is the file an AI employee (Porter in West Peek OS,
Danielle in Boss OS) reads at plan time; keep the paths and scripts named here current. It points at the deeper runbooks rather than
repeating them.

## What this repo is
**West Peek Network OS** — the private relationship app over the master network Google Sheet.
Partners call it "network os", "Network OS", "the network", "the network app" or "the contacts
sheet app".

| | |
|---|---|
| Hosting | Cloudflare **Pages** project `west-peek-network-os` (not a Worker); `wrangler.toml` sets `pages_build_output_dir = "dist"` |
| Hosts | https://network.joinwestpeek.com (custom domain) and https://west-peek-network-os.pages.dev |
| UI | Vite + React in `src/` (`src/ui/App.tsx`, `src/ui/Instructions.tsx`), built by `npm run build` into `dist/` |
| API | Pages Functions in `functions/`; auth gate in `functions/_middleware.ts`; Sheets I/O in `functions/_shared/sheets.ts` |
| Data | Google Sheets tabs; the header contract is `_sheets_schema_contract.json` |
| Access | Google OAuth; who may sign in is `ADMIN_EMAIL_ALLOWLIST` in `wrangler.toml`. Signed out, `/` answers 401; `/api/health` is public |

**Other repos write through this one.** A change to these routes changes someone else's product:

| Route | Called by |
|---|---|
| `functions/api/intake/site-form.ts` | join-west-peek-main's lead handler — every West Peek website form lands on the `contacts` tab |
| `functions/api/intake/forms/[slug].ts`, `functions/api/intake/form-response.ts`, `functions/api/intake/give-take/index.ts`, `functions/api/intake/give-take/board.ts` | join-west-peek-main (`functions/_lib/network-os.mjs`): joinwestpeek.com/f/<form>, /update and Give and Take. Same shared secret as site-form |
| `functions/api/intake/member-count.ts` | join-west-peek-main (`fetchMemberCount`): the live number on the joinwestpeek.com Join button. A number only |
| `functions/api/intake/test-entries.ts`, `functions/api/intake/retention-proof.ts`, `functions/api/intake/fake-entry-check.ts` | only `scripts/community/door-ops.mjs` (the publish-time operations below), never a site |
| `functions/api/intake/pitch-lab.ts`, `functions/api/intake/pitch-lab-profile.ts` | west-peek-pitch-lab (see `docs/PITCH_LAB_HANDOFF_CONTRACT.md`) |
| `functions/api/sheets/snapshot.ts`, `functions/api/intake/create.ts` | West Peek OS's Network OS client |

`/api/health` (`functions/api/health.ts`) reports the site-form door's readiness under `siteFormIntake`.

## Standing rules (from this repo's own docs — cite, don't invent)
- **Pitch Lab writes `intake_queue`, never `contacts`**; a human converts it
  (ADR-2026-06-16-INTAKE-BOUNDARY in `ARCHITECTURAL_DECISIONS.md`). **Website forms write `contacts`
  directly** and update an existing email rather than duplicate it (`functions/_shared/siteFormIntake.ts`).
- **Canonical columns only.** Writes use the headers in `_sheets_schema_contract.json`; the policy is
  validate-only, no silent header repair. Guard: `npm run validate:sheets-schema-contract`.
- **No plaintext secrets.** Secrets live in Cloudflare and the local encrypted bundle `secrets/network-os.local.env.gpg`
  (kept on disk, no longer tracked by git);
  `docs/secrets-and-cloudflare.md` is the procedure. Guard: `npm run validate:secrets`.
- **The allowlist is configuration in `wrangler.toml`.** Add the plaintext var and deploy BEFORE
  deleting any encrypted secret of the same name, or production locks everyone out (comment in
  `wrangler.toml`).
- **One deploy path.** Cloudflare's Git integration is the only deployer; no Wrangler deploy
  workflow in GitHub (`docs/runbooks/deployment-cloudflare.md`).
- **Every validator is admitted.** A new `validate`/`test`/`smoke`/`audit` script needs a row in
  `_validator_admission_register.json`; to run in CI
  it also needs a tier1 row in `_repo_validation_matrix.json`. Every Markdown file needs a row in
  `docs/DOCS_CONSOLIDATION_MAP.md`.
- **Branches are `work/*`; merge only when every check is green, never `--admin`** (`AGENTS.md`).
- **Ask, don't decide**: who is on the allowlist, brand, copy meaning, anything that changes which
  tab a caller's data lands on. Code, tests, validators, docs: decide and record in the PR.

## The 2027 goal wall (Scooter, 24 and 25 Dec 2026)
- One screen, **2027 Goals** (`src/ui/Goals2027.tsx`), and two doors: `functions/api/intake/goals-2027.ts` (joinwestpeek.com,
  shared secret) and `functions/api/goals-2027.ts` (signed-in partners). Tabs `goals_2027`, `goals_2027_extras`,
  `goals_2027_wants`, `goals_2027_needs`, `goals_2027_need_told`, `goals_2027_help_offers`, made on first use; an existing tab is never
  altered (`goals_2027_actions`, below, is added by hand). (`goals_2027_offers` may exist from preview testing; it holds TEST rows only and nothing reads it.)
- **What they need help with** is on the wall for every goal whose sender was told it would be (Scooter, 27 Dec
  2026): the form sends `need_public`, saved as a row in `goals_2027_need_told`. A goal with no such row shows its
  need only if it ticked introductions (what the older form promised).
- **Introductions and offers (Scooter, 28 Dec 2026):** only a goal whose sender ticked introductions takes an offer
  of help. The page shows no "Offer help" button on the others and an offer posted straight to the server is answered
  `not_open`; a blank answer counts as not ticked. The goal and its need still show, and offers saved earlier are kept.
- **A goal is saved last:** member, then need and marker, then the goal row, so a failed save never leaves a goal
  without its need. A save that fails and is never retried can leave a need row with no goal row; it holds no name
  or email, and it is never shown.
- **A row typed by hand with no `goal_id`** is not counted and not on the public wall. The partners' screen lists it
  first, with **Hide from this list**; hiding adds an actions line and writes nothing into the row. The line is matched
  to the row by its email, name, goal and `created_at`, so editing one of those cells lists the row again.
- **The app adds rows, it does not rewrite them** (one exception: a hide also writes one cell, below), for the goal
  tabs and for a contact who already exists: a changed
  answer (`goals_2027_extras`, `goals_2027_wants`, `goals_2027_needs`) or a changed contact is a newer row with the
  same `goal_id` or `contact_id`, and the newest by `updated_at` is the one read. So one person can have several rows.
  A newer contact row with a changed email still speaks for the person, and a guest using the old address is
  added to it without changing the email back.
- **Deletes are matched to the row at the moment they happen** (Remove a person, Clear TEST entries, retention, the
  retention proof). The app reads the tabs, chooses rows by what is on them (email, id, test mark, dates), and sends one
  `batchUpdate` that removes them on every tab together: all or none. The same batch creates a numbered marker on the
  spreadsheet (developer metadata `wp_delete_generation`), so a second app delete that read before the first one is
  meant to be refused ("Nothing was deleted…") and not run on old row numbers. That Google refuses a reused marker
  number is what its documentation implies; it has been tested against the in-memory sheet only, not real Google.
  Afterwards the tabs are read again: every chosen row is gone and no other row is. If that cannot be shown, the screen
  says it could not be confirmed. A row for the same person added during the delete is chosen on the next read and goes
  too (3 passes at most).
- **What a delete cannot prevent:** the Sheets API removes rows by position. If someone sorts or removes rows by hand,
  or a row is added above a chosen one, between the app's read and its delete (one round trip), the wrong row can be
  removed. The app then says it could not be confirmed; it does not stop it. Restore from the sheet's version history
  (File → Version history). Do not sort or delete rows by hand while a partner is deleting.
- **Deletes take only rows proven to be that person's** (or marked test, for Clear TEST): their email on the row, or
  the `goal_id` of a goal that carries it. A blank id never matches anything. Goal rows with no email, side-tab rows
  with no `goal_id`, and rows sharing a `goal_id` with someone else are kept and named on screen for a hand check.
- **Contacts are kept by those deletes.** To erase a person completely, also delete by hand every `contacts` row that
  has their `contact_id` (there can be several, and an older one may carry an older email).
- **Hide and put back add a line (28 Dec 2026):** each press appends one row to `goals_2027_actions` (`goal_id`,
  `action` hidden or shown, `at`, `by`). The newest line for a goal, by `at`, wins, so rows moving or a sorted tab do
  not change which line counts. A tie, an action other than `shown`, or a hidden line with no readable time reads as hidden. A goal
  with no line keeps what its rows' `wall_status` cells say (one `hidden` row of its `goal_id` is enough).
- **A hide also adds a marker row to `goals_2027`**, before the line: the `goal_id`, `wall_status` `hidden`, the
  times, and `test` for a TEST goal. Nothing about the person, and it is not a goal (never listed or counted), so a goal
  stays off the wall even if the actions tab is emptied or its lines are lost. No cell of a goal row is written, so rows
  moving during a press cannot hide another goal. One marker per goal; Remove a person and Clear TEST entries take it
  with the goal. A put back adds a line only, so the marker goes on saying `hidden` and the line outranks it: typing in
  a cell of a goal that has a line changes nothing, press the button. If the lines are lost, a goal that had been put
  back is hidden again until someone presses put back. Removing a goal by hand: its marker may be left, and shows nowhere.
- **A hide pressed while the first version of this tab was live (28 Dec 2026, from #54 until #55) has only its line.**
  Once, type `hidden` in the `wall_status` cell of each goal whose newest line is `hidden` and that has no `hidden` cell
  or marker (or put it back and take it off again).
- **`goals_2027_actions` is added by hand, once:** row 1 is `action_id, goal_id, offer_id, action, at, by,
  proof_run_id, proof_test_id, proof_fixture, proof_status, proof_created_at, proof_expires_at, proof_cleaned_at,
  proof_cleanup_run_id`. No page load creates it (an admin sheet maintenance run would). While it is missing or its
  header is wrong, the public wall and the partner list say they cannot be read, hide, put back and offers are
  refused, and new goals are still saved. **Never delete or clear rows in it:** the lines are the record of every put
  back and Matched mark, and of who pressed what.
- **Before rolling the app back** to a version from before this tab: it reads only the `wall_status` cells. Hides
  made by this version are already in them (a marker row hides its goal there too, and shows as a blank card on the
  partners' list). On each goal whose newest line is `shown`, delete its marker row and clear any `hidden` cell (or
  type `shown`), or it will be off the wall under the old version.
- **Questions:** what would help most, and how they could help (`wants`, `ways`); then next step, pain point, industry
  (`goals_2027_wants`) and work, LinkedIn, Instagram, website (`goals_2027_extras`).
- **An offer of help is one tap.** The helper is named by their own goal's reference and email, never by typed fields.
  It lands flagged on the screen and as a row in `goals_2027_help_offers` (who, their email, the goal, what they said they need, how they can help).
  The partner writes the introduction by hand and presses Mark Matched, which adds a `matched` or `unmatched` line to
  `goals_2027_actions`; the offer row is not rewritten, so its `matched` cell no longer changes. Typing `yes` in that
  cell still counts for an offer nobody has pressed the button on; after a press, the newest line wins.
- **No automated introductions for the wall:** a contact tagged `nye-2027-goals` is never suggested, drafted,
  submitted or sent an introduction (`functions/_shared/introScoring.ts`). This includes a person who was already in
  the network and then added a goal.
- Nothing on the goal wall sends any email. Proof: `npm run test:goals`; `npm run first-run` plays a one-tap offer and
  Matched (`GOALS_SHOTS_DIR=<dir>` also saves the screen at 390 and 1280px).

## Forms and Give and Take (Scooter, 28 Nov 2026)
- Two left-menu screens: **Forms** (`src/ui/Forms.tsx`) and **Give & Take** (`src/ui/GiveTake.tsx`), over the
  sheet tabs `forms`, `form_responses` and `give_take`. Rules live in `functions/_shared/community.ts` (pure),
  I/O in `functions/_shared/communityStore.ts`; screen APIs under `functions/api/forms/`, `functions/api/give-take/`,
  `functions/api/community/` (sign-in required).
- The three tabs are created on first use by `createMissingTabs` (`functions/_shared/sheets.ts`) when the sheet
  does not have them, with exactly their contract headers. An existing tab is never altered.
- **A change adds a row; nothing is rewritten in place** (edit, publish, close, reopen, Delete answers and its undo,
  approve or decline, introductions). The row with the newest `updated_at` for an id is the record, so `forms`,
  `form_responses` and `give_take` can hold several rows for one id. **Editing by hand:** change the newest row.
  **Removing by hand:** remove every row with that id, or an older version comes back. If someone else changes or
  deletes the same record at the same moment, the screen says so (409) and the press is not counted.
- **Before rolling the app back** to a version that does not read the newest row: it takes the first row of an id, so
  changes made since would appear undone. Delete the older rows of each id first.
- **Form answers and Give and Take asks/offers write `form_responses` / `give_take` plus an `intake_queue` item,
  never `contacts`** — a reviewer converts them in the Intake Queue (his item 3).
- Retention (his answers): answers 24 months after their form closes; asks and offers 12 months after they end;
  "Delete answers" has a 30-day undo; contacts are never deleted by it. It runs whenever either screen opens
  (at most every 6 hours per server) and on "Run the retention check now".
- Retention also runs from the doors joinwestpeek.com calls (form page, answer, ask/offer, board), through
  `retentionQuietly` (same 6-hour throttle per server and sheet; a failure is logged and never fails the door),
  so deletion happens on its dates with nobody opening Network OS and no scheduler.
- TEST entries (`test: true` from a joinwestpeek.com preview) show on the board when this Network OS is a branch
  preview, or when the secret-holding caller asks `GET /api/intake/give-take/board?include_test=1` (only a
  joinwestpeek.com PREVIEW sends it; the production site never does). "Clear TEST entries" deletes them.
- The Update template lives once, in `updateTemplate()` (community.ts); `GET /api/forms` serves it as
  `update_template` and the Forms screen's "Start from today's Update" uses it.

### The fake-entry run Scooter asked for before Give and Take opens (works after this lands)
This Network OS's branch previews cannot sign in (its preview environment holds no secrets), so the run uses
**production Network OS** with entries marked TEST:
1. **join-west-peek-main's part:** its PREVIEW environment points its Network OS calls at production
   (`WP_NETWORK_OS_PREVIEW_URL` accepting `https://network.joinwestpeek.com`, or the preview reading
   `WP_NETWORK_OS_INTAKE_URL`), sends `test: true` on every answer, ask and offer, and adds `?include_test=1` to
   its board read. Its production site never sends either.
2. On that joinwestpeek.com preview, every entry from a **real firm inbox we read** (an address at
   westpeek.ventures, joinwestpeek.com or westpeekproductions.com, e.g. `info@westpeek.ventures`, plus-addressed
   for the giver), so the 6-digit code really arrives and is typed in: fill a published form twice (newsletter box
   left unticked once, ticked once); send **two** TEST asks and, once one is approved, a TEST offer on it, each
   through the 6-digit email code.
3. In production Network OS (signed in): see each in the Intake Queue and in Forms / Give and Take; approve **both**
   TEST asks with the business-only tick; reload the preview's Give and Take board and see the approved words with
   no name; mark the ask with the offer introduced after both yeses, and leave the other approved; export asks and
   gives to CSV.
4. **Write the results:** `npm run community:fake-entry-check -- --env production --since <the run's date>
   --report <DELIVERABLES_DIR>/publish-results.md`. Read only. It checks, on the live sheet, each part Scooter
   named: saving (answers, asks, offer), the review queue (every entry has its Intake Queue item; asks approved by a
   named reviewer with the business-only tick), the board (an approved TEST ask with no name or address; the
   production board shows no TEST ask), introductions by hand (both yeses recorded), the 6-digit code (every ask,
   offer and ticked answer code-confirmed, to a firm inbox), the consent box ("no" unticked, "yes" ticked) and the
   exports (asks-and-gives and the form's answers carry every TEST entry). Each line is `Passed:` or `NOT CLEAN:`;
   a run with nothing in it is NOT CLEAN, never clean. The deletions are `community:retention-proof` (step 3 below).
5. "Clear TEST entries" in Network OS. The production board never showed a TEST ask at any step.

### Scooter's 1 Dec 2026 asks on this side
- **Member count** (`GET /api/intake/member-count`, `memberCount` in community.ts): the network list (`contacts`),
  latest state per `contact_id`, one per address, without archived/merged rows, active/cleaned proof fixtures or
  test entries (the word "test" in the name, company or address). Kept 60 s per server and cleared immediately on a
  new homepage sign-up, test-entry delete, or Network OS contact create/archive/restore/intake conversion. `npm run community:member-count -- --env production` prints it; add
  `--site https://joinwestpeek.com` and it also fails unless the live Join button source shows that number (LAND's live proof).
- **Clearing his named test entries at the publish** (`POST /api/intake/test-entries`,
  `matchNamedTestEntries`): a target is an exact address or a name, plus a window of at most 14 days. A row is
  deleted only when it is that person, made in that window, AND marked as a test; a contacts row must also have
  been made by a website form. Everything else that person has in that window is KEPT and reported (a real
  contact a test only updated stays). Dry run by default; `--apply` deletes, then a fresh read proves them gone.
  This is the only path that deletes `contacts` rows outside proof fixtures, and only on the partner's request.
  `npm run community:clear-test-entries -- --env production --targets '<json>' --include-flagged [--apply]`.
- **Retention proof on the live sheet** (`POST /api/intake/retention-proof`): writes TEST records either side
  of the 24-month and 12-month lines, runs the real retention rules, checks what went and what stayed, then
  removes every record it wrote. `npm run community:retention-proof -- --env production`.
- A student's **college** from the homepage sign-up lands in the contact's `context_summary` next to the role.

### What holds the joinwestpeek.com preview's count and TEST run, and the order at the publish
Checked 4 Dec 2026: this repo's branch preview answers `503 SHARED_SECRET_MISSING` on every `/api/intake/*`
door, and production answers `401` on `/api/intake/member-count` because the door is not on `main` yet. Adding
`WP_NETWORK_OS_INTAKE_SECRET` to the branch preview would **not** fix this: the preview environment holds no
Google credentials, so it cannot read the sheet (see the fake-entry run above). The real count and the TEST run
need **production Network OS carrying these doors**, so they run in this order at the publish (LAND):
1. This repo's PR lands first. The new doors only answer callers that hold the shared secret, and Give and Take
   stays closed on the site, so nothing a visitor sees changes yet.
Steps 2–5 each add `--report <DELIVERABLES_DIR>/publish-results.md`: door-ops appends what happened in plain
words (a failure as `NOT CLEAN: …`, never left out), and that one file is the results Scooter asked to be sent.
It names people and addresses, so it goes to him as a private deliverable, never into this public repo.
2. `npm run community:member-count -- --env production` gives today's real number (his 1 Dec question).
3. `npm run community:retention-proof -- --env production` proves the 24-month and 12-month deletions live.
4. `npm run community:clear-test-entries -- --env production --targets '<json>' --include-flagged`. Dry run
   first; then `--apply` for his Saturday (28 Nov) TEST sign-up under his name and Sunday's (29 Nov) Test
   Company entries, by the address in his 1 Dec email. A fresh read proves they are gone.
5. join-west-peek-main lands. Its live check runs `community:member-count -- --site https://joinwestpeek.com`
   so the Join button's number is proven to match.
6. The fake-entry run above, ending with `community:fake-entry-check -- --env production --report
   <DELIVERABLES_DIR>/publish-results.md`, which appends its results to the same file. Give and Take opens only
   after that file has no NOT CLEAN line, he has the results, and he approves the privacy words.

## Public event form guard (`/e/<slug>`, 23 Dec 2026 security review)

The public event form is open to anyone with the link, so it is gated before it writes anything:

- **Turnstile switches on when its two keys are set.** Both set: Turnstile is enforced exactly as below. Both unset: the form
  runs WITHOUT the Turnstile step (no widget, no script), the KV limits and the existing-email review queue still apply, and
  each request logs the warning `TURNSTILE_NOT_CONFIGURED`. Only one of the two set is a misconfiguration: the form is CLOSED
  (503) and the log names the missing key. A missing `EVENT_FORM_LIMITS` KV binding always closes the form (503).
- **Settings in the Cloudflare Pages project (a missing KV binding, or half the Turnstile pair, closes the form: 503, stop
  `EVENT_FORM_GUARD_NOT_CONFIGURED` in the Function log naming the missing one):** `TURNSTILE_SECRET_KEY` (secret), `TURNSTILE_SITE_KEY` (plain variable; the
  widget key for `network.joinwestpeek.com`), and a KV namespace bound as `EVENT_FORM_LIMITS` (`wrangler kv namespace create
  EVENT_FORM_LIMITS`, then bind it in `wrangler.toml` with the real id; that file is the source of truth for this project, so the
  dashboard cannot set plain variables or bindings). Production declares both there. The code never invents or
  prints any of them. Preview and local runs can use Cloudflare's published dummy keys (site `1x00000000000000000000AA`,
  secret `1x0000000000000000000000000000000AA` passes; `2x0000000000000000000000000000000AA` fails).
- **Order on a post:** event found, then settings present, then honeypot, then the fields, then the Turnstile check
  (server-side `siteverify`; unreachable or erroring ends in 503 `EVENT_FORM_TURNSTILE_UNAVAILABLE`, never accepted), then the
  limits (per IP 20 an hour and 60 a day, 1,000 a day for the whole form, in `EVENT_FORM_LIMITS_POLICY`; over a limit is 429;
  a KV error is 503 `EVENT_FORM_LIMITS_UNAVAILABLE`). The IP is hashed before it becomes a KV key.
- **An email that already has a contact is never rewritten from this form.** Anyone can type someone else's address, so the
  submission is kept in `event_attendees` and `intake_queue` as `pending_human_review` (`database_write_status`
  `held_existing_email_for_review`) and a person decides. The person typing sees the same thanks page either way.
- **Test submissions on `/e/<slug>`:** a name that starts with the capitals `TEST` (for example `TEST Ada`) is a test. It never
  creates or changes a contact, it is stored with `review_status` `archived` (out of the review list and the attendee list,
  restorable) and `proof_fixture` `true` / `proof_status` `test_submission`, and this form sends no email. If a future change
  adds an email here, a TEST submission may only email the developer's own inboxes, with TEST in capitals in the subject and
  body. After a test, leave the archived rows (they are marked) or delete them by id.
- **Proving the form with Turnstile ON needs a real browser.** A script cannot pass Turnstile and must not try: no
  bypass secret exists or should be added. Open the page, tick the widget, submit a `TEST` name, and read the two archived
  rows. A `post-land-check` POST without a token is refused by design once Turnstile is on. While Turnstile is OFF (no keys) a
  marked TEST post (name starting `TEST`) needs no CAPTCHA and can be scripted.
- Untracked on purpose: `secrets/*.gpg` and `artifacts/manual-gmail-seeds/` (kept on disk, in `.gitignore`).

## How to make a change
1. Branch `work/<slug>` off `main`.
2. Edit under `src/` or `functions/`. A change to an intake route updates its test in `tests/domain/`
   (`tests/domain/site-form-intake.mjs`, `tests/domain/pitch-lab-handoff.mjs`,
   `tests/domain/pitch-lab-profile-lead.mjs`) in the same PR.
3. Run the CI gate locally: `npm run validate:everything -- --tier=1` (what
   `.github/workflows/validate.yml` runs on every PR; the lanes are the tier1 rows of
   `_repo_validation_matrix.json`). Also `npm run typecheck` and `npm run build`.
4. Commit, push, open the PR. The Cloudflare bot posts a preview at
   `https://<hash>.west-peek-network-os.pages.dev`.
5. `~/bin/land <pr>` verifies green, squash-merges and watches `main` to a terminal state.
6. Prove it live: the "Cloudflare Pages" check-run on the merge commit succeeded
   (`gh api repos/seq23/west-peek-network-os/commits/<sha>/check-runs`), then
   `curl -s https://network.joinwestpeek.com/api/health` answers `"ok": true` and
   `curl -sI https://network.joinwestpeek.com/` answers 401. The full deployed check is
   `POSTDEPLOY_BASE_URL=https://network.joinwestpeek.com npm run postdeploy:smoke`.

## How it deploys
Cloudflare Pages builds `main` on every push; no GitHub workflow deploys. Postdeploy and live
provider proof: `docs/runbooks/deployment-cloudflare.md`, `docs/operations/DEPLOYMENT_AND_POSTDEPLOY_RUNBOOK.md`,
`POSTDEPLOY_REAL_PROVIDER_RUNBOOK.md`. Rollback: `ROLLBACK_AND_CONTAINMENT_RUNBOOK.md`. Sheet
trigger incidents: `docs/SHEETS_TRIGGER_RECOVERY_RUNBOOK.md`. Full release lifecycle:
`TERMINAL_RELEASE_RUNBOOK.md`, `REPO_UPDATE_LIFECYCLE.md`.

## Guards, and what each pins
| Script | Pins |
|---|---|
| `scripts/validate-everything.mjs` | runs every tier1 row of `_repo_validation_matrix.json`; any HARD FAIL fails CI |
| `tests/domain/event-form-guard.mjs` (in `npm run test:event-database-intake`) | `/e/<slug>`: an existing email's contact is never overwritten, Turnstile and limits fail closed, TEST names stay out of contacts, maintenance writes are formula-escaped |
| `tests/domain/site-form-intake.mjs` | the site-form door's mapping, secret gate, origin allow-list and update-not-duplicate |
| `tests/domain/pitch-lab-handoff.mjs` | the Pitch Lab handoff endpoints and their contract docs stay in step |
| `scripts/sheets/validate-schema-contract.mjs` | writes use canonical sheet headers |
| `tests/integration/trigger-sheet-safety.mjs` | Gmail trigger to sheet writes stay safe (`npm run validate:trigger-sheet-proof`) |
| `scripts/check-no-plaintext-secrets.mjs` | no plaintext secrets committed |
| `tests/domain/community-forms-give-take.mjs` (`npm run test:community`) | Forms and Give and Take end to end on the shipping handlers over an in-memory sheet: gates, draft/publish/close, the FORM contract, answers to review not contacts, the anonymous board, both-yes intros, exports, retention, TEST clearing, outages, and rows added, moved or deleted in the middle of a delete or a change |
| `tests/domain/door-ops-site-check.mjs` (in `npm run test:community`) | door-ops' `--site` Join-button check, and that `--report` writes every outcome for Scooter, a failure as NOT CLEAN, a local run never called live; the fake-entry check's full list, a missing step or no run at all as NOT CLEAN |
| `scripts/community/first-run.mjs` (`npm run first-run -- --url <preview>`) | a deployed Network OS keeps its sign-in and door gates; then Scooter's first session in a real browser on the built app (fake sheet): make, save, reload, publish a form, see a TEST answer; approve a TEST ask, reload, board carries no name. Prints `FIRST_RUN OK` |

Prove a new guard negatively before merging: plant the defect, watch it fail, remove it.

## Porter may run

Derived by Porter from this repo's `package.json` because the RUNBOOK had no such section. Edit it freely — a human's list here wins over the derivation, and a job that needs a data-op the repo lacks writes the script and names it here in the same PR.

- `build` — `tsc -b && vite build`
- `first-run` — `node scripts/community/first-run.mjs` (pass `--url <preview>`)
- `test:community` — `node tests/domain/community-forms-give-take.mjs`
- `community:member-count` — `node scripts/community/door-ops.mjs member-count` (`--env production|local`; prints the Join button's real number; `--site <https origin>` also proves the site shows it)
- `community:clear-test-entries` — `node scripts/community/door-ops.mjs clear-test-entries` (`--targets '<json>' [--include-flagged] [--apply]`; dry run unless `--apply`)
- `community:retention-proof` — `node scripts/community/door-ops.mjs retention-proof` (TEST records either side of the 24- and 12-month lines, real rules, all removed after)
- `community:fake-entry-check` — `node scripts/community/door-ops.mjs fake-entry-check` (read only; `--since <date>`; the fake-entry run's results, each check PASS or NOT CLEAN)
- All four `community:*` door-ops take `--report <file.md>`: the plain-words results for Scooter, appended per run
- `community:local-preview` — `node scripts/community/local-preview.mjs` (local app over a fake sheet; never a real one)
- `test:ai-helper-approval-flow` — `node tests/integration/ai-helper-approval-flow.mjs`
- `test:contact-list` — `node --experimental-strip-types tests/domain/contact-list.mjs`
- `test:critical-ui-data-flow` — `node tests/integration/critical-ui-data-flow.mjs`
- `test:display-normalization` — `node --experimental-strip-types tests/integration/display-normalization.mjs`
- `test:domain` — `node tests/domain/workflows.mjs`
- `test:e2e` — `playwright test`
- `test:e2e:container` — `bash scripts/testing/run-container-playwright.sh`
- `test:e2e:container:xvfb` — `xvfb-run -a bash scripts/testing/run-container-playwright.sh`
- `test:e2e:coverage-required` — `playwright test tests/e2e/master-gauntlet.spec.ts tests/e2e/provider-failure-auth-mobile-edge.spec.ts tests/e2e/public-event-and-pitchlab.spec.ts --trace on --workers=1`
- `test:e2e:google-private-key-contract` — `playwright test tests/e2e/google-private-key-contract.spec.ts --trace on --workers=1`
- `test:e2e:live` — `playwright test tests/e2e/network-os.live.spec.ts --trace on --workers=1`
- `test:e2e:live-gmail` — `playwright test tests/e2e/live-gmail-trigger-ingestion.spec.ts --trace on --workers=1`
- `test:e2e:live-gmail-forward-only:real` — `LIVE_GMAIL_FORWARD_ONLY_E2E=1 playwright test tests/e2e/live-gmail-forward-only-runtime.spec.ts --trace on --workers=1`
- `test:e2e:live-gmail:real` — `LIVE_GMAIL_TRIGGER_E2E=1 playwright test tests/e2e/live-gmail-trigger-ingestion.spec.ts --trace on --workers=1`
- `test:e2e:local-functions-headed` — `PLAYWRIGHT_HEADED=1 playwright test tests/e2e/provider-failure-auth-mobile-edge.spec.ts tests/e2e/public-event-and-pitchlab.spec.ts --headed --trace on --workers=1`
- `test:e2e:local-headed` — `PLAYWRIGHT_HEADED=1 playwright test tests/e2e/master-gauntlet.spec.ts tests/e2e/network-os.spec.ts --headed --trace on --workers=1`
- `test:e2e:master-gauntlet` — `playwright test tests/e2e/master-gauntlet.spec.ts --trace on --workers=1`
- `test:e2e:maxdepth` — `playwright test tests/e2e/network-os.spec.ts --trace on --workers=1`
- `test:e2e:maxdepth-headed` — `PLAYWRIGHT_HEADED=1 playwright test tests/e2e/master-gauntlet.spec.ts tests/e2e/network-os.spec.ts tests/e2e/provider-failure-auth-mobile-edge.spec.ts --headed --trace on --workers=1`
- `test:e2e:public-pitchlab-real` — `playwright test tests/e2e/public-event-and-pitchlab.spec.ts --grep "postdeploy Pitch Lab signed profile and packet" --trace on --workers=1`
- `test:e2e:tier4-ultimate-live` — `TIER4_ULTIMATE_LIVE_PROOF=1 playwright test tests/e2e/tier4-ultimate-live-proof.spec.ts --trace on --workers=1`
- `test:environment-doctor` — `node scripts/testing/environment-doctor.mjs`
- `test:event-database-intake` — `node tests/domain/event-database-intake.mjs`
- `test:everything` — `npm run validate:predeploy:full`
- `test:everything:tier1` — `node scripts/run-test-everything-aggregate.mjs --tier=1`
- `test:everything:tier1:with-env` — `node scripts/run-with-temp-env.mjs -- npm run test:everything:tier1`
- `test:everything:tier2` — `node scripts/run-test-everything-aggregate.mjs --tier=2`
- `test:everything:tier2:with-env` — `node scripts/run-with-temp-env.mjs -- npm run test:everything:tier2`
- `test:everything:tier3` — `node scripts/run-test-everything-aggregate.mjs --tier=3`
- `test:everything:tier3:with-env` — `node scripts/run-with-temp-env.mjs -- npm run test:everything:tier3`
- `test:everything:unmatrixed` — `node scripts/run-test-everything-aggregate.mjs --tier=2 --include-unmatrixed`
- `test:everything:with-env` — `node scripts/run-with-temp-env.mjs -- npm run test:everything`
- `test:gauntlet:local` — `node --experimental-strip-types tests/integration/local-master-gauntlet.mjs`
- `test:gmail-forward-only-seed-generator` — `node tests/integration/forward-only-gmail-seed-generator.mjs`
- `test:hostile-trigger-sheet-regressions` — `node tests/integration/hostile-trigger-sheet-regressions.mjs`
- `test:latest-record` — `node --experimental-strip-types tests/integration/latest-record.mjs`
- `test:pitchlab-handoff` — `node tests/domain/pitch-lab-handoff.mjs`
- `test:pitchlab-profile-lead` — `node tests/domain/pitch-lab-profile-lead.mjs`
- `test:provider-architecture` — `node --experimental-strip-types tests/integration/provider-architecture.mjs`
- `test:site-form-intake` — `node tests/domain/site-form-intake.mjs`
- `test:trigger-sheet-safety` — `node tests/integration/trigger-sheet-safety.mjs`
- `test:web-contracts:mocked` — `node --experimental-strip-types tests/integration/mock-web-contracts.mjs`
- `test:with-env` — `node scripts/testing/with-test-env.mjs`
- `typecheck` — `tsc --noEmit`
- `validate:9c` — `npm run test:pitchlab-handoff`
- `validate:all` — `npm run validate:secrets && npm run validate:oauth-connect-contract && npm run validate:provider-error-contract && npm run validate:tier4-cleanup-contract && npm run test:ai-helper-approval-flow && npm run test:critical-ui-data-flow && npm run test:display-normalization && npm run test:latest-record && npm run test:contact-list && npm run validate:trigger-sheet-proof && npm run test:domain && npm run test:pitchlab-handoff && npm run test:pitchlab-profile-lead && npm run test:event-database-intake && npm run build`
- `validate:auth-state-vault` — `node scripts/validate-auth-state-vault-contract.mjs`
- `validate:container-snapshot-fallback` — `node scripts/testing/validate-container-snapshot-fallback.mjs`
- `validate:env` — `node scripts/validate-env.mjs`
- `validate:everything` — `node scripts/validate-everything.mjs --tier=1`
- `validate:final-tier` — `node scripts/run-test-everything-aggregate.mjs --tier=3`
- `validate:final-tier:with-env` — `node scripts/run-with-temp-env.mjs -- npm run validate:final-tier`
- `validate:oauth-connect-contract` — `node scripts/validate-oauth-connect-contract.mjs`
- `validate:provider-error-contract` — `node scripts/validate-provider-error-contract.mjs`
- `validate:provider-lanes` — `node scripts/validate-provider-lanes.mjs`
- `validate:release` — `npm run validate:all && npm run build`
- `validate:secret-policy` — `node scripts/testing/validate-secret-policy.mjs`
- `validate:secrets` — `node scripts/check-no-plaintext-secrets.mjs`
- `validate:sheets-schema-contract` — `node scripts/sheets/validate-schema-contract.mjs`
- `validate:tier4-cleanup-contract` — `node scripts/validate-tier4-cleanup-contract.mjs`
- `validate:trigger-sheet-proof` — `npm run test:trigger-sheet-safety && npm run test:hostile-trigger-sheet-regressions`
- `validate:triggers` — `node scripts/validate-trigger-product-promises.mjs`
