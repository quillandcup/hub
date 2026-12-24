import type { MetadataRoute } from "next";
import { headers } from "next/headers";
import { PUBLIC_SITE_LIVE, SITE_URL } from "@/lib/config";
import { publicBookshelfUrl } from "@/lib/public-bookshelf";
import { isRootHost } from "@/lib/root-routing";

/**
 * The site's own sitemap, at /sitemap.xml: the public pages that are not one per member (the writers' profiles have their own,
 * at /w/sitemap/<n>.xml, listed beside it in robots.txt). A sitemap may list only addresses on its own host, so each host answers
 * with its own: the app host lists the public Hedgie Bookshelf (its page, canonical on the app host), and, once the public site is
 * live, the root host lists its homepage. A new public page of this kind is one more line here (docs/product/WRITER_PROFILES.md,
 * "The public Hedgie Bookshelf"). No dates: nothing here says when the shelf last changed without a read, and an honest list
 * without them is better than a guess.
 */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  if (PUBLIC_SITE_LIVE && isRootHost((await headers()).get("host"))) return [{ url: `${SITE_URL}/` }];
  return [{ url: publicBookshelfUrl() }];
}
