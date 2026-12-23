# Environment Variables

Do not commit real secret values.

## Core runtime

Required production runtime variables include:

- `APP_SESSION_SECRET`
- `ADMIN_EMAIL_ALLOWLIST`
- `GOOGLE_CLIENT_ID`
- `GOOGLE_CLIENT_SECRET`
- `GOOGLE_REDIRECT_URI`
- `GOOGLE_SHEET_ID`
- `GOOGLE_SERVICE_ACCOUNT_EMAIL`
- `GOOGLE_PRIVATE_KEY`
- `GOOGLE_PRIVATE_KEY_ID`
- `GOOGLE_CLOUD_PROJECT_ID`
- `TOKEN_ENCRYPTION_SECRET`
- `ANTHROPIC_API_KEY`
- `AI_PROVIDER`
- `APP_BASE_URL`
- `PITCH_LAB_SHARED_SECRET`
- `WP_NETWORK_OS_INTAKE_SECRET`
- `TURNSTILE_SECRET_KEY` (secret) and `TURNSTILE_SITE_KEY` (plain variable): Turnstile switches on when its two keys are set. Both unset: the public event form `/e/<slug>` runs on the KV limits and the existing-email review queue alone (logs `TURNSTILE_NOT_CONFIGURED`, no widget). Only one set: the form is closed (503)
- `EVENT_FORM_LIMITS`: a KV namespace binding (not a variable) for that form's rate limits; the form stays closed (503) without it (RUNBOOK.md, "Public event form guard")

Optional provider variables include:

- `GOOGLE_SPEECH_LOCATION`
- `GMAIL_TRIGGER_PHRASE`
- `ACCEPTED_TRIGGER_ALIASES`
- `PITCH_LAB_ALLOWED_ORIGIN`
- `WP_NETWORK_OS_INTAKE_ALLOWED_ORIGINS`

## Site form intake door

`POST /api/intake/site-form` is the default destination for every West Peek
website form (the three sites in `join-west-peek-main`, and Pitch Lab). It
writes the `contacts` tab.

- `WP_NETWORK_OS_INTAKE_SECRET` — the shared secret, presented by the caller in
  the `x-wp-network-os-intake-secret` header. The SAME value is set as a Pages
  secret on `west-peek-network-os`, `join-west-peek-main`, `west-peek-ventures`,
  `west-peek-productions` and `west-peek-pitch-lab`, and is held in the West Peek
  OS vault under the same name. Under 16 characters is treated as unconfigured
  and the door answers 503.
- `WP_NETWORK_OS_INTAKE_ALLOWED_ORIGINS` — optional, comma separated. ADDS to
  the allow-list constant `SITE_FORM_ALLOWED_HOSTS` in
  `functions/_shared/siteFormContact.ts`; it never replaces it. An absent
  `Origin` header is allowed, because a server-to-server call from a Pages
  Function sends none — the shared secret is the real gate.

The name is vendor-prefixed (`WP_NETWORK_OS_`) so it can never collide with a
reserved runtime name. `/api/health` reports the door's readiness under
`siteFormIntake`, because the calling sites deliberately still answer the
visitor `ok:true` when only the email succeeded.

`ANTHROPIC_API_KEY` (9 Dec 2026): the Pages secret holds West Peek's own Anthropic key (the info@westpeek account, vault `WP_ANTHROPIC_API_KEY`), so Network OS Claude calls bill West Peek. The name stays `ANTHROPIC_API_KEY`; the value is set from the vault, never typed.

Claude model ids are not environment values. They live in `functions/_shared/modelPlan.ts`, taken from the Boss OS model plan (`src/shared/models/chains.json`). Any `ANTHROPIC_MODEL` or `ANTHROPIC_VISION_MODEL` still set on Cloudflare is ignored.

## Google private key formats

`GOOGLE_PRIVATE_KEY` supports:

- standard PEM
- escaped-newline PEM
- quoted PEM
- service-account JSON containing `private_key`

Malformed values return the controlled error code:

`GOOGLE_PRIVATE_KEY_INVALID_FORMAT`

## Tier 4 deployed proof

Tier 4 is postdeploy-only and requires explicit deployed runtime inputs:

- `POSTDEPLOY_BASE_URL`
- `PLAYWRIGHT_BASE_URL`
- `SMOKE_BASE_URL`
- `TIER4_ULTIMATE_LIVE_PROOF=1`
- `WEST_PEEK_E2E_RUN_ID`
- `TIER4_AUTHENTICATED_STORAGE_STATE` or `PLAYWRIGHT_STORAGE_STATE`

Provider-specific live lanes may additionally require:

- `LIVE_GMAIL_TRIGGER_E2E=1`
- `LIVE_GMAIL_TRIGGER_EVIDENCE_ID`
- operator-seeded Gmail messages containing the run ID
- `GOOGLE_SHEETS_LIVE_E2E=1`
- `TIER4_AI_OCR_VOICE_E2E=1`
- `TIER4_ALLOW_CONTROLLED_UNAVAILABLE=1` only when controlled provider-unavailable behavior is the intended proof mode
- `PITCH_LAB_SHARED_SECRET`

Authenticated storage-state files belong under `.auth/` and must never be committed.

## Fresh Google Sheets readback

The authenticated snapshot endpoint supports:

`/api/sheets/snapshot?fresh=1`

This bypasses the short-lived snapshot cache so Tier 4 can prove immediate Google Sheets write/readback behavior. Normal application reads may continue using the cache.

## Test-only provider controls

- `APP_ENV=test`
- `AUTH_PROVIDER=test`
- `DATA_PROVIDER=fixture`
- `GMAIL_PROVIDER=fixture`
- `SHEETS_PROVIDER=local-adapter`

These values are valid only in local/test runtime. Fixture or test-auth activation on a production/non-local hostname must hard-fail.

## Auth-state vault controls

- `AUTH_STATE_VAULT_PATH` — optional external encrypted auth-state path override.
- `AUTH_STATE_LOCAL_PATH` — optional disposable repo-local storage-state path override.
- `HALLMARK_RUNNER` — optional Hallmark runner path override.
- `HALLMARK_BASE_URL` — optional Hallmark target URL override; defaults to the deployed Pages URL.

## Auth-state capture controls

- `AUTH_CAPTURE_URL` — explicit deployed HTTPS URL used by `npm run auth:capture`; defaults to the production Pages URL.
- `AUTH_CAPTURE_OVERWRITE=1` — permits intentional replacement of an existing local storage-state file when refreshing an expired or revoked session.
- `AUTH_STATE_LOCAL_PATH` — optional override for the disposable restored/captured Playwright storage-state path.
- `AUTH_STATE_VAULT_PATH` — optional override for the external encrypted canonical vault path.
