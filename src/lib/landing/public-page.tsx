import { cache } from "react";
import type { Metadata } from "next";
import LandingRender from "@/components/landing/LandingRender";
import { getServiceRepos } from "@/lib/data/server";
import { withLiveData } from "@/lib/landing/live-server";
import { pageOverrides, resolveFaviconAssetId } from "@/lib/landing/style";
import { isValidSlug } from "@/lib/landing/slug";
import { landingPageMetadata } from "@/lib/link-previews/landing";
import { mediaSrc } from "@/lib/media/url";

/**
 * The public read and render of a landing page, shared by /p/<slug> and by the homepage (`/` on the root host shows the page
 * with slug HOME_SLUG). The one read runs with the service role and returns only a page that is published and not deleted, so a
 * draft, a deleted page and an address never used are all "no page" (docs/product/LANDING_PAGES.md).
 */

/** The landing page the root host's homepage shows (admin: /admin/pages/home). Its own /p/home address redirects to `/`. */
export const HOME_SLUG = "home";

export type PublishedLandingPage = NonNullable<Awaited<ReturnType<ReturnType<typeof getServiceRepos>["landingPages"]["published"]>>>;

export const loadPublishedLandingPage = cache(async (slug: string) => (isValidSlug(slug) ? getServiceRepos().landingPages.published(slug, "public") : null));

/** The picture and icon a published page's link preview needs (`imageBase` is the origin its social image's address is built on). */
export async function landingPreviewInputs(page: PublishedLandingPage, imageBase: string): Promise<{ imageUrl: string | null; faviconSrc: string | null }> {
  // The favicon: this page's own, or the site's published one. None means the app's icon stays.
  const favicon = resolveFaviconAssetId((await getServiceRepos().landingSiteTemplate.published())?.favicon.assetId, pageOverrides(page.data).favicon);
  return { imageUrl: page.socialImageAssetId ? `${imageBase}${mediaSrc(page.socialImageAssetId, "event_hero")}` : null, faviconSrc: favicon ? mediaSrc(favicon, "thumb") : null };
}

/** The head of the page at its one address `canonical` (the homepage, `/`): the page's SEO fields through the shared builder (src/lib/link-previews/landing.ts). */
export async function publicLandingMetadata(page: PublishedLandingPage, canonical: string, imageBase: string): Promise<Metadata> {
  return landingPageMetadata(page, { ...(await landingPreviewInputs(page, imageBase)), canonical });
}

/** The page as visitors see it. The site's design is the PUBLISHED copy, so a draft of it never reaches a visitor; live blocks get their figures for this render only. */
export async function publicLandingElement(page: PublishedLandingPage) {
  const site = await getServiceRepos().landingSiteTemplate.published();
  return <LandingRender data={await withLiveData(page.data)} frame={{ pageType: page.pageType, site }} structuredData />;
}
