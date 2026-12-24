import type { MetadataRoute } from "next";
import { headers } from "next/headers";
import { APP_URL, PUBLIC_SITE_LIVE, SITE_URL, WRITER_PROFILES } from "@/lib/config";
import { getServiceRepos } from "@/lib/data/server";
import { SITE_SITEMAP_PATH } from "@/lib/public-bookshelf";
import { isRootHost } from "@/lib/root-routing";
import { sitemapIds, sitemapUrl } from "@/lib/writer-sitemap";

// The list of sitemaps grows with the public pages, so it is read when asked for, not at build.
export const dynamic = "force-dynamic";

/**
 * What crawlers may fetch. The Hub's own pages need a sign-in, so there is nothing for them to read; the pages that are
 * public (landing pages, writer profiles) live on the public site's root host, which is the one that lists the writers' sitemaps
 * (docs/product/WRITER_PROFILES.md): a sitemap belongs to the host whose pages it lists. Once the public site is live, the root host
 * lists its own sitemap (`/sitemap.xml`) and the writers', and the app host lists only its own `/sitemap.xml` (the public Hedgie
 * Bookshelf, which stays there: src/app/sitemap.ts), since it sends the public pages to the root host. Before, every host lists the
 * app host's. If the count cannot be read, the first sitemap is still listed: it exists whatever the count.
 */
export default async function robots(): Promise<MetadataRoute.Robots> {
  const rules = { userAgent: "*", allow: "/", disallow: ["/api/", "/admin/"] };
  const onRoot = PUBLIC_SITE_LIVE && isRootHost((await headers()).get("host"));
  if (PUBLIC_SITE_LIVE && !onRoot) return { rules, sitemap: [`${APP_URL}${SITE_SITEMAP_PATH}`] };
  const count = await getServiceRepos()
    .writerProfiles.publicCount()
    .catch(() => 0);
  return {
    rules,
    sitemap: [`${onRoot ? SITE_URL : APP_URL}${SITE_SITEMAP_PATH}`, ...sitemapIds(count, WRITER_PROFILES.sitemapPageSize).map(sitemapUrl)],
  };
}
