import type { ShareView } from "@/lib/link-previews/resolve";
import { gallerySrc } from "./link-preview-images";

/**
 * What the platform cards are drawn from, decided once: the text each shows (cut by the card's own CSS, not here) and the picture
 * with the shape that decides whether it goes large above the text or small beside it. How a platform really decides is not published
 * for all uses; the rule here is the common one (a picture about 1.91:1 is a large card, a squarer or smaller one a small card), a guess
 * the captions say so.
 */

/** A picture at least this wide for its height is drawn as a large card. */
export const LARGE_RATIO_MIN = 1.4;

export interface CardPicture {
  /** Where the frame loads it from (the gallery's own route or the site's file). */
  src: string;
  alt: string;
  /** Width over height, from the declared size or the sample's hint; null when neither is known (then it is taken as a large picture). */
  ratio: number | null;
  large: boolean;
}

export interface CardContent {
  host: string;
  siteName: string | null;
  title: string;
  description: string | null;
  picture: CardPicture | null;
}

/** The picture of a view, or null when it names none or one the gallery cannot load. `pictureOf` says which of the page's pictures counts. */
export function cardPicture(view: ShareView, which: "og" | "twitter", hint?: { width: number; height: number }): CardPicture | null {
  const image = which === "twitter" ? (view.head.twitter.images[0] ?? null) : (view.head.og.images[0] ?? null);
  const src = gallerySrc(image?.url);
  if (!image || !src) return null;
  const size = image.width && image.height ? { width: image.width, height: image.height } : hint;
  const ratio = size ? size.width / size.height : null;
  return { src, alt: image.alt ?? "", ratio, large: ratio === null || ratio >= LARGE_RATIO_MIN };
}

/** The text and picture of a view as the Open Graph platforms read them: the Hub's own reader's title and description, the og picture. */
export function cardContent(view: ShareView, hint?: { width: number; height: number }): CardContent {
  return {
    host: view.host,
    siteName: view.read.siteName,
    title: view.read.title ?? view.host,
    description: view.read.description,
    picture: cardPicture(view, "og", hint),
  };
}
