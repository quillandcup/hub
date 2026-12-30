/** A landing page's address: lowercase words joined by dashes (/p/<slug>, and the editor at /admin/pages/<slug>). */
export const SLUG_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/;
export const SLUG_MAX = 80;

/** The landing page the root host's homepage shows (admin: /admin/pages/home). Its own /p/home address redirects to `/`. */
export const HOME_SLUG = "home";

/** Addresses the admin routes use themselves (/admin/pages/new). */
export const RESERVED_SLUGS = ["new", "templates", "landing", "website", "design"];

/**
 * Every address the app itself answers at the top level (a folder or route file under `src/app`, a folder under `public/`, and the
 * paths the proxy and the platform handle). A members-only page is served at the bare address `/<address>` (docs/product/LANDING_PAGES.md,
 * "Who can see a page"), so its address must not be one of these: a static route always wins, and the page would be unreachable (or worse,
 * would look as if it were). `tests/lib/landing-reserved-addresses.test.ts` fails when a new top-level entry is missing from here, so a
 * new route forces the decision. Public pages live under /p/ and are not limited by this.
 */
export const RESERVED_TOP_LEVEL_ADDRESSES: readonly string[] = [
  // Entries of src/app (route groups flattened).
  "actions", "admin", "api", "auth", "awards", "big-sisters", "bookshelf", "changelog", "chat", "code-of-conduct", "compliance", "course-preview", "courses", "email-layouts",
  "dashboard", "events", "help", "hosting", "icon", "lesson-preview", "login", "manifest", "members", "mfa", "my-prickles", "no-access",
  "notifications", "opengraph-image", "p", "penned", "prickle-picker", "prickles", "privacy", "projects", "providers", "public-bookshelf", "robots",
  "search", "security", "settings", "sitemap", "streaks", "terms", "unsubscribe", "verify-email", "w", "wheel-of-wonder", "writer-profile",
  // Folders of public/, and what the proxy and the platform answer.
  "favicon", "monitoring", "sw",
];

/** Where a published page is served: /p/<address> for everyone, the bare /<address> inside the member area for a members-only page. */
export const landingPagePath = (slug: string, audience: string | null | undefined): string => (audience === "members" ? `/${slug}` : `/p/${slug}`);

/** Why this address can't be a members-only page's, or null when it can. Plain words, for the editor. */
export function memberAddressProblem(slug: string): string | null {
  return RESERVED_TOP_LEVEL_ADDRESSES.includes(slug) ? `“${slug}” is already used by the app, so a members-only page can't have it as its address. Choose another.` : null;
}

export function isValidSlug(value: string | null | undefined): value is string {
  return Boolean(value && value.length <= SLUG_MAX && SLUG_PATTERN.test(value) && !RESERVED_SLUGS.includes(value));
}

/** "Spring Writing Challenge!" -> "spring-writing-challenge". May be empty when the title has no letters or digits. */
export function slugify(title: string): string {
  return title
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, SLUG_MAX)
    .replace(/-+$/g, "");
}

const BASE58 = "[1-9A-HJ-NP-Za-km-z]{12}";
/** Page and version ids are Tier 2 (never in a URL, docs/decisions/SHORT_IDS_PLAN.md): they travel only between our own client and server, and are checked at the door. */
export const isLandingPageId = (value: unknown): value is string => typeof value === "string" && new RegExp(`^lpg_${BASE58}$`).test(value);
export const isLandingVersionId = (value: unknown): value is string => typeof value === "string" && new RegExp(`^lpgv_${BASE58}$`).test(value);
export const isLandingSiteVersionId = (value: unknown): value is string => typeof value === "string" && new RegExp(`^lpstv_${BASE58}$`).test(value);
