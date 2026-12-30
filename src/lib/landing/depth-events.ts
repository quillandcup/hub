/**
 * The Google Analytics events the public landing pages send: which block a visitor reached, and which sign-up button or form
 * they used (docs/product/LANDING_PAGES.md, "Reading depth"). Client-safe and free of the DOM: this file only names the events and
 * builds their payload, so the shape is tested in one place. They go through `gtag` only (src/components/landing/DepthTracker.tsx),
 * so they follow the consent banner exactly as page views do. No visitor text or id is ever part of a payload.
 */

export const LANDING_BLOCK_SEEN = "landing_block_seen";
export const LANDING_CTA_CLICKED = "landing_cta_clicked";

/** What the page marks on the blocks and the buttons the tracker reads. */
export const BLOCK_ATTRIBUTE = "data-lp-block";
export const CTA_ATTRIBUTE = "data-lp-cta";

/** A visitor counts as having seen a block when this much of it is on screen, or this much of the viewport is filled by a block taller than the screen. */
export const SEEN_RATIO = 0.5;

export type CtaKind = "button" | "form";

export type LandingEvent =
  | { name: typeof LANDING_BLOCK_SEEN; params: { page_slug: string; block_type: string; block_position: number; block_count: number } }
  | { name: typeof LANDING_CTA_CLICKED; params: { page_slug: string; block_type: string; block_position: number; cta_kind: CtaKind } };

/** A block as the page draws it: its type (`Hero`, `FaqBlock`...) and its 1-based place among the page's top-level blocks (0 when it is not one, such as a popup). */
export type BlockRef = { type: string; position: number };

export function blockSeenEvent(pageSlug: string, block: BlockRef, blockCount: number): LandingEvent {
  return { name: LANDING_BLOCK_SEEN, params: { page_slug: pageSlug, block_type: block.type, block_position: block.position, block_count: blockCount } };
}

export function ctaClickedEvent(pageSlug: string, block: BlockRef, kind: CtaKind): LandingEvent {
  return { name: LANDING_CTA_CLICKED, params: { page_slug: pageSlug, block_type: block.type, block_position: block.position, cta_kind: kind } };
}

/** Whether `entry` shows enough of its block: half the block, or half the viewport when the block is taller than that. */
export function isSeen(entry: { intersectionRatio: number; intersectionRect: { height: number }; rootBounds: { height: number } | null }): boolean {
  if (entry.intersectionRatio >= SEEN_RATIO) return true;
  return entry.rootBounds !== null && entry.rootBounds.height > 0 && entry.intersectionRect.height >= entry.rootBounds.height * SEEN_RATIO;
}

/** Sends `event` to Google Analytics if it is loaded (no GA id, or a blocker, means nothing is sent). Consent Mode decides what GA keeps. Never throws. */
export function sendLandingEvent(event: LandingEvent): void {
  try {
    window.gtag?.("event", event.name, event.params);
  } catch {
    // Analytics must never break the page.
  }
}
