// config/env-vars.ts
//
// Single source of truth for every environment variable this project uses outside of
// local dev (see .env.example for the local .env.local template). Declares, per var:
// its type (config or secret), and which systems it gets synced to.
//
// scripts/sync-to-vercel.ts, scripts/sync-to-github.ts, and scripts/sync-vault-secrets.ts
// all read this file instead of maintaining their own hardcoded var lists -- that
// duplication is what let VERCEL_DEPLOY_HOOK_URL linger as a GitHub secret after it was
// replaced, and let .env.example drift out of sync with what's actually required. Add or
// remove a var here and every sync script picks it up automatically.
//
// `group` is also the canonical section ordering for .env.example and the value files below --
// they're grouped and commented to match this array's order and each var's `description`, so
// there's one layout to keep in sync instead of several independent ones.
//
// Values themselves are NOT stored here -- they live in gitignored dotenv files:
//   .env.shared   values that are the same in every environment (one Zoom/Kajabi/Google/Slack
//                 account, ...); the base for every target
//   .env.preview  Vercel Preview overrides (e.g. its own Supabase project)
//   .env.prod     Vercel Production overrides, plus CI/ops credentials (GitHub, Vault)
// A var set in .env.preview/.env.prod overrides .env.shared for that target. Shared config
// that's also fine to publish goes in config/app.ts instead (committed, not an env var).
// This file is just the schema: name, secrecy, and destinations. SOPS-encrypting the value
// files so they can be committed is a planned follow-up, tracked separately.

import { CRON_HEARTBEATS } from "../src/lib/cron-heartbeats";

/**
 * A Vercel environment the sync manages. Vercel's "development" target (read only by
 * `vercel dev` / `vercel env pull`) isn't used -- local dev runs on .env.local.
 */
export type VercelTarget = "preview" | "production";

export type Destination =
  /** Synced via `vercel env add <name> <target> --type <the var's type>`. */
  | { readonly kind: "vercel"; readonly target: VercelTarget }
  /** Synced via `gh secret set` (type "secret") or `gh variable set` (type "config"). */
  | { readonly kind: "github" }
  /**
   * Synced via `gh secret set --app dependabot`. Workflows that Dependabot triggers read
   * Dependabot secrets, not Actions secrets, so a secret they need goes here as well as
   * under "github". Secrets only.
   */
  | { readonly kind: "github-dependabot" }
  /**
   * Synced into Supabase Vault (`vault.decrypted_secrets`), read by SQL/PL-pgSQL/pg_cron.
   * `vaultName` is the name SQL code looks it up by, independent of this env var's name.
   */
  | { readonly kind: "vault"; readonly vaultName: string };

export interface EnvVarSpec {
  readonly name: string;
  /** Section heading this var is grouped under in config/env-vars.ts and every .env* file. */
  readonly group: string;
  readonly description: string;
  /**
   * "secret" for credentials/keys/tokens that grant access or bypass protections: stored
   * write-only wherever the destination supports it (a Vercel Secret, a GitHub secret), so
   * no one can read them back. "config" for identifiers, channel/account IDs, and values
   * designed to be public (NEXT_PUBLIC_* by Next.js convention, Sentry DSNs by Sentry's
   * design): readable after saving (a Vercel Config var, a GitHub variable).
   *
   * A var the production *build* reads must not be a Vercel "secret". CI builds production
   * with `vercel pull` + `vercel build`, and `vercel pull` writes the literal placeholder
   * "[SENSITIVE]" for Secret values (vercel/vercel#17514), which the build then uses. A
   * Sensitive NEXT_PUBLIC_* var baked that placeholder into every page on 2026-09-25 and
   * broke Supabase access for every visitor. At runtime, prebuilt deployments do get the
   * real Secret values (verified 2026-09-29 with a throwaway preview var). So NEXT_PUBLIC_*
   * vars are always "config", and build-only secrets (SENTRY_AUTH_TOKEN) go to GitHub and
   * are passed to the CI build step instead of living in Vercel.
   */
  readonly type: "config" | "secret";
  readonly destinations: readonly Destination[];
}

const vercelAllEnvs: readonly Destination[] = [
  { kind: "vercel", target: "preview" },
  { kind: "vercel", target: "production" },
];

