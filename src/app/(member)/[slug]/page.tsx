import { cache } from "react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import LandingRender from "@/components/landing/LandingRender";
import { getServiceRepos } from "@/lib/data/server";
import { withLiveData } from "@/lib/landing/live-server";
import { isValidSlug } from "@/lib/landing/slug";

type Params = { params: Promise<{ slug: string }> };

/**
 * A members-only page from the page builder (docs/product/LANDING_PAGES.md, "Who can see a page"), at the bare address `/<address>`, inside
 * the member area: the member layout has already required a signed-in member (it redirects everyone else to /login, and the proxy does the
 * same for a signed-out request, since this path is not on its public list), so by the time this runs there is a member to show it to.
 * The one read uses the service role (the page builder's tables are admin only under row-level security) and returns only a page that is
 * published, not deleted, and set to members; anything else, including a public page (that one lives at /p/<address>) and an address
 * nobody uses, is a plain 404. A static route wins over this one, which is why a members-only page's address may not be one the app
 * already uses (`RESERVED_TOP_LEVEL_ADDRESSES`). Never indexed, and drawn without the website's own header and footer: the member shell has the navigation.
 */
const load = cache(async (slug: string) => (isValidSlug(slug) ? getServiceRepos().landingPages.published(slug, "members") : null));

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { slug } = await params;
  const page = await load(slug);
  if (!page) return { title: "Not found", robots: { index: false } };
  return { title: page.seoTitle || page.title, description: page.seoDescription ?? undefined, robots: { index: false, follow: false } };
}

export default async function MembersLandingPage({ params }: Params) {
  const { slug } = await params;
  const page = await load(slug);
  if (!page) notFound();
  // The site's published style still applies (the site's header and footer do not: this is not a page of the website).
  const site = await getServiceRepos().landingSiteTemplate.published();
  return <LandingRender data={await withLiveData(page.data)} frame={{ pageType: "landing", site }} />;
}
