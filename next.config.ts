import type { NextConfig } from "next";
import path from "path";
import { withSentryConfig } from "@sentry/nextjs/config";
import appConfig from "./config/app";
import { SERVER_ACTION_BODY_LIMIT_BYTES } from "./src/lib/server-action-limits";
import { buildCsp, CSP_HEADER, SECURITY_HEADERS } from "./src/lib/csp";
import { helpImagesVersion } from "./scripts/help-images-version";
import { readSkewMaxAgeSeconds } from "./scripts/skew-protection-config";

// Preview deployments have intermittently hung indefinitely (~45 min, then
// force-errored with no diagnostic output) during Next.js's "checking
// validity of types" build phase -- reproduced across multiple unrelated
// branches/commits/times, never in GitHub Actions CI running the identical
// `pnpm build`. Not correlated with the Sentry auth-token warning (which
// is benign and unrelated -- see next.config's Sentry options below). Root
// cause unconfirmed (a Vercel build-machine resource stall was suspected,
// but the account is on Pro, not Hobby, so that specific explanation
// doesn't clearly hold -- treat this as a verified-effective workaround for
// an unexplained stall, not a diagnosed fix). GitHub Actions CI already
// runs the full `pnpm build` (typecheck) on every PR and push to main,
// so skip that same, resource-heavy pass on preview builds specifically to
// remove the hang risk; production builds keep full enforcement as a second
// safety net.
//
// Next.js 16 removed the `eslint` build option entirely (`next build` no
// longer lints at all, regardless of config) -- linting now only happens
// via the explicit `pnpm lint` step in CI.
const isPreview = process.env.VERCEL_ENV === "preview";

// The paths src/proxy.ts's matcher leaves out. Keep in step with it (tests/lib/csp.test.ts).
const PROXY_SKIPPED_SOURCES = [
  "/_next/static/:path*",
  "/_next/image",
  "/favicon.ico",
  "/monitoring/:path*",
  "/sw.js",
  "/manifest.webmanifest",
  "/:path*.(svg|png|jpg|jpeg|gif|webp)",
];

const nextConfig: NextConfig = {
  // Don't announce the framework in an `X-Powered-By: Next.js` header on every response (a ZAP baseline finding; it only helps someone aiming at a known version).
  poweredByHeader: false,
  // Next would otherwise 308 "/products/x/" to "/products/x" before src/proxy.ts runs, which would change the address of every old Kajabi link
  // that ends in a slash on its way to Kajabi (a permanent redirect with the slash lost). The proxy drops the slash itself for Hub pages
  // (src/proxy.ts), so the Hub's behavior stays the same.
  skipTrailingSlashRedirect: appConfig.publicSiteLive,
  // Pairs this build with the help screenshot set captured from the same source (scripts/help-images-version.ts).
  // Derived from git at build time, not configuration: "local" outside CI.
  env: {
    HELP_IMAGES_VERSION: helpImagesVersion(),
    // When this build was made, and how long Vercel keeps serving a deployment to the tabs opened on it (config/vercel.yml,
    // applied by scripts/vercel-config.ts): the page can tell when its own deployment is about to stop being served (src/lib/skew-deadline.ts).
    BUILD_TIME: new Date().toISOString(),
    SKEW_PROTECTION_MAX_AGE_SECONDS: String(readSkewMaxAgeSeconds()),
  },
  outputFileTracingRoot: path.join(__dirname),
  // The Demo gallery's frame reads the Supabase Auth email templates at run time (src/lib/gallery/auth-email-view.ts); nothing imports them, so the build would not ship them.
  outputFileTracingIncludes: {
    "/admin/gallery/frame/\\[entry\\]": ["./supabase/templates/*.html"],
    // The help pages read their articles at run time (src/lib/help.ts, which keeps the build from tracing the whole project), so ship them explicitly.
    "/help": ["./src/content/help/*.md"],
    "/help/\\[slug\\]": ["./src/content/help/*.md"],
  },
  distDir: process.env.NEXT_DIST_DIR ?? ".next",
  typescript: {
    ignoreBuildErrors: isPreview,
  },
  // Revisiting a page within 30s reuses what the client already has (default 0: every click renders on
  // the server). Makes flipping between chat conversations instant; a server action that calls
  // revalidatePath still clears it, and the live conversation reconciles over Realtime.
  // A Server Action body is capped at 1 MB by default; the landing builder's pages go up to 2 MB (src/lib/server-action-limits.ts).
  experimental: { staleTimes: { dynamic: 30 }, serverActions: { bodySizeLimit: SERVER_ACTION_BODY_LIMIT_BYTES } },
  // The member page's Identity tab is now Account; old links keep landing on it (the page there checks the admin).
  async redirects() {
    return [
      { source: "/admin/members/:id/identity", destination: "/admin/members/:id/account", permanent: true },
    ];
  },
  // The browser protections on every response (src/lib/csp.ts). The Content-Security-Policy is sent by src/proxy.ts on the paths it matches
  // (a policy header from here reaches Next's request on Vercel and hides the script nonce); here it stays only for the paths the
  // proxy skips (its matcher): static files, pictures, the Sentry tunnel, the service worker.
  async headers() {
    const csp = {
      key: CSP_HEADER,
      value: buildCsp({
        supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL,
        imageHosts: appConfig.csp.imageHosts,
        sentryDsn: process.env.NEXT_PUBLIC_SENTRY_DSN,
      }),
    };
    return [
      { source: "/:path*", headers: [...SECURITY_HEADERS] },
      ...PROXY_SKIPPED_SOURCES.map((source) => ({ source, headers: [csp] })),
    ];
  },
};

export default withSentryConfig(nextConfig, {
  // Only used for the source map upload. Slugs from config/app.ts; the auth token is a
  // GitHub secret passed to CI's production `vercel build` (see config/env-vars.ts).
  org: appConfig.sentry.org,
  project: appConfig.sentry.project,

  // Source map upload auth token (build-time secret, generated at
  // sentry.io/settings/account/api/auth-tokens) for readable production stack
  // traces. Builds succeed without it; source maps just won't upload. Only the
  // CI production build has it, so skip the upload attempt entirely elsewhere
  // instead of accepting the "No auth token provided" warning noise every build.
  authToken: process.env.SENTRY_AUTH_TOKEN,
  sourcemaps: {
    disable: !process.env.SENTRY_AUTH_TOKEN,
  },

  // Upload a wider set of client source files for better stack trace resolution.
  widenClientFileUpload: true,

  // Route Sentry client requests through our own domain to bypass ad-blockers.
  tunnelRoute: "/monitoring",

  // Suppress non-CI build output noise.
  silent: !process.env.CI,
});
