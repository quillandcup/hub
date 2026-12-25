# Integration Links

> **Status:** living. **Last reviewed:** 2026-12-25. Review: yearly. Kept up to date with the code; if it is wrong, fix it.

Dashboard links and quick facts for every external service the Hub integrates with, such as Zoom, Slack, Kajabi, Vercel and Supabase. These dashboards are hard to find — bookmark this file.

Rotating a credential (or all of them, after an exposure)? See `docs/runbooks/SECRET_ROTATION.md` for
the step-by-step per-service runbook — this file has the dashboard links, that one has the
"how to actually rotate it without breaking something" steps.

<!-- START doctoc generated TOC please keep comment here to allow auto update -->
<!-- DON'T EDIT THIS SECTION, INSTEAD RE-RUN doctoc TO UPDATE -->

- [Secrets at a glance](#secrets-at-a-glance)
- [Alert routing](#alert-routing)
- [Zoom](#zoom)
  - [Second Zoom account](#second-zoom-account)
- [Slack](#slack)
- [Google Calendar / Google Cloud](#google-calendar--google-cloud)
- [Kajabi](#kajabi)
- [Vercel](#vercel)
  - [Always-on tracing](#always-on-tracing)
- [Cloudflare (DNS) and Squarespace (registrar)](#cloudflare-dns-and-squarespace-registrar)
- [Supabase](#supabase)
- [Sentry](#sentry)
- [Checkly](#checkly)
  - [What the checks watch](#what-the-checks-watch)
  - [Adding a scheduled job (heartbeat monitor)](#adding-a-scheduled-job-heartbeat-monitor)
- [GitHub Actions](#github-actions)
- [Google Analytics](#google-analytics)

<!-- END doctoc generated TOC please keep comment here to allow auto update -->

## Secrets at a glance

Every secret, where to create or rotate it, and how the new value reaches where it's used.
Values live in `.env.shared` / `.env.prod` / `.env.preview` (gitignored); after changing one,
run the sync in the last column, then redeploy (`gh workflow run ci.yml --ref main`) for
Vercel values. `config/env-vars.ts` is the source of truth for which var goes where.

| Secret | Create / rotate it at | Then |
|---|---|---|
| `SUPABASE_SERVICE_ROLE_KEY` (and the public anon key) | https://supabase.com/dashboard/project/bxwtougjidectvjegdlr/settings/api | `pnpm env:sync` |
| `SUPABASE_ACCESS_TOKEN` | https://supabase.com/dashboard/account/tokens | `pnpm env:sync:github` |
| `SUPABASE_DB_PASSWORD` | https://supabase.com/dashboard/project/bxwtougjidectvjegdlr/settings/database -> Reset database password (`.env.prod` only) | `pnpm env:sync:github`, then re-link the local CLI (see Supabase below) |
| `ZOOM_CLIENT_SECRET` | https://marketplace.zoom.us/develop/apps/gcFgx-76S8aaL4AiYqaHng/credentials | `pnpm env:sync` |
| `ZOOM_WEBHOOK_SECRET_TOKEN` | https://marketplace.zoom.us/develop/apps/gcFgx-76S8aaL4AiYqaHng/event-subscriptions | `pnpm env:sync` |
| `ZOOM_SECONDARY_CLIENT_SECRET` | https://marketplace.zoom.us/develop/apps/_wPfwewARviVrZZZfUryWg/credentials (signed in to the second Zoom account) | `pnpm env:sync` |
| `ZOOM_SECONDARY_WEBHOOK_SECRET_TOKEN` | https://marketplace.zoom.us/develop/apps/_wPfwewARviVrZZZfUryWg/event-subscriptions (second Zoom account) | `pnpm env:sync` |
| `KAJABI_CLIENT_SECRET` | https://app.kajabi.com/admin/settings/public_api | `pnpm env:sync` |
| `GOOGLE_SERVICE_ACCOUNT_KEY` | https://console.cloud.google.com/iam-admin/serviceaccounts?project=quillandcup -> Keys | `pnpm env:sync` |
| `GOOGLE_OAUTH_CLIENT_SECRET` | https://console.cloud.google.com/apis/credentials?project=quillandcup | `pnpm env:sync` |
| `SLACK_SIGNING_SECRET` | https://api.slack.com/apps/A0AS93BKT09/general -> App Credentials -> Regenerate | `pnpm env:sync` |
| `SLACK_CONFIG_REFRESH_TOKEN` | https://api.slack.com/apps -> "Your App Configuration Tokens" (below the app list) -> Generate Token; copy the refresh token | `gh secret set SLACK_CONFIG_REFRESH_TOKEN --repo quillandcup/hub` (never synced: CI rewrites it every run) |
| `GH_TOKEN_SLACK_MANIFEST` | https://github.com/settings/personal-access-tokens -> fine-grained, owner `quillandcup`, this repo only, **Secrets: Read and write** | `pnpm env:sync:github` |
| `GH_TOKEN_AUTO_MERGE` | https://github.com/settings/personal-access-tokens -> fine-grained, owner `quillandcup`, this repo only, **Contents** and **Pull requests: Read and write** | `pnpm env:sync:github` |
| `GH_TOKEN_DISPOSABLE_EMAIL_DOMAINS` | https://github.com/settings/personal-access-tokens -> fine-grained, owner `quillandcup`, this repo only, **Contents** and **Pull requests: Read and write**. Used only by `disposable-email-domains.yml`, kept apart from `GH_TOKEN_AUTO_MERGE` so each can be rotated or revoked alone | `pnpm env:sync:github --only=GH_TOKEN_DISPOSABLE_EMAIL_DOMAINS` |
| `STRIPE_API_KEY` | https://dashboard.stripe.com/apikeys | `pnpm env:sync` |
| `RESEND_API_KEY` | https://resend.com/api-keys | `pnpm env:sync:github`, then the next push to main (or `pnpm config:push`) updates Supabase's SMTP password |
| `RESEND_WEBHOOK_SECRET` | https://resend.com/webhooks (the webhook to `/api/webhooks/resend`; see `docs/architecture/EMAIL_TIMELINE.md`) | `pnpm env:sync --only=RESEND_WEBHOOK_SECRET` |
| `SENTRY_AUTH_TOKEN` | https://quillandcup.sentry.io/settings/auth-tokens/ | `pnpm env:sync:github` |
| `SENTRY_CONFIG_TOKEN` | https://quillandcup.sentry.io/settings/developer-settings/hub-iac-45ec4c/ (the `hub-iac` internal integration, Organization: Read & Write, plus Alerts: Read & Write and Project & Team: Read for the alert rules; a token from it) | `pnpm env:sync:github --only=SENTRY_CONFIG_TOKEN` |
| `SENTRY_ALERTS_AUTH_TOKEN` (unused) | https://quillandcup.sentry.io/settings/developer-settings/hub-iac-45ec4c/ | No sync needed. Sentry's Slack integration requires a paid plan; app alerts use Billie Bot instead. It is a token of the same `hub-iac` integration that `SENTRY_CONFIG_TOKEN` now uses, so the line can be renamed to `SENTRY_CONFIG_TOKEN` locally instead of creating a new token. |
| `CHECKLY_API_KEY` | https://app.checklyhq.com/settings/user/api-keys | `pnpm env:sync:github` |
| `CHECKLY_HEARTBEAT_*` | Each heartbeat monitor's ping URL, under https://app.checklyhq.com/accounts/6d3ea8e9-8978-4a8b-9721-ef77984bd1f7/checks | `pnpm env:sync` |
| `VERCEL_TOKEN` | https://vercel.com/account/tokens (team-scoped, not project-scoped) | `pnpm env:sync:github` |
| `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID` | IDs, not credentials: https://vercel.com/quillandcup/hub/settings | `pnpm env:sync:github` |
| `SUDO_SECRET`, `CRON_SECRET` | Self-generated: `openssl rand -hex 32` | `pnpm env:sync` |
| `PENNED_SHARE_SECRET` | Self-generated: `openssl rand -hex 32`. Signs the year-in-review share links; a comma separated list of keys, append to rotate (`docs/architecture/SHARING.md`, "Rotating the key") | `pnpm env:sync --only=PENNED_SHARE_SECRET` |
| `CRON_INTERNAL_SECRET` | Self-generated: `openssl rand -hex 32` | `pnpm env:sync` and `pnpm env:sync:vault` |
| `GOOGLE_CALENDAR_WEBHOOK_TOKEN` | Self-generated; set when registering the watch channel (`WEBHOOK_SETUP.md`) | Vercel dashboard only (not in `config/env-vars.ts` yet) |

Per-service gotchas (what breaks mid-rotation, how to verify it took) are in
`docs/runbooks/SECRET_ROTATION.md`.

## Alert routing

Alert destinations are configured per system and environment:

- **Email**: `ALERTS_EMAIL` -- check `.env.prod` / `.env.preview` (declared in `config/env-vars.ts`).
- **Slack channel**: `#hub-alerts` is declared in `config/app.ts` for production app alerts.

| System | Where it's configured | Status |
|---|---|---|
| Checkly (uptime, public site, SSL, cron heartbeats) | Code: `config/checkly/__checks__/alert-channels.ts` (`ALERTS_EMAIL`, plus `slack.alertsChannelName` in `config/app.ts` through the Checkly Slack app) | Production address and the alerts channel (`slack.alertsChannelName` in `config/app.ts`) |
| Hub app (failed Slack DMs, ambiguous member matches) | `src/lib/operations-alerts.ts` posts through Billie Bot; `ALERTS_EMAIL` is the fallback (see `docs/infrastructure/SLACK_OPERATIONS_ALERTS.md`) | the alerts channel (`slack.alertsChannelName` in `config/app.ts`) |
| Scheduled scans (`.github/workflows/osv-scan.yml` and the other scan workflows) | `SLACK_ALERTS_WEBHOOK_URL` GitHub secret: an incoming webhook on Billie Bot (`incoming-webhook` scope; `docs/infrastructure/SLACK_MANIFEST.md`, "The #hub-alerts webhook") | the alerts channel (`slack.alertsChannelName` in `config/app.ts`) |
| Sentry (other error alerts) | Sentry UI; Slack integration requires Team plan | Not routed to Slack on the current plan |
| Cloudflare (zone status, DNS and security notices) | Email to the account's owners (two of them); the account has no Slack integration | Not routed to Slack |
| Vercel (deploy failures) | Per-user notification settings; Vercel Alerts needs Observability Plus (not enabled) | Not routable per environment today |
| GitHub Actions (failed runs) | Per-user notification settings | Not routable per environment today |

## Zoom

**App:** https://marketplace.zoom.us/develop/apps/gcFgx-76S8aaL4AiYqaHng/credentials

| Page | URL |
|------|-----|
| Credentials | https://marketplace.zoom.us/develop/apps/gcFgx-76S8aaL4AiYqaHng/credentials |
| Event Subscriptions (webhook URL + events) | https://marketplace.zoom.us/develop/apps/gcFgx-76S8aaL4AiYqaHng/event-subscriptions |
| App Information | https://marketplace.zoom.us/develop/apps/gcFgx-76S8aaL4AiYqaHng/information |

Webhook URL: `https://hub.quillandcup.com/api/webhooks/zoom`
Webhook secret env var: `ZOOM_WEBHOOK_SECRET_TOKEN`

### Second Zoom account

A staff member's personal Zoom account also hosts some Quill & Cup sessions (a virtual retreat ran there), so it has its own Server-to-Server OAuth app. You have to be signed in to **that** account to open these pages. Its meetings are imported but stay out of the Hub until an admin keeps them (`docs/architecture/ZOOM_ACCOUNTS.md`).

**App:** https://marketplace.zoom.us/develop/apps/_wPfwewARviVrZZZfUryWg/credentials

| Page | URL |
|------|-----|
| Credentials | https://marketplace.zoom.us/develop/apps/_wPfwewARviVrZZZfUryWg/credentials |
| Event Subscriptions (same webhook URL, same events) | https://marketplace.zoom.us/develop/apps/_wPfwewARviVrZZZfUryWg/event-subscriptions |

Env vars (`ZOOM_SECONDARY_*`, from the account's `credentials_prefix` in `zoom_accounts`): `ZOOM_SECONDARY_ACCOUNT_ID`, `_CLIENT_ID`, `_CLIENT_SECRET`, `_USER_EMAIL` and `_WEBHOOK_SECRET_TOKEN`. The webhook handler tries each registered account's secret, so one URL serves both apps. Review and decide its meetings at `/admin/hygiene/zoom-meetings`.

---

## Slack

**App:** https://api.slack.com/apps/A0AS93BKT09

| Page | URL |
|------|-----|
| Event Subscriptions (webhook URL) | https://api.slack.com/apps/A0AS93BKT09/event-subscriptions |
| OAuth & Permissions (bot token) | https://app.slack.com/app-settings/T01NPHKSMA9/A0AS93BKT09/oauth |
| Basic Information (signing secret) | https://api.slack.com/apps/A0AS93BKT09/general |
| App Manifest (read-only view of what's live) | https://app.slack.com/app-settings/T01NPHKSMA9/A0AS93BKT09/app-manifest |
| App Configuration Tokens (below the app list; not the app's "App-Level Tokens") | https://api.slack.com/apps |

Webhook URL: `https://hub.quillandcup.com/api/webhooks/slack`
Signing secret env var: `SLACK_SIGNING_SECRET`

The app's configuration is defined as code in `config/slack-app-manifest.yml` and pushed by the
`push-slack-manifest` job in `.github/workflows/ci.yml` after each production deploy -- edit
the manifest, not the dashboard (dashboard edits get overwritten on the next push to main).
The job authenticates with an App Configuration Token: `SLACK_CONFIG_REFRESH_TOKEN`, a GitHub
secret CI rewrites on every run. Setup, `pnpm slack:manifest:diff` and recovery:
`docs/infrastructure/SLACK_MANIFEST.md`.

---

## Google Calendar / Google Cloud

**Calendar API (project: quillandcup):** https://console.cloud.google.com/apis/api/calendar-json.googleapis.com/metrics?project=quillandcup

| Page | URL |
|------|-----|
| Service Accounts | https://console.cloud.google.com/iam-admin/serviceaccounts?project=quillandcup |

Calendar ID: `GOOGLE_CALENDAR_ID` in `.env.shared` (`docs/infrastructure/CALENDAR_SETUP.md`)
Service account: `quill-cup-admin-portal@quillandcup.iam.gserviceaccount.com`

Webhook URL: `https://hub.quillandcup.com/api/webhooks/calendar`
Webhook token env var: `GOOGLE_CALENDAR_WEBHOOK_TOKEN`

**Live sync (push notifications).** A Google Calendar edit reaches the Hub (`/admin/calendar`) in seconds, with no manual import. Nothing to set up by hand: the nightly `/api/reconcile/calendar` opens the push ("watch") channel with the service account and renews it before it expires (production only; the channel is recorded in `calendar_watch_channels`, since Google can't list channels). Each notification fetches only what changed since the last sync, deletions included, and refreshes the open calendar page. How it works and how to check it: `WEBHOOK_SETUP.md`, "Google Calendar Webhooks".

- **Only the shared calendar above is synced.** An event created on someone's personal calendar (the default in Google Calendar) never reaches the Hub: check the calendar name in the event's details and move it to the shared one.
- **Window.** Updates are kept for 90 days back to 90 days ahead; deletions are caught for any date.
- **Clean up older deletions on demand:** open `/api/reconcile/calendar?cancelledSinceDays=30` as an admin (also runs the full sync).
- **If the channel isn't opening:** the reconcile returns 500 with the reason, and skips its Checkly heartbeat. The domain of the webhook URL did not need verifying in the Cloud Console, but if Google ever rejects the address ("Unauthorized WebHook callback channel") that is the first thing to check.
- Changing `GOOGLE_CALENDAR_WEBHOOK_TOKEN` means opening a new channel: mark the live `calendar_watch_channels` row stopped and run the reconcile (`WEBHOOK_SETUP.md`).

---

## Kajabi

| Page | URL |
|------|-----|
| Dashboard | https://app.kajabi.com/admin/sites/2147577478/dashboard |
| API Keys | https://app.kajabi.com/admin/settings/public_api |
| Webhooks | https://app.kajabi.com/admin/sites/2147577478/integrations/webhooks |

Site ID: `2147577478`
Client ID: `2cSHfWmtiVw7By2axBgQrPdi`

Note: Kajabi webhooks only support "Payment Succeeded" and "Cart Purchase" events — we don't use them. The Silver layer is reconciled nightly at 3 AM via `/api/reconcile/members` (Vercel cron), but that only reprocesses existing Bronze snapshots — getting fresh data from Kajabi still requires a manual CSV import.

---

## Vercel

**Project:** https://vercel.com/quillandcup/hub

| Page | URL |
|------|-----|
| Deployments | https://vercel.com/quillandcup/hub/deployments |
| Logs (unified) | https://vercel.com/quillandcup/hub/logs |
| Analytics | https://vercel.com/quillandcup/hub/analytics |
| Speed Insights | https://vercel.com/quillandcup/hub/speed-insights |
| Environment Variables | https://vercel.com/quillandcup/hub/settings/environment-variables |
| Deploy Hooks | https://vercel.com/quillandcup/hub/settings/git#deploy-hooks |
| Domains | https://vercel.com/quillandcup/hub/settings/domains |
| Tracing (sampling rules) | https://vercel.com/quillandcup/hub/settings/tracing |

Production URL: `https://hub.quillandcup.com`

Note: production deploys no longer happen automatically on push to `main` (see
`vercel.json`'s `git.deploymentEnabled`) -- they're triggered by a Deploy Hook called
as the last step of `.github/workflows/ci.yml`, after tests pass and migrations push.

### Always-on tracing

Sampling rules are managed as code: `config/vercel.yml` is the source of truth, applied
by CI after a production deploy (see `docs/infrastructure/VERCEL_CONFIG.md`). Edit the file, not the dashboard
page above. Production only, with 0% on `/api/health` (Checkly's uptime monitor).

---|-------------|-------------|------|-----|
| 1 | Production | `/api/health` | 0% | Checkly's uptime monitor (`config/checkly/__checks__/hub-uptime.check.ts`) hits it constantly; a 0% rule collects nothing |
| 2 | Production | (blank) | 100% | Everything else in production; lower it if span units get costly |

No Preview or Development rule, so those are never traced (no rule = not sampled). Add any new
health-check style endpoint as another 0% rule *above* rule 2. The CLI (`vercel traces config`)
rejects 0%, so the 0% rule has to be added in the dashboard; add it first, since new rules go to
the bottom. Not wired up: `@vercel/otel` (framework and custom spans), because Sentry's own
OpenTelemetry setup conflicts with it; see Vercel's tracing docs on using both.

---

## Cloudflare (DNS) and Squarespace (registrar)

**Critical.** Cloudflare answers DNS for `quillandcup.com` (since 2026-12-24; before that the zone sat in Kajabi's own Cloudflare account). Every record for the site, the Hub, sign-in and notification email, `support@` forwarding, Stripe receipts and the newsletter lives there: a wrong or missing record breaks those, quietly. The registration stays at Squarespace, which only holds the name server setting and the email forwarding rules.

**Account:** "Quill and Cup", Free plan, two owners, two-factor sign-in required for every member. No API token or secret exists for it in this repo; DNS is edited by hand in the dashboard.

| Page | URL |
|------|-----|
| Account home | https://dash.cloudflare.com/34785ac0dc528d8de0a760658c2e2472/home |
| Zone overview (quillandcup.com) | https://dash.cloudflare.com/34785ac0dc528d8de0a760658c2e2472/quillandcup.com |
| DNS records | https://dash.cloudflare.com/34785ac0dc528d8de0a760658c2e2472/quillandcup.com/dns/records |
| Members | https://dash.cloudflare.com/34785ac0dc528d8de0a760658c2e2472/members |
| Audit log (who changed what) | https://dash.cloudflare.com/34785ac0dc528d8de0a760658c2e2472/audit-log |
| Squarespace: name servers | https://account.squarespace.com/domains/managed/quillandcup.com/dns/domain-nameservers |
| Squarespace: email forwarding rules | https://account.squarespace.com/domains/managed/quillandcup.com/dns/dns-settings (Manage Rules) |

Name servers: `cory.ns.cloudflare.com` and `reza.ns.cloudflare.com`. Changing them at Squarespace asks for a code sent by text message to the account owner, and takes up to 48 hours to spread. DNSSEC is off.

- **Every record is DNS only (grey cloud).** Mail, DKIM and verification records can't be proxied, and putting Cloudflare's proxy in front of Vercel has trade-offs we haven't decided (`docs/TODO.md`, "Move Quill & Cup DNS to Cloudflare").
- **What must not be removed or changed:** the root MX and SPF (Squarespace forwarding to the team Google Group, through Mailgun), the two `stripe-verification` TXT records, every DKIM and DMARC record (Kajabi's mail, Mailchimp, Stripe's six, Resend's under `hub`), and the `hub` record that points at Vercel. The full list, with what each is for, is the table in `docs/runbooks/DOMAIN_MIGRATION.md`, Part 1.
- **Adding a service that needs DNS** (a new Resend subdomain, a verification record): add it in Cloudflare as DNS only, then verify it at that provider. Squarespace's own DNS "presets" on its DNS Settings page are inactive while Cloudflare's name servers are used; don't add records there.
- **The site records are temporary.** `www` and the bare root point at Kajabi (`endpoint.mykajabi.com`) until the cutover moves the root to Vercel (`docs/runbooks/DOMAIN_MIGRATION.md`).
- **Rollback / backup.** Kajabi's own copy of the old zone is untouched: putting its two name servers (`jermaine.ns.cloudflare.com`, `joyce.ns.cloudflare.com`) back at Squarespace restores the old setup, but only until the cutover removes the Kajabi domain (`docs/runbooks/DOMAIN_MIGRATION.md`, Part 5 step 3): after that the runbook's undo steps are the only way back. Don't edit Kajabi's DNS page. Export the zone as a BIND file from the DNS records page after any batch of changes, and keep it outside the repo.
- **Checks after any DNS change:** `dig @cory.ns.cloudflare.com <name> <type>` for what Cloudflare serves, then a public resolver (`dig @1.1.1.1 ...`); send a test to `support@quillandcup.com` (it should reach the team Google Group with SPF and DKIM passing).

---

## Supabase

| Environment | URL |
|-------------|-----|
| Production | https://supabase.com/dashboard/project/bxwtougjidectvjegdlr |

There is one cloud project. Local development uses the local stack (`pnpm dev`, `.env.local`), and
Vercel Preview has no backend of its own yet (its Supabase URL is the local address, so a preview
cannot sign in or load data; see `docs/TODO.md`, "Multi-Environment Setup"). An empty
development project that nothing used was deleted in December 2026.

The production database password (`SUPABASE_DB_PASSWORD`) lives in `.env.prod` only. CI needs it for `supabase db push` (migrations connect
straight to Postgres); everything else goes through the Management API with
`SUPABASE_ACCESS_TOKEN`.

After resetting the password, update `.env.prod`, run `pnpm env:sync:github`, and re-link
your local CLI (it saves the password it linked with, so plain `supabase` commands otherwise
keep the old one):

```bash
npx dotenv run -f .env.prod -- supabase link --project-ref bxwtougjidectvjegdlr
npx dotenv run -f .env.prod -- supabase migration list --linked   # auth error = still the old password
```

The repo's `pnpm db:push` / `config:diff` / `config:push` need no re-link: they load
`.env.prod` on every run.

---

## Sentry

**Org:** https://quillandcup.sentry.io (region: EU/Frankfurt -- data residency for GDPR, see project history)

| Page | URL |
|------|-----|
| Issues | https://quillandcup.sentry.io/issues/?project=&statsPeriod=24h |
| Performance/Traces | https://quillandcup.sentry.io/insights/frontend/ |
| Session Replay | https://quillandcup.sentry.io/replays/ |
| Org Settings (slug, general) | https://quillandcup.sentry.io/settings/organization/ |
| Auth Tokens (org-level, for CI) | https://quillandcup.sentry.io/settings/auth-tokens/ |
| Project Settings (hub) | https://quillandcup.sentry.io/settings/quillandcup/projects/hub/ |

Org slug is `quillandcup` (confirmed 2026-09-25 -- an earlier note here claimed a rename
attempt to this slug "didn't take" and that `quill-cup` was canonical; that was wrong/stale,
the rename did take). `next.config.ts`'s `withSentryConfig({ org: "quillandcup", ... })`
already matches this. Org ID `4512131993501696` and project ID `4512132010672208` are what's
actually baked into the DSN, unaffected by any slug renaming either way.

DSN env var: `NEXT_PUBLIC_SENTRY_DSN` (all environments; read by the client, server and edge configs, no fallback in code), `SENTRY_AUTH_TOKEN` (GitHub secret passed to the CI build;
production-only source-map upload -- org-level tokens only offer one scope preset, `org:ci`,
which bundles Source Map Upload + Release Creation + Code Mappings; nothing to individually
select).

---

## Checkly

**Account:** https://app.checklyhq.com/accounts/6d3ea8e9-8978-4a8b-9721-ef77984bd1f7

| Page | URL |
|------|-----|
| Checks (uptime, public site, SSL, cron heartbeats) | https://app.checklyhq.com/accounts/6d3ea8e9-8978-4a8b-9721-ef77984bd1f7/checks |
| Alert Channels | https://app.checklyhq.com/accounts/6d3ea8e9-8978-4a8b-9721-ef77984bd1f7/alerts/settings |
| Billing / Plan | https://app.checklyhq.com/accounts/6d3ea8e9-8978-4a8b-9721-ef77984bd1f7/billing |

Checks are defined as code in `config/checkly/__checks__/` and `config/checkly/checkly.config.ts`, deployed via
`.github/workflows/checkly.yml` -- edit the code, not the dashboard, for anything
that should persist (dashboard edits get overwritten on the next `checkly deploy`).

### What the checks watch

- **Hub uptime** (`hub-uptime.check.ts`): `/api/health` on the app host, which also confirms Supabase.
- **Public site** (`public-site.check.ts`, addresses from `siteUrl`, `siteAliasHosts` and `kajabiCoursesUrl` in `config/app.ts`, so they follow `publicSiteLive`): the homepage answers 200 and carries its canonical link; each alias host (`www`) answers 307 to the site URL without following it (none declared if `siteAliasHosts` is empty); the Kajabi courses site answers with anything below 500. Kajabi's bot protection can give scripted clients a 403, so a 200 is not asserted there. Every 30 minutes from two locations.
- **Certificates**: the alert channels warn 30 days before a certificate expires, for the host of every API check, so the three public hosts are covered without separate monitors.
- **Cron heartbeats** and the nightly Mux checks, as described below and in `docs/infrastructure/MUX_CONFIG.md`.

The public site checks are API checks, not URL monitors, because the plan's 10 uptime monitors are used up (`docs/TODO.md`, "Checkly Monitor Limit").

### Adding a scheduled job (heartbeat monitor)

1. Add the job to `CRON_HEARTBEATS` in `src/lib/cron-heartbeats.ts` (route, scheduler, period, grace,
   env var name) and wrap the route's response in `withCronHeartbeat("<job>", ...)`. The monitor
   (`config/checkly/__checks__/cron-heartbeats.check.ts`) and the env var declaration (`config/env-vars.ts`)
   are generated from that list, so there's nothing to add there.
2. Merge. `.github/workflows/checkly.yml` runs `checkly deploy`, which creates the monitor.
3. In the Checks page above, open the new monitor and copy its ping URL. Checkly assigns it on the
   first deploy.
4. Put it in `.env.prod` as `<ENV_VAR>=<ping URL>`, then run `pnpm env:sync` (production only).

Until step 4, the route skips its ping and Checkly alerts that the heartbeat is missing. The key in
`CRON_HEARTBEATS` is the monitor's logical id, so renaming it replaces the monitor and its URL.

Account is on the Trial plan, expected to convert to free Hobby (no card on file) --
worth checking the Billing page above once the trial period ends.

---

## GitHub Actions

**Repo:** https://github.com/quillandcup/hub

| Page | URL |
|------|-----|
| Actions runs | https://github.com/quillandcup/hub/actions |
| Secrets & Variables | https://github.com/quillandcup/hub/settings/secrets/actions |
| Fine-grained personal access tokens (for `GH_TOKEN_SLACK_MANIFEST`, `GH_TOKEN_AUTO_MERGE`, `GH_TOKEN_DISPOSABLE_EMAIL_DOMAINS`) | https://github.com/settings/personal-access-tokens |

Secrets: `CHECKLY_API_KEY`, `SUPABASE_ACCESS_TOKEN`, `SUPABASE_DB_PASSWORD`,
`VERCEL_TOKEN`, `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID`, `SENTRY_AUTH_TOKEN`, `RESEND_API_KEY`,
`GH_TOKEN_SLACK_MANIFEST`, `GH_TOKEN_AUTO_MERGE`, `GH_TOKEN_DISPOSABLE_EMAIL_DOMAINS`. Variables: `CHECKLY_ACCOUNT_ID`, `SUPABASE_PROJECT_ID`, `ALERTS_EMAIL`, `SLACK_APP_ID`.
Secrets/variables synced from `.env.shared` plus `.env.prod` overrides via `scripts/sync-to-github.ts` (`pnpm env:sync:github`) see `config/env-vars.ts` at the repo root for the source-of-truth list of which vars go where.

Two exceptions to the sync:

- `SLACK_CONFIG_REFRESH_TOKEN` (secret) is seeded by hand with `gh secret set` and then
  rewritten by CI on every run, so it has no copy in `.env.prod`. See `docs/infrastructure/SLACK_MANIFEST.md`.
- `GH_TOKEN_SLACK_MANIFEST` is synced like the rest, but it's a personal token rather than a
  service credential: a fine-grained token owned by `quillandcup`, limited to this repo, with
  **Secrets: Read and write** only. It lets the Slack manifest job save that rotated token
  (the workflow's built-in `GITHUB_TOKEN` can't write secrets). It expires on the date chosen
  at creation; the job fails once it lapses.

---

## Google Analytics

**Dashboard:** https://analytics.google.com/analytics/web/#/a190881256p555427327/reports/intelligenthome

GA4 property measurement ID `G-M3GTTL7SX8` (`NEXT_PUBLIC_GA_ID`). Account `a190881256`,
property `p555427327`.

Consent Mode v2 gates EU/UK visitors behind an accept/decline banner
(`src/components/ConsentBanner.tsx`) before firing; everyone else gets GA with no prompt.
