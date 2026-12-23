import type { Metadata } from "next";
import { shareText, shareTitle, type ShareCard } from "@/lib/penned-share";

export const PENNED_GENERIC_TITLE = "Quill & Cup Penned: a year of writing";
export const PENNED_GENERIC_TEXT = "Writing together, one prickle at a time.";
/** What the link preview and the page say under the title: the numbers are in the picture, so the words only point to the community. */
export const PENNED_FIND_OUT = "Find out about Quill & Cup";

/**
 * The head of a shared year-in-review page (`/penned/share`), from the card its token holds (null for no or a bad token: the generic card)
 * the titles of its books and the names of its awards that are public right now. `pageUrl` and `imageUrl` are absolute: the picture is the one drawn from the
 * same token (`/api/penned/card`), which is what the networks need. The page's `generateMetadata` and the Demo gallery both call this.
 */
export function pennedShareMetadata({ card, titles, awards = [], pageUrl, imageUrl }: { card: ShareCard | null; titles: readonly string[]; awards?: readonly string[]; pageUrl: string; imageUrl: string }): Metadata {
  const title = card ? shareTitle(card) : PENNED_GENERIC_TITLE;
  const description = card ? PENNED_FIND_OUT : PENNED_GENERIC_TEXT;
  // The picture's description is for people who can't see it, so it does say what is on it.
  const alt = card ? shareText(card, titles, awards) : PENNED_GENERIC_TEXT;
  const image = { url: imageUrl, width: 1200, height: 630, alt };
  return {
    title,
    description,
    robots: { index: false, follow: false },
    openGraph: { type: "website", url: pageUrl, title, description, images: [image] },
    twitter: { card: "summary_large_image", title, description, images: [{ url: image.url, alt }] },
  };
}
