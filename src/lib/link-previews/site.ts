import type { Metadata } from "next";

/**
 * What every page of the Hub says about itself when a link to it is shared and the page says nothing more: the site description, the
 * Open Graph type, the Twitter card, and the picture (`src/app/opengraph-image.jpg`, a file Next serves and names in the tags itself).
 * The root layout spreads `siteShareMetadata()` into its `metadata`, and the Demo gallery (`src/lib/link-previews/resolve.ts`) starts
 * from the same object, so what it shows for a page is what the layout gives it.
 *
 * Next merges a page's `openGraph` and `twitter` over these as whole objects (a page that sets `openGraph` loses the picture below).
 * Every page type of the app that builds its own tags is listed in `src/lib/gallery/link-preview-surfaces.ts`.
 */
export const SITE_DESCRIPTION = "The Quill & Cup member hub: find prickles and events, track your writing streaks and projects, and connect with fellow writers.";

/** The picture a page with no tags of its own shares: the file `src/app/opengraph-image.jpg`, which Next serves at this path (with a hash after it). */
export const SITE_SHARE_IMAGE = { path: "/opengraph-image.jpg", width: 1200, height: 630, type: "image/jpeg" } as const;

export function siteShareMetadata(): Pick<Metadata, "description" | "openGraph" | "twitter"> {
  return {
    description: SITE_DESCRIPTION,
    // No og:site_name: its "&" is escaped to "&amp;", which Slack's iPhone app shows literally.
    // Slack falls back to the domain.
    openGraph: { type: "website" },
    twitter: { card: "summary_large_image" },
  };
}