export const ENV_VARS: readonly EnvVarSpec[] = [
  // --- Supabase ------------------------------------------------------------------------------
  {
    name: "NEXT_PUBLIC_SUPABASE_URL",
    group: "Supabase",
    description:
      "Supabase project URL. Public by design. Also a GitHub variable: the main pipeline's publish job uploads the help screenshots to this project (see docs/product/DEMO_AND_HELP.md).",
    type: "config",
    destinations: [...vercelAllEnvs, { kind: "github" }],
  },
  {
    name: "NEXT_PUBLIC_SUPABASE_ANON_KEY",
    group: "Supabase",
    description:
      "Supabase anon key. Public by design -- RLS is what protects data, not this key's secrecy.",
    type: "config",
    destinations: vercelAllEnvs,
  },
  {
    name: "SUPABASE_SERVICE_ROLE_KEY",
    group: "Supabase",
    description:
      "Bypasses RLS. Server-only. Also a GitHub secret: the main pipeline's publish job uses it to upload the help screenshots to production storage (a prefix per build; nothing is overwritten).",
    type: "secret",
    destinations: [...vercelAllEnvs, { kind: "github" }],
  },

  // --- Zoom ----------------------------------------------------------------------------------
  {
    name: "ZOOM_ACCOUNT_ID",
    group: "Zoom",
    description: "Zoom account identifier.",
    type: "config",
    destinations: vercelAllEnvs,
  },
  {
    name: "ZOOM_CLIENT_ID",
    group: "Zoom",
    description: "Zoom OAuth app client ID.",
    type: "config",
    destinations: vercelAllEnvs,
  },
  {
    name: "ZOOM_CLIENT_SECRET",
    group: "Zoom",
    description: "Zoom OAuth app client secret.",
    type: "secret",
    destinations: vercelAllEnvs,
  },
  {
    name: "ZOOM_WEBHOOK_SECRET_TOKEN",
    group: "Zoom",
    description: "Verifies Zoom webhook signatures.",
    type: "secret",
    destinations: vercelAllEnvs,
  },
  {
    name: "ZOOM_USER_EMAIL",
    group: "Zoom",
    description: "Zoom account email used for API calls.",
    type: "config",
    destinations: vercelAllEnvs,
  },

  // A second Zoom account (credentials_prefix ZOOM_SECONDARY in `zoom_accounts`; see docs/architecture/ZOOM_ACCOUNTS.md). Optional: with
  // any of these unset the account is skipped (logged), and the primary account's import and webhooks are unaffected.
  {
    name: "ZOOM_SECONDARY_ACCOUNT_ID",
    group: "Zoom",
    description: "Second Zoom account: account identifier (Server-to-Server OAuth app). Optional; the account is skipped when unset.",
    type: "config",
    destinations: vercelAllEnvs,
  },
  {
    name: "ZOOM_SECONDARY_CLIENT_ID",
    group: "Zoom",
    description: "Second Zoom account: OAuth app client ID.",
    type: "config",
    destinations: vercelAllEnvs,
  },
  {
    name: "ZOOM_SECONDARY_CLIENT_SECRET",
    group: "Zoom",
    description: "Second Zoom account: OAuth app client secret.",
    type: "secret",
    destinations: vercelAllEnvs,
  },
  {
    name: "ZOOM_SECONDARY_WEBHOOK_SECRET_TOKEN",
    group: "Zoom",
    description: "Second Zoom account: verifies its webhook signatures (each Zoom app has its own secret token).",
    type: "secret",
    destinations: vercelAllEnvs,
  },
  {
    name: "ZOOM_SECONDARY_USER_EMAIL",
    group: "Zoom",
    description: "Second Zoom account: the user whose meeting reports are imported.",
    type: "config",
    destinations: vercelAllEnvs,
  },

  // --- Kajabi --------------------------------------------------------------------------------
  {
    name: "KAJABI_CLIENT_ID",
    group: "Kajabi",
    description: "Kajabi OAuth app client ID.",
    type: "config",
    destinations: vercelAllEnvs,
  },
  {
    name: "KAJABI_CLIENT_SECRET",
    group: "Kajabi",
    description: "Kajabi OAuth app client secret.",
    type: "secret",
    destinations: vercelAllEnvs,
  },
  {
    name: "KAJABI_SITE_ID",
    group: "Kajabi",
    description: "Kajabi site identifier.",
    type: "config",
    destinations: vercelAllEnvs,
  },

  // --- Google Calendar -------------------------------------------------------------------------
  {
    name: "GOOGLE_CALENDAR_ID",
    group: "Google Calendar",
    description: "Google Calendar ID synced for events.",
    type: "config",
    destinations: vercelAllEnvs,
  },
  {
    name: "GOOGLE_SERVICE_ACCOUNT_KEY",
    group: "Google Calendar",
    description: "Full Google service account JSON key.",
    type: "secret",
    destinations: vercelAllEnvs,
  },
  {
    name: "GOOGLE_CALENDAR_WEBHOOK_TOKEN",
    group: "Google Calendar",
    description:
      "Channel token Google echoes in X-Goog-Channel-Token on every push notification (/api/webhooks/calendar). Generate with `openssl rand -hex 32`. The nightly /api/reconcile/calendar passes it as the `token` when it opens or renews the watch channel (docs/infrastructure/WEBHOOK_SETUP.md). Deployed builds reject calendar webhooks while it is unset. Changing it means opening a new channel with the new token (mark the live calendar_watch_channels row stopped).",
    type: "secret",
    destinations: vercelAllEnvs,
  },

  // --- Google OAuth (per-user consent, e.g. Photos Picker) -----------------------------------
  {
    name: "GOOGLE_OAUTH_CLIENT_ID",
    group: "Google OAuth",
    description:
      "Google OAuth Web Client ID (per-user consent flows, e.g. Photos Picker).",
    type: "config",
    destinations: vercelAllEnvs,
  },
  {
    name: "GOOGLE_OAUTH_CLIENT_SECRET",
    group: "Google OAuth",
    description: "Google OAuth Web Client secret.",
    type: "secret",
    destinations: vercelAllEnvs,
  },

  // --- Slack -----------------------------------------------------------------------------------
  {
    name: "SLACK_SIGNING_SECRET",
    group: "Slack",
    description:
      "Verifies requests from Slack (events, interactions, /hub). Slack sign-in refuses to issue links without it.",
    type: "secret",
    destinations: vercelAllEnvs,
  },
  {
    name: "SLACK_CLIENT_ID",
    group: "Slack",
    description:
      "The Slack app's client ID (Basic Information). With SLACK_CLIENT_SECRET, turns on \"Connect your Slack account\" (Hub Chat posts and reacts as the member); until both are set the button doesn't appear.",
    type: "config",
    destinations: vercelAllEnvs,
  },
  {
    name: "SLACK_CLIENT_SECRET",
    group: "Slack",
    description: "The Slack app's client secret (Basic Information), paired with SLACK_CLIENT_ID.",
    type: "secret",
    destinations: vercelAllEnvs,
  },
  {
    name: "SLACK_FEEDBACK_CHANNEL_ID",
    group: "Slack",
    description: "Channel ID feedback-widget submissions post to.",
    type: "config",
    destinations: vercelAllEnvs,
  },
  {
    name: "SLACK_DEV_USER_ID",
    group: "Slack",
    description: "Slack member ID that redirected test-mode DMs go to.",
    type: "config",
    destinations: vercelAllEnvs,
  },
  {
    name: "SLACK_TEAM_ID",
    group: "Slack",
    description: "Workspace ID (T...) for slack:// links to the app's Home tab (Slack sign-in) and for the Slack Open the DM link in Hedgie Care. Optional.",
    type: "config",
    destinations: vercelAllEnvs,
  },
  {
    name: "SLACK_APP_ID",
    group: "Slack",
    description:
      "Slack app ID (A...). In the app, for slack:// links to the app's Home tab (Slack sign-in); optional there. In CI, the app whose manifest the push-slack-manifest job replaces (GitHub variable); required there.",
    type: "config",
    destinations: [...vercelAllEnvs, { kind: "github" }],
  },
  {
    name: "SLACK_TEST_MODE",
    group: "Slack",
    description: "Overrides default DM-redirect behavior outside production.",
    type: "config",
    destinations: vercelAllEnvs,
  },

  // --- Web Push --------------------------------------------------------------------------------
  {
    name: "NEXT_PUBLIC_VAPID_PUBLIC_KEY",
    group: "Web Push",
    description:
      "VAPID public key (URL-safe base64) the browser subscribes with for Browser notifications. Public by design. Generate the pair once with `npx web-push generate-vapid-keys`; changing it invalidates every existing subscription.",
    type: "config",
    destinations: vercelAllEnvs,
  },
  {
    name: "VAPID_PRIVATE_KEY",
    group: "Web Push",
    description:
      "VAPID private key matching NEXT_PUBLIC_VAPID_PUBLIC_KEY; signs the pushes the server sends. Without either key the Browser channel can't reach anyone.",
    type: "secret",
    destinations: vercelAllEnvs,
  },

  // --- Stripe ----------------------------------------------------------------------------------
  {
    name: "STRIPE_API_KEY",
    group: "Stripe",
    description: "Stripe secret API key.",
    type: "secret",
    destinations: vercelAllEnvs,
  },

  // --- Video (Mux) -------------------------------------------------------------------------------
  // Preview and production should use separate Mux environments (Mux Dashboard -> top-left
  // environment switcher), so a preview upload can't touch production videos: put each
  // environment's keys in .env.preview and .env.prod.
  {
    name: "MUX_TOKEN_ID",
    group: "Video (Mux)",
    description:
      "Mux API access token ID (Settings -> API Access Tokens; Mux Video read+write, plus Mux Data read). Pairs with MUX_TOKEN_SECRET. Creates uploads and assets and reads their status.",
    type: "config",
    destinations: vercelAllEnvs,
  },
  {
    name: "MUX_TOKEN_SECRET",
    group: "Video (Mux)",
    description:
      "Mux API access token secret for MUX_TOKEN_ID. Shown once when the token is created.",
    type: "secret",
    destinations: vercelAllEnvs,
  },
  {
    name: "MUX_SIGNING_KEY_ID",
    group: "Video (Mux)",
    description:
      "ID of the Mux URL signing key (Settings -> Signing Keys). Members-only playback links are JWTs signed with its private key, with this ID as the `kid`.",
    type: "config",
    destinations: vercelAllEnvs,
  },
  {
    name: "MUX_SIGNING_KEY_PRIVATE",
    group: "Video (Mux)",
    description:
      "Private half of MUX_SIGNING_KEY_ID, exactly as Mux shows it (base64-encoded PEM). Shown once when the key is created; whoever holds it can mint playback links for any video.",
    type: "secret",
    destinations: vercelAllEnvs,
  },
  {
    name: "MUX_WEBHOOK_SECRET",
    group: "Video (Mux)",
    description:
      "Signing secret of the Mux webhook that points at this environment's /api/webhooks/mux. Verifies that \"video ready\" and other notifications really come from Mux. Mux shows it once, when the webhook is created.",
    type: "secret",
    destinations: vercelAllEnvs,
  },

  {
    name: "MUX_PLAYBACK_RESTRICTION_ID",
    group: "Video (Mux)",
    description:
      "ID of the Mux playback restriction in this Mux environment (production and preview/local have different ones; `pnpm mux:config:diff` prints it). Not a secret. When set and the mux_playback_restriction feature flag is on for a viewer, their video token carries it and Mux enforces the allowed-domains list. Unset: nothing is enforced.",
    type: "config",
    destinations: vercelAllEnvs,
  },

  // --- Admin & Cron ------------------------------------------------------------------------------
  {
    name: "SUDO_SECRET",
    group: "Admin & Cron",
    description: "Signing secret for the admin sudo cookie.",
    type: "secret",
    destinations: vercelAllEnvs,
  },
  {
    name: "CRON_SECRET",
    group: "Admin & Cron",
    description: "Authenticates Vercel's own native cron job requests.",
    type: "secret",
    destinations: vercelAllEnvs,
  },
  {
    name: "CRON_INTERNAL_SECRET",
    group: "Admin & Cron",
    description:
      "Authenticates Supabase pg_cron -> internal API route calls via pg_net.",
    type: "secret",
    destinations: [
      ...vercelAllEnvs,
      { kind: "vault", vaultName: "writing_nudge_cron_secret" },
    ],
  },
  {
    // Keeps the old name for now: renaming it needs a new Vercel env var the owner adds first (docs/TODO.md, "Penned: rename the stored names (flag keys, notification kind, share secret)").
    name: "WRAPPED_SHARE_SECRET",
    group: "Admin & Cron",
    description:
      "Signing secret for the year-in-review share links (src/lib/penned-share-token.ts): only a link signed with it shows a member's numbers on the public card. Without it no link is signed and every card is the generic one. It may be a comma separated list of up to 16 keys (hex or base64url, no commas or spaces inside a key): the last entry signs new links, and a link is checked only with the key its index in the list names. To rotate, append a new key and keep the old ones (their links keep working); if a key leaks, blank its slot (key0,,key2) and append a new one (links signed with the leaked key then show the generic card). Never reorder or remove an entry from the middle, and never paste the list anywhere (docs/architecture/SHARING.md, 'Rotating the key').",
    type: "secret",
    destinations: vercelAllEnvs,
  },

  // --- Analytics & Monitoring ------------------------------------------------------------------
  {
    name: "NEXT_PUBLIC_GA_ID",
    group: "Analytics & Monitoring",
    description:
      "GA4 measurement ID. Public by design. Production only: src/app/layout.tsx skips GA when it's unset, so testing on previews isn't tracked.",
    type: "config",
    destinations: [{ kind: "vercel", target: "production" }],
  },
  {
    name: "NEXT_PUBLIC_SENTRY_DSN",
    group: "Analytics & Monitoring",
    description:
      "Sentry DSN for the browser, server and edge configs alike (one var: NEXT_PUBLIC_ vars are readable server-side too). Public by design -- a write-only ingest endpoint. Unset disables Sentry.",
    type: "config",
    destinations: vercelAllEnvs,
  },
  {
    name: "NEXT_PUBLIC_SENTRY_ENVIRONMENT",
    group: "Analytics & Monitoring",
    description:
      "Sentry environment tag (production / preview) for browser, server and edge events alike -- what separates production errors from preview ones (the DSN is shared). Explicit because Sentry's own Vercel detection never reaches the browser bundle CI builds for production.",
    type: "config",
    destinations: vercelAllEnvs,
  },
  {
    name: "SENTRY_AUTH_TOKEN",
    group: "Analytics & Monitoring",
    description:
      "Build-time secret for uploading production source maps. A GitHub secret passed to CI's `vercel build` step, not a Vercel var: the production build runs in CI and can't read Vercel Secret values (see `type` above). Preview builds skip source map upload without it.",
    type: "secret",
    destinations: [{ kind: "github" }],
  },
  {
    name: "SENTRY_CONFIG_TOKEN",
    group: "Analytics & Monitoring",
    description:
      "Token of the `hub-iac` Sentry internal integration (Organization: Read & Write) that `pnpm sentry:config:push` and CI's push-sentry-config job use to apply config/sentry.yml. Not SENTRY_AUTH_TOKEN, the build token, which can't read organization settings. GitHub only.",
    type: "secret",
    destinations: [{ kind: "github" }],
  },
  {
    name: "ALERTS_EMAIL",
    group: "Analytics & Monitoring",
    description:
      "Engineering alerts address for this environment. The GitHub copy (from .env.prod) is what Checkly alerts at `checkly deploy` -- the monitors watch production. The Vercel copies are for app-side alerting per environment.",
    type: "config",
    destinations: [...vercelAllEnvs, { kind: "github" }],
  },

  // The nightly Mux end-to-end check (config/checkly/__checks__/mux-e2e.check.ts) uses a tiny standing test asset
  // in a SEPARATE Mux environment, never production's keys. Unset = the stream checks aren't declared.
  {
    name: "MUX_CHECK_SIGNING_KEY_ID",
    group: "Analytics & Monitoring",
    description:
      "ID of a Mux URL signing key in the separate Mux environment that holds the nightly check's test asset (docs/infrastructure/MUX_CONFIG.md). Passed to Checkly at `checkly deploy`; GitHub only, not Vercel.",
    type: "config",
    destinations: [{ kind: "github" }],
  },
  {
    name: "MUX_CHECK_SIGNING_KEY_PRIVATE",
    group: "Analytics & Monitoring",
    description:
      "Private half of MUX_CHECK_SIGNING_KEY_ID (base64-encoded PEM as Mux shows it). Only good for the test environment's one tiny asset, never production's videos. GitHub only.",
    type: "secret",
    destinations: [{ kind: "github" }],
  },
  {
    name: "MUX_CHECK_PLAYBACK_ID",
    group: "Analytics & Monitoring",
    description:
      "Signed playback ID of the nightly check's test asset, in the same separate Mux environment. GitHub only.",
    type: "config",
    destinations: [{ kind: "github" }],
  },

  ...Object.values(CRON_HEARTBEATS).map(
    (heartbeat): EnvVarSpec => ({
      name: heartbeat.envVar,
      group: "Analytics & Monitoring",
      description: `Checkly heartbeat ping URL for ${heartbeat.path}, copied from the Checkly monitor after \`checkly deploy\`. Unset = no ping. Production only so manual preview runs don't mask a missed production run. See src/lib/cron-heartbeats.ts.`,
      // Not a credential, but anyone holding it can fake a successful run.
      type: "secret",
      destinations: [{ kind: "vercel", target: "production" }],
    })
  ),

  // --- GitHub Actions CI credentials (not Vercel/app vars) --------------------------------
  {
    name: "CHECKLY_API_KEY",
    group: "GitHub Actions CI",
    description: "Authenticates `checkly deploy` in CI.",
    type: "secret",
    destinations: [{ kind: "github" }],
  },
  {
    name: "CHECKLY_ACCOUNT_ID",
    group: "GitHub Actions CI",
    description: "Checkly account ID used by CI.",
    type: "config",
    destinations: [{ kind: "github" }],
  },
  {
    name: "SUPABASE_ACCESS_TOKEN",
    group: "GitHub Actions CI",
    description:
      "Authenticates `supabase` CLI calls in CI (migration push, config push).",
    type: "secret",
    destinations: [{ kind: "github" }],
  },
  {
    name: "SUPABASE_DB_PASSWORD",
    group: "GitHub Actions CI",
    description:
      "Production Supabase DB password, used when linking the project in CI.",
    type: "secret",
    destinations: [{ kind: "github" }],
  },
  {
    name: "VERCEL_TOKEN",
    group: "GitHub Actions CI",
    description:
      "Authenticates `vercel pull`/`build`/`deploy` in CI. Must be a normal team-scoped token, NOT project-scoped -- project-scoped tokens can't resolve org/user identity, which `vercel pull` requires (only `vercel deploy` has a fallback for that). Learned the hard way 2026-09-25.",
    type: "secret",
    destinations: [{ kind: "github" }],
  },
  {
    name: "VERCEL_ORG_ID",
    group: "GitHub Actions CI",
    description:
      "Vercel team ID (team_...), used to link the project non-interactively in CI.",
    type: "secret", // an ID, but ci.yml reads it as secrets.* -- keep in sync
    destinations: [{ kind: "github" }],
  },
  {
    name: "VERCEL_PROJECT_ID",
    group: "GitHub Actions CI",
    description:
      "Vercel project ID (prj_...), used to link the project non-interactively in CI.",
    type: "secret", // an ID, but ci.yml reads it as secrets.* -- keep in sync
    destinations: [{ kind: "github" }],
  },
  // SLACK_CONFIG_REFRESH_TOKEN (GitHub secret, also read by the push-slack-manifest job) is
  // deliberately NOT declared here. Slack replaces it every time it's used, so CI rewrites
  // the secret on each run and a copy in .env.prod would be stale after the first one --
  // syncing it would break the job. Seed it by hand; see docs/infrastructure/SLACK_MANIFEST.md.
  {
    name: "GH_TOKEN_SLACK_MANIFEST",
    group: "GitHub Actions CI",
    description:
      "GitHub fine-grained token with Secrets read/write on this repo only. Lets the push-slack-manifest job save the rotated SLACK_CONFIG_REFRESH_TOKEN back to GitHub secrets (the job's own GITHUB_TOKEN can't write secrets).",
    type: "secret",
    destinations: [{ kind: "github" }],
  },
  {
    name: "GH_TOKEN_AUTO_MERGE",
    group: "GitHub Actions CI",
    description:
      "GitHub fine-grained token with Contents and Pull requests read/write on this repo only. Lets auto-merge.yml (Actions and Dependabot secrets, since Dependabot-triggered runs read only the latter) turn on auto-merge as a real user: a merge GitHub attributes to the workflow's own GITHUB_TOKEN doesn't trigger the push CI run on main (migrations, deploy, Slack manifest).",
    type: "secret",
    destinations: [{ kind: "github" }, { kind: "github-dependabot" }],
  },
  {
    name: "GH_TOKEN_DISPOSABLE_EMAIL_DOMAINS",
    group: "GitHub Actions CI",
    description:
      "GitHub fine-grained token with Contents and Pull requests read/write on this repo only, used by disposable-email-domains.yml to push its branch and open the weekly refresh PR as a real user: a PR opened with the workflow's own GITHUB_TOKEN doesn't trigger the pull_request workflows, so its required checks would never run. A token of its own (not GH_TOKEN_AUTO_MERGE) so each can be rotated or revoked alone. Actions secret only: the workflow is scheduled, so Dependabot never reads it.",
    type: "secret",
    destinations: [{ kind: "github" }],
  },
  {
    name: "DOCKERHUB_USERNAME",
    group: "GitHub Actions CI",
    description:
      "Docker Hub username (not the email) CI logs in as before `supabase start`, so image pulls are authenticated: anonymous pulls from shared runner IPs hit Docker Hub's rate limit (\"toomanyrequests\") and fail the db tests, which blocks migrations and deploys. A GitHub variable, not a secret.",
    type: "config",
    destinations: [{ kind: "github" }],
  },
  {
    name: "DOCKERHUB_TOKEN",
    group: "GitHub Actions CI",
    description:
      "Docker Hub access token (Account settings -> Personal access tokens, read-only scope is enough) for DOCKERHUB_USERNAME. Use a token, not the account password.",
    type: "secret",
    destinations: [{ kind: "github" }],
  },

  // --- Email (Resend) ---------------------------------------------------------------------------
  {
    name: "RESEND_API_KEY",
    group: "Email (Resend)",
    description:
      "Resend API key (full access: the nightly import lists sent emails with it, /api/reconcile/email; a sending-only key cannot). The app sends member notification emails with it (src/lib/email.ts). The same key is Supabase Auth's SMTP password: the config push (`pnpm config:push` locally, and CI's push-migrations job on every push to main) reads it via config.toml's env(RESEND_API_KEY), and CI refuses to push config without it, since the push would otherwise overwrite production's SMTP password.",
    type: "secret",
    destinations: [...vercelAllEnvs, { kind: "github" }],
  },
  {
    name: "RESEND_WEBHOOK_SECRET",
    group: "Email (Resend)",
    description:
      "Signing secret (`whsec_...`) of the Resend webhook that posts to /api/webhooks/resend (Resend dashboard -> Webhooks), which verifies every request with it (src/lib/email-events.ts). Without it a deployed build rejects every webhook. The webhook should send sent, delivered, delivery delayed, bounced, complained, opened, clicked and failed events. The nightly import (/api/reconcile/email) also lists emails with RESEND_API_KEY, which therefore needs full access, not sending access only.",
    type: "secret",
    destinations: vercelAllEnvs,
  },
  {
    name: "EMAIL_UNSUBSCRIBE_SECRET",
    group: "Email (Resend)",
    description:
      "Signing secret for the unsubscribe links in notification emails (src/lib/email-unsubscribe.ts). Changing it breaks the unsubscribe links in emails already sent, so treat it as permanent. Emails aren't sent without it.",
    type: "secret",
    destinations: vercelAllEnvs,
  },
  {
    name: "POSTAL_ADDRESS",
    group: "Email (Resend)",
    description:
      "Our mailing address on one line (street, city, state and zip), printed in the footer of every notification email (CAN-SPAM). Quote the value in the env file if it has a `#` (a unit number, say): unquoted, everything from the `#` on is read as a comment. Not in the repo, which is public. Emails aren't sent without it (src/lib/config.ts postalAddress()).",
    type: "config",
    destinations: vercelAllEnvs,
  },
  {
    name: "EMAIL_DEV_ADDRESS",
    group: "Email (Resend)",
    description: "Address that redirected test-mode notification emails go to. Without it, test mode sends nothing.",
    type: "config",
    destinations: vercelAllEnvs,
  },
  {
    name: "EMAIL_TEST_MODE",
    group: "Email (Resend)",
    description: "Overrides default notification-email redirect behavior outside production.",
    type: "config",
    destinations: vercelAllEnvs,
  },
  // --- Anthropic -----------------------------------------------------------------------------
  {
    name: "ANTHROPIC_API_KEY",
    group: "Anthropic",
    description:
      "Claude API key for \"Build with AI\" on the landing page builder (src/lib/landing/ai.ts). Only the admin's own description of a page is sent, never anything a member wrote. Without it the option is shown as unavailable.",
    type: "secret",
    destinations: vercelAllEnvs,
  },
];
