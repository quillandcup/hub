import type { Metadata } from "next";
import { PUBLIC_PAGES_URL } from "@/lib/config";
import { PRESETS } from "@/lib/media/presets";

const SOCIAL_IMAGE_SIZE = PRESETS.event_hero;

/**
 * The head of a published landing page (`/p/<slug>`): the title staff wrote for search and sharing (else the page's own), the
 * description, the canonical address, and the social image when one was chosen (a card with a picture is the large one). `imageUrl`
 * is absolute (the media route's address of the chosen asset) and `faviconSrc` is the page's or the site's own icon, or null for the
 * app's. `canonical` is the page's one address when it is not `/p/<slug>` on the public pages' host (`PUBLIC_PAGES_URL`; the homepage, `/` on the public site). The page's `generateMetadata` and the Demo gallery both call this.
 */
export function landingPageMetadata(
  page: { slug: string; title: string; seoTitle: string | null; seoDescription: string | null },
  { imageUrl, faviconSrc, canonical }: { imageUrl: string | null; faviconSrc: string | null; canonical?: string },
): Metadata {
  const title = page.seoTitle || page.title;
  // The social image is served as the `event_hero` preset, which is cropped to this size whatever was uploaded.
  const image = imageUrl ? [{ url: imageUrl, width: SOCIAL_IMAGE_SIZE.width, height: SOCIAL_IMAGE_SIZE.height, alt: title }] : undefined;
  const url = canonical ?? `${PUBLIC_PAGES_URL}/p/${page.slug}`;
  return {
    title,
    description: page.seoDescription ?? undefined,
    ...(faviconSrc ? { icons: { icon: faviconSrc } } : {}),
    alternates: { canonical: url },
    openGraph: { title, description: page.seoDescription ?? undefined, type: "website", url, images: image },
    twitter: { card: image ? "summary_large_image" : "summary", title, description: page.seoDescription ?? undefined, images: image?.map((i) => i.url) },
  };
}
