import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { PUBLIC_PAGES_URL, PUBLIC_SITE_LIVE, SITE_URL } from "@/lib/config";
import { HOME_SLUG, landingPreviewInputs, publicLandingElement, loadPublishedLandingPage } from "@/lib/landing/public-page";
import { landingPageMetadata } from "@/lib/link-previews/landing";
import { isRootHost } from "@/lib/root-routing";

type Params = { params: Promise<{ slug: string }> };

/**
 * A published landing page (docs/product/LANDING_PAGES.md), for anyone: no sign-in, no member data. The one read runs with the
 * service role and returns only a page that is published, not deleted and open to everyone, so a draft, a deleted page, a members-only
 * page (served inside the member area instead, src/app/(member)/[slug]/page.tsx) and an address that was never used are all the same 404. Nothing here sends anything to an analytics provider; the site's consent
 * banner and tracking rules apply as on every page (docs/product/ANALYTICS.md).
 *
 * Its canonical address and social image name PUBLIC_PAGES_URL (the root host once the public site is live, the Hub host before). The page with slug `home` is the root host's homepage (`/`), so it has one address: its canonical is `/` on the public site,
 * and on the root host /p/home redirects there.
 */
export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { slug } = await params;
  const page = await loadPublishedLandingPage(slug);
  if (!page) return { title: "Not found", robots: { index: false } };
  const inputs = await landingPreviewInputs(page, PUBLIC_PAGES_URL);
  return landingPageMetadata(page, { ...inputs, ...(PUBLIC_SITE_LIVE && page.slug === HOME_SLUG ? { canonical: `${SITE_URL}/` } : {}) });
}

export default async function PublicLandingPage({ params }: Params) {
  const { slug } = await params;
  const page = await loadPublishedLandingPage(slug);
  if (!page) notFound();
  if (page.slug === HOME_SLUG && isRootHost((await headers()).get("host"))) redirect("/");
  return publicLandingElement(page);
}
