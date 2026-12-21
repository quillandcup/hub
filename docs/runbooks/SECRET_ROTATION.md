# Secret Rotation Runbook

> **Status:** living. **Last reviewed:** 2026-12-20. Review: yearly. Kept up to date with the code; if it is wrong, fix it.

Steps to rotate the project's secrets and credentials after an exposure or as routine hygiene. When to use this: after any credential exposure (a leaked `.env` file, a secret dumped into
a session log, a compromised laptop, etc.), or routine rotation hygiene. Written up after a
real incident on 2026-09-25 where `.env.prod` was accidentally dumped in full, in plaintext,
into 16 local Claude Code session transcripts going back to late August.

See `config/env-vars.ts` at the repo root for the full list of vars, which are secrets, and
where each one is synced. See `docs/infrastructure/INTEGRATION_LINKS.md` for dashboard links to every
integrated service (this doc only covers rotation-specific steps, not general account
management).

<!-- START doctoc generated TOC please keep comment here to allow auto update -->
<!-- DON'T EDIT THIS SECTION, INSTEAD RE-RUN doctoc TO UPDATE -->

- [General process (every var)](#general-process-every-var)
- [Per-service rotation steps](#per-service-rotation-steps)
  - [Stripe](#stripe)
  - [Supabase](#supabase)
  - [Vercel](#vercel)
  - [Zoom](#zoom)
  - [Kajabi](#kajabi)
  - [Google Cloud (service account + OAuth)](#google-cloud-service-account--oauth)
  - [Slack](#slack)
  - [GitHub](#github)
  - [Sentry](#sentry)
  - [Checkly](#checkly)
  - [Resend](#resend)
  - [Self-generated secrets (no external dashboard)](#self-generated-secrets-no-external-dashboard)
- [Backfilling vars missing from the value files](#backfilling-vars-missing-from-the-value-files)
- [Gotchas learned the hard way (2026-09-25 incident)](#gotchas-learned-the-hard-way-2026-09-25-incident)

<!-- END doctoc generated TOC please keep comment here to allow auto update -->

## General process (every var)

1. **Rotate on the provider's side first.** Don't invent a new value yourself unless the var
   is self-generated (see below) -- most of these are provider-issued and won't authenticate
   until the provider's side actually changes too.
2. **Update the value file it lives in** -- `.env.shared` for credentials of accounts every
   environment shares (Zoom, Kajabi, Google, Slack), `.env.prod`/`.env.preview` for
   per-environment ones (Supabase, Stripe, self-generated secrets). See `docs/infrastructure/ENV_MANAGEMENT.md`.
3. **Sync:**
   ```bash
   # Scoped sync -- just the vars you rotated, production only (fast, low blast radius)
   pnpm env:sync --only=NAME1,NAME2 --target=production

   # Full Vercel sync -- every var, preview + production (e.g. after editing .env.shared)
   pnpm env:sync

   # GitHub Actions secrets (CHECKLY_*, SUPABASE_ACCESS_TOKEN, SUPABASE_DB_PASSWORD, VERCEL_*)
   pnpm env:sync:github

   # Supabase Vault (CRON_INTERNAL_SECRET only, read by pg_cron -- not covered by the above)
   pnpm env:sync:vault
   ```
4. **Trigger a deploy** -- push a commit to `main` (even a trivial one) or re-run the `CI`
   workflow. This is the actual test: `vercel pull`/`build`/`deploy` in the `deploy` job will
   fail loudly if a rotated value doesn't work, `push-migrations` will fail loudly if
   `SUPABASE_ACCESS_TOKEN`/`SUPABASE_DB_PASSWORD` don't work.
5. **Verify**: CI green, `curl https://hub.quillandcup.com/api/health`, and spot-check
   whatever feature actually exercises the rotated credential (see per-service notes below
   for how to confirm each one is genuinely working, not just present).

## Per-service rotation steps

### Stripe
- https://dashboard.stripe.com/apikeys -> Developers -> API keys -> Roll key.

### Supabase
- Personal access token (CI): https://supabase.com/dashboard/account/tokens
- DB password: https://supabase.com/dashboard/project/bxwtougjidectvjegdlr/settings/database
  -> **Reset database password**. The new password only works once you've actually clicked
  this -- pasting a self-invented value into `.env.prod` without resetting it on Supabase's
  side first fails with `password authentication failed for user "postgres"`.
- Anon / service role keys: https://supabase.com/dashboard/project/bxwtougjidectvjegdlr/settings/api
  -- **verify the rotation actually happened**, these are JWTs and it's easy to just copy the
  same unrotated value back. Decode the `iat` claim and confirm it's recent:
  ```bash
  node -e "console.log(new Date(JSON.parse(Buffer.from(process.argv[1].split('.')[1],'base64')).iat*1000))" "$KEY"
  ```

### Vercel
- https://vercel.com/account/tokens -> revoke the old token, create a new one **scoped to the
  Quill and Cup team, not to a specific project**. Project-scoped tokens can't run `vercel
  pull` (it needs to resolve org/user identity; only `vercel deploy` has a fallback for
  project-scoped tokens) -- this cost a full failed deploy cycle the first time. Verify before
  wiring it in:
  ```bash
  vercel whoami --token=<new-token>   # must print your username, not "User not found."
  ```

### Zoom
- https://marketplace.zoom.us/develop/apps/gcFgx-76S8aaL4AiYqaHng/credentials -- log in as
  **ania@quillandcup.com** -- regenerate Client Secret.
- Webhook Secret Token: same app, **Features -> Event Subscriptions** -> Secret Token (regenerate
  there). Production's value is a Vercel Secret and can't be pulled back out of Vercel -- copy
  it from Zoom (see "Backfilling vars missing from `.env.*`" below).

### Kajabi
- https://app.kajabi.com/admin/settings/public_api

### Google Cloud (service account + OAuth)
- Service account key: https://console.cloud.google.com/iam-admin/serviceaccounts?project=quillandcup
  -> `quill-cup-admin-portal@quillandcup.iam.gserviceaccount.com` -> **Keys** tab -> **Add Key**
  -> download the new JSON, paste its full contents into `GOOGLE_SERVICE_ACCOUNT_KEY` ->
  confirm the new key works -> only then delete the old key ID from that page.
- Want to rename the account (e.g. to something Hedgie-Hub-specific instead of
  `admin-portal`)? Do that as its **own separate task**, not bundled into an urgent rotation --
  Google Calendar access is granted by sharing the calendar with a specific service account
  email, so a new account needs the calendar re-shared, and it's easy to forget that step and
  quietly break calendar sync.
- OAuth client secret: https://console.cloud.google.com/apis/credentials?project=quillandcup
  -> find the OAuth 2.0 Client ID -> reset/add a secret.

### Slack
**The bot's rotating token.** Billie Bot has no `SLACK_BOT_TOKEN` environment variable: its token is a 12-hour credential kept in Vault (`slack_bot_token`) that the Hub refreshes by itself (`src/lib/slack-bot-token.ts`; the refresh lease is `slack_token_refresh_claim`; by hand: `pnpm slack:bot-token`). Slack's opt-in to token rotation (`token_rotation_enabled` in `config/slack-app-manifest.yml`, on since 2026-10-29) can't be undone, and the bot moved onto it on 2026-11-01, so there is nothing to rotate by hand and no uninstall. Refresh tokens are single-use, so two refreshes at once would lose the credential: a refresh runs under a lease row (one holder at a time, 60 seconds, runs out if the holder dies); everyone else keeps using the token they have (still valid when refreshing starts) or waits a few seconds, and the holder reads the stored credential again after winning, in case a refresh finished just before. The new pair is stored with retries before anything else, since the old refresh token is spent the moment Slack answers.

- **Alerts**: a problem with the bot token (a refresh that fails near expiry, a refreshed token that can't be stored, or an expired one) goes to Sentry and as an operations alert that doesn't depend on the bot: #hub-alerts when the bot still works, an email to `ALERTS_EMAIL` when it doesn't (rate-limited to one per ten minutes per kind).
- **Check**: `pnpm slack:bot-token status` shows an expiry that moves forward about every 11 hours; the Vercel logs show no `Refreshing the Slack bot token failed` or `CRITICAL` lines; an admin test notification (`/admin/notifications`) reaches Slack.
- **If the refresh token is lost** (`invalid_refresh_token` in the logs, a `CRITICAL` line, an alert email, or the bot answering `invalid_auth`): sign in as an admin and open `/api/oauth/slack/bot/start`. It sends you to Slack to approve Billie Bot, and Slack returns to the member-connect callback, which recognises the `bot.` state, checks the workspace, trades the code for a fresh access and refresh token and stores them (`src/lib/slack-bot-install.ts`). No dashboard step: an app with token rotation on has no Reinstall button. This happened on 2026-11-01 after a save bug (#784) spent the stored refresh token. The fallback if that flow is itself broken is `pnpm slack:bot-token seed --confirm`, pasting a token pair obtained some other way (checked with Slack before storing).
- Never `auth.revoke` the bot's token: that uninstalls the app and removes it from every channel (each private channel and group DM then needs a member to run `/invite @Billie Bot`).
- **Signing secret** (`SLACK_SIGNING_SECRET`): https://api.slack.com/apps/A0AS93BKT09/general
  -> App Credentials -> Regenerate. Events, interactions and `/hub` are rejected between the
  regenerate and the resync+redeploy.
- **App configuration refresh token** (`SLACK_CONFIG_REFRESH_TOKEN`, used only by CI's
  `push-slack-manifest` job): https://api.slack.com/apps -> "Your App Configuration Tokens"
  -> Generate Token, then `gh secret set SLACK_CONFIG_REFRESH_TOKEN --repo quillandcup/hub`
  with the refresh token (`xoxe-...`). This is not the app's "App-Level Tokens" section, and
  it isn't synced from `.env.prod`: CI replaces it on every run. See `docs/infrastructure/SLACK_MANIFEST.md`.

### GitHub
- `SLACK_ALERTS_WEBHOOK_URL` (GitHub Actions secret, used by the scheduled scan workflows, for example `.github/workflows/osv-scan.yml`, to post to #hub-alerts when one finds something): a Slack incoming webhook for that one channel. It can only post there. It belongs to Billie Bot's installation (the `incoming-webhook` scope in `config/slack-app-manifest.yml`); setup is under "The #hub-alerts webhook" in `docs/infrastructure/SLACK_MANIFEST.md`. To rotate: open the app's Incoming Webhooks page (api.slack.com/apps/<`SLACK_APP_ID`>), revoke the webhook and add a new one for #hub-alerts, then `gh secret set SLACK_ALERTS_WEBHOOK_URL --repo quillandcup/hub` again. Until it is set the step does nothing.
- `GH_TOKEN_SLACK_MANIFEST`: https://github.com/settings/personal-access-tokens -> generate a
  fine-grained token, resource owner `quillandcup`, only this repository, **Secrets: Read and
  write**. Put it in `.env.shared`, run `pnpm env:sync:github`, then delete the old token on
  that page. It has an expiry date; the Slack manifest job fails once it passes.
- `GH_TOKEN_AUTO_MERGE`: same page, fine-grained, resource owner `quillandcup`, only this
  repository, **Contents: Read and write** and **Pull requests: Read and write**. Put it in
  `.env.shared`, run `pnpm env:sync:github` (it writes both the Actions and the Dependabot
  secret), then delete the old token. Once it expires, new PRs stop getting auto-merge
  enabled (the Auto-merge workflow fails).
- `GH_TOKEN_DISPOSABLE_EMAIL_DOMAINS`: the same page and the same settings as `GH_TOKEN_AUTO_MERGE`, as a
  separate token. It is used only by `disposable-email-domains.yml` (the weekly temp-mail
  domain refresh PR), so it can be rotated or revoked without touching auto-merge. Put it in
  `.env.shared`, run `pnpm env:sync:github --only=GH_TOKEN_DISPOSABLE_EMAIL_DOMAINS` (Actions secret only),
  then delete the old token. Once it expires, the weekly refresh job fails and no PR is opened.

### Sentry
- https://quillandcup.sentry.io/settings/auth-tokens/ (org slug is `quillandcup` -- matches
  `next.config.ts`'s `withSentryConfig({ org: "quillandcup" })`).
- Org-level tokens only offer one scope preset, `org:ci` (bundles Source Map Upload + Release
  Creation + Code Mappings) -- there's no picker, that's the only option.
- **A token existing and being wired in does not mean uploads are working** -- failures here
  are silent by design (see the comment above `withSentryConfig(...)` in `next.config.ts`).
  Verify by checking the next deploy's `Build project artifacts` CI log for a real
  `Source Map Upload Report` listing files with debug IDs. If you instead see `Warning: No
  auth token provided` or the report step is just missing, the token isn't actually working
  even if the build succeeds.

### Checkly
- https://app.checklyhq.com/settings/user/api-keys

### Resend
- https://resend.com/api-keys (the key needs full access: the nightly email import lists sent emails)
- `RESEND_WEBHOOK_SECRET`: https://resend.com/webhooks -> the webhook posting to `/api/webhooks/resend` -> signing secret. Rotating it: Resend accepts both secrets' signatures for a while, but this route checks only the one it has, so sync the new value (`pnpm env:sync --only=RESEND_WEBHOOK_SECRET`) right after rotating.

### Self-generated secrets (no external dashboard)
`SUDO_SECRET`, `CRON_SECRET`, `CRON_INTERNAL_SECRET` and `WRAPPED_SHARE_SECRET` (a comma separated list of keys: append to rotate, blank a slot if one leaks, never reorder; see `docs/architecture/SHARING.md`, "Rotating the key") aren't tied to any provider -- just
generate a fresh one and paste it in:
```bash
openssl rand -hex 32
```
`CRON_INTERNAL_SECRET` additionally needs `pnpm env:sync:vault` (pg_cron reads it from
Supabase Vault, not from Vercel's `process.env`).

## Backfilling vars missing from the value files

`pnpm env:sync` lists every var it skipped and the file(s) it expected it in (it leaves
Vercel's copy alone, and exits non-zero so the gap stays visible). To fill one in:

- **Config-type values** can be copied out of Vercel -- pull to a throwaway file, copy the line,
  delete it:
  ```bash
  npx vercel env pull /tmp/vercel-prod.env --environment=production --yes
  rm /tmp/vercel-prod.env
  ```
- **Secret-type values** come back as `[SENSITIVE]`, so they have to come from the provider
  (per-service sections above) or be generated (`openssl rand -hex 32` for self-generated ones;
  use a different value for preview than production).
- **GitHub Actions credentials** (`pnpm env:sync:github`) can't be read back from GitHub
  either -- create a new token at the provider, put it in `.env.prod`, sync, then revoke the old one.

## Gotchas learned the hard way (2026-09-25 incident)

1. **A file-editing tool with no prior read baseline can dump an entire file into the session
   transcript.** The harness shows a full diff when it has nothing to diff against -- this is
   how `.env.prod` ended up in plaintext across 16 local session logs from one `sed` call.
   Read a file once, safely, before any edit tool touches it for the first time in a session.
2. **A Vercel Secret can't be read back by anyone, including `vercel pull`, which writes the
   literal `"[SENSITIVE]"` instead.** CI builds production from `vercel pull`, so any var the
   build reads must be Config: `NEXT_PUBLIC_*` vars get inlined into the client bundle, and a
   Sensitive one shipped `"[SENSITIVE]"` to every visitor's browser. Runtime-only secrets are
   fine as Secrets (prebuilt deployments get the real value at runtime), and build-only
   secrets like `SENTRY_AUTH_TOKEN` are GitHub secrets passed to the CI build step. Each var's
   `type` in `config/env-vars.ts` decides this, and `scripts/sync-to-vercel.ts` always passes
   it explicitly -- never rely on the CLI default (Secret for production/preview since CLI 59).
3. **Use the project's Vercel CLI (`npx vercel`), which must stay at v59+.** The devDependency
   used to be pinned at `^56.3.2`, which has no `--type` flag; `npx` picked it over the global
   CLI mid-rotation and briefly left `NEXT_PUBLIC_SUPABASE_ANON_KEY` unset in production. It's
   now `^60`, and `sync-to-vercel.ts` runs `npx vercel`, so no global install is needed. Don't
   downgrade it.
4. **Vercel tokens must be team-scoped, not project-scoped**, for the CI `pull`/`build`/
   `deploy` pattern -- see the Vercel section above.
5. **`SUPABASE_DB_PASSWORD` must actually be reset on Supabase's side**, not just edited in
   `.env.prod` -- see the Supabase section above.
6. **Supabase anon/service-role keys' `iat` claim is the only reliable freshness signal** --
   see the Supabase section above.
