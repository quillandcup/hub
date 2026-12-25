import { APP_URL, PUBLIC_SITE_LIVE, SITE_URL, WRITER_PROFILES } from "@/lib/config";
import { getServiceRepos } from "@/lib/data/server";
import { SITE_SITEMAP_PATH } from "@/lib/public-bookshelf";
import { isRootHost } from "@/lib/root-routing";
import { sitemapIds, sitemapUrl } from "@/lib/writer-sitemap";

/**
 * Crawlers that collect text to train AI models. Members' writing must not be used for that (docs/product/WRITER_PROFILES.md, the
 * privacy page), so every host asks them to stay out entirely. This is the list Kajabi's robots.txt carried on the root domain
 * before the cutover, kept as it was (docs/runbooks/DOMAIN_MIGRATION.md). Crawlers that fetch a page to answer a question (search,
 * "ai-input") are not on it: the `Content-Signal` line below says what is allowed.
 */
export const AI_TRAINING_CRAWLERS = ["GPTBot", "ClaudeBot", "Google-Extended", "CCBot", "anthropic-ai", "Applebot-Extended", "Meta-ExternalAgent", "Bytespider"] as const;

/** The Content Signals Policy line: search and live AI answers may use the pages, training may not (https://contentsignals.org). */
export const CONTENT_SIGNAL = "Content-Signal: search=yes, ai-input=yes, ai-train=no";

/** What every crawler may not fetch: the Hub's own pages need a sign-in, so only the API and the admin area are named. */
const DISALLOWED_PATHS = ["/api/", "/admin/"];

/**
 * The sitemaps a host lists. The public pages (landing pages, writer profiles) live on the public site's root host, which is the one
 * that lists the writers' sitemaps (docs/product/WRITER_PROFILES.md): a sitemap belongs to the host whose pages it lists. Once the
 * public site is live, the root host lists its own sitemap (`/sitemap.xml`) and the writers', and the app host lists only its own
 * `/sitemap.xml` (the public Hedgie Bookshelf, which stays there: src/app/sitemap.ts). Before, every host lists the app host's. If the
 * count cannot be read, the first sitemap is still listed: it exists whatever the count.
 */
export async function robotsSitemaps(host: string | null): Promise<string[]> {
  const onRoot = PUBLIC_SITE_LIVE && isRootHost(host);
  if (PUBLIC_SITE_LIVE && !onRoot) return [`${APP_URL}${SITE_SITEMAP_PATH}`];
  const count = await getServiceRepos()
    .writerProfiles.publicCount()
    .catch(() => 0);
  return [`${onRoot ? SITE_URL : APP_URL}${SITE_SITEMAP_PATH}`, ...sitemapIds(count, WRITER_PROFILES.sitemapPageSize).map(sitemapUrl)];
}

/** The robots.txt text: one group for everyone (with the content signal), one that shuts out the AI training crawlers, the sitemaps. */
export function renderRobotsTxt(sitemaps: string[]): string {
  const everyone = ["User-agent: *", CONTENT_SIGNAL, "Allow: /", ...DISALLOWED_PATHS.map((path) => `Disallow: ${path}`)];
  const training = [...AI_TRAINING_CRAWLERS.map((agent) => `User-agent: ${agent}`), "Disallow: /"];
  return [everyone.join("\n"), training.join("\n"), sitemaps.map((url) => `Sitemap: ${url}`).join("\n")].filter(Boolean).join("\n\n") + "\n";
}
