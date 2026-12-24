import { APP_URL } from "@/lib/config";
import type { ShareView } from "./resolve";

/**
 * Checks on a shared link's tags that do not depend on one app: the tags a card is drawn from are all there, the picture is an address a
 * crawler can fetch and has a shape the cards can use, and the tags come early in the page. The Demo gallery shows the result under each
 * card (so a page whose tags are thin is visible there), and the nightly gallery scene runs `ogTagsEarly` against the head the running app
 * really serves.
 *
 * What counts as a good picture is the common guidance of the networks (Facebook, LinkedIn and X ask for about 1.91:1 and at least 600 x 315
 * for a large card; a small summary card wants roughly square), not a rule any one of them publishes for all uses. The 1 MB reach of
 * Instagram's crawler is from a third-party write-up, not Meta's documentation.
 */

export interface LinkCheck {
  id: string;
  ok: boolean;
  detail: string;
}

/** The part of a page a crawler is reported to read (Instagram's, per a third-party guide). Tags past it may never be seen. */
export const CRAWLER_READ_BYTES = 1_000_000;
/** A script or style block this long in front of the tags is the kind that pushes them out of a short read. */
export const HEAVY_BLOCK_BYTES = 50_000;

/** Wide enough for a large card, and its aspect ratio within what the networks crop to (1.91:1 with room either side). */
export const LARGE_MIN = { width: 600, height: 315 };
export const LARGE_RATIO = { min: 1.4, max: 2.1 };
/** The small `summary` card is a square: a picture close to it is not cropped. */
export const SQUARE_RATIO = { min: 0.8, max: 1.25 };

const isHttps = (url: string) => {
  try {
    const u = new URL(url);
    // The app's own address is https where it runs; a local stack serves http, which says nothing about production.
    return u.protocol === "https:" || u.host === new URL(APP_URL).host;
  } catch {
    return false;
  }
};

/** Whether the Open Graph tags of a page's HTML (the head as served) come within what a crawler reads and before any heavy script or style. */
export function ogTagsEarly(html: string): LinkCheck {
  const tags = [...html.matchAll(/<meta[^>]+property=["']og:[a-z_:]+["'][^>]*>/gi)];
  if (tags.length === 0) return { id: "tags-early", ok: false, detail: "The page has no Open Graph tags." };
  const last = tags[tags.length - 1];
  const lastEnd = last.index + last[0].length;
  if (lastEnd > CRAWLER_READ_BYTES) return { id: "tags-early", ok: false, detail: `The Open Graph tags end ${lastEnd.toLocaleString("en-US")} bytes in, past the first ${CRAWLER_READ_BYTES.toLocaleString("en-US")}.` };
  const heavy = [...html.slice(0, lastEnd).matchAll(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi)].find((m) => m[0].length > HEAVY_BLOCK_BYTES && m.index < last.index);
  if (heavy) return { id: "tags-early", ok: false, detail: `A ${heavy[1]} block of ${heavy[0].length.toLocaleString("en-US")} bytes comes before the Open Graph tags.` };
  return { id: "tags-early", ok: true, detail: `The Open Graph tags end ${lastEnd.toLocaleString("en-US")} bytes in, ahead of any large script or style.` };
}

/** The checks for one page's tags; `html` is the head they were written as. */
export function linkChecks(view: ShareView, html: string): LinkCheck[] {
  const { og, twitter } = view.head;
  const checks: LinkCheck[] = [];
  const add = (id: string, ok: boolean, detail: string) => checks.push({ id, ok, detail });

  add("og-title", !!og.title, og.title ? "og:title is set." : "No og:title: readers fall back to the page title.");
  add("og-description", !!og.description, og.description ? "og:description is set." : "No description: the card has only a title.");
  add("og-url", !og.url || isHttps(og.url), og.url ? (isHttps(og.url) ? "og:url is an absolute address." : "og:url is not an absolute https address.") : "No og:url: the address that was pasted is used.");

  const image = og.images[0];
  if (!image) {
    add("og-image", false, "No og:image: every card is text only.");
  } else {
    add("og-image", isHttps(image.url), isHttps(image.url) ? "og:image is an absolute address." : "og:image is not an absolute https address, so a crawler cannot fetch it.");
    add("og-image-alt", !!image.alt, image.alt ? "The picture has a description." : "No og:image:alt.");
    if (image.width && image.height) {
      const ratio = image.width / image.height;
      const large = image.width >= LARGE_MIN.width && image.height >= LARGE_MIN.height;
      const wide = ratio >= LARGE_RATIO.min && ratio <= LARGE_RATIO.max;
      add("og-image-size", large, large ? `${image.width} x ${image.height} is big enough for a large card.` : `${image.width} x ${image.height} is under ${LARGE_MIN.width} x ${LARGE_MIN.height}: networks show it small.`);
      add("og-image-shape", wide, wide ? `The shape (${ratio.toFixed(2)}:1) fits a large card.` : `The shape (${ratio.toFixed(2)}:1) is cropped on a large card (about 1.91:1 fits).`);
    } else {
      add("og-image-size", true, "The size is not declared, so each reader fetches the picture to find out (declaring it avoids that).");
    }
  }
  // X's small card shows the picture as a square, so a wide one is cropped there (the large card is what a wide picture is for).
  if (image?.width && image.height && twitter.card === "summary") {
    const ratio = image.width / image.height;
    const square = ratio >= SQUARE_RATIO.min && ratio <= SQUARE_RATIO.max;
    add("twitter-summary-shape", square, square ? `The shape (${ratio.toFixed(2)}:1) fits the small card.` : `The shape (${ratio.toFixed(2)}:1) is cropped on the small card, which is a square (use the large card for a wide picture).`);
  }
  add("twitter-card", twitter.card === "summary" || twitter.images.length > 0, twitter.card === "summary" || twitter.images.length > 0 ? `The ${twitter.card} card has what it needs.` : "A large Twitter card without a picture.");
  checks.push(ogTagsEarly(html));
  return checks;
}
