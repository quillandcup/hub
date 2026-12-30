// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { LANDING_BLOCK_SEEN, LANDING_CTA_CLICKED, blockSeenEvent, ctaClickedEvent, isSeen, sendLandingEvent } from "@/lib/landing/depth-events";

afterEach(() => {
  delete window.gtag;
});

describe("landing depth events", () => {
  it("builds the block-seen payload with the page, the block's type and place, and the block count", () => {
    expect(blockSeenEvent("home", { type: "Hero", position: 1 }, 7)).toEqual({
      name: LANDING_BLOCK_SEEN,
      params: { page_slug: "home", block_type: "Hero", block_position: 1, block_count: 7 },
    });
  });

  it("builds the click payload with the kind of control", () => {
    expect(ctaClickedEvent("join", { type: "OptIn", position: 3 }, "form")).toEqual({
      name: LANDING_CTA_CLICKED,
      params: { page_slug: "join", block_type: "OptIn", block_position: 3, cta_kind: "form" },
    });
  });

  it("counts a block as seen at half its height, or at half the viewport for a taller block", () => {
    const entry = (ratio: number, shown: number, viewport: number | null) => ({ intersectionRatio: ratio, intersectionRect: { height: shown }, rootBounds: viewport === null ? null : { height: viewport } });
    expect(isSeen(entry(0.5, 100, 800))).toBe(true);
    expect(isSeen(entry(0.2, 100, 800))).toBe(false);
    expect(isSeen(entry(0.2, 400, 800))).toBe(true);
    expect(isSeen(entry(0.2, 400, null))).toBe(false);
    expect(isSeen(entry(0.2, 400, 0))).toBe(false);
  });

  it("sends through gtag when it exists", () => {
    window.gtag = vi.fn();
    const event = blockSeenEvent("home", { type: "Hero", position: 1 }, 2);
    sendLandingEvent(event);
    expect(window.gtag).toHaveBeenCalledWith("event", LANDING_BLOCK_SEEN, event.params);
  });

  it("does nothing, and does not throw, without gtag or when gtag throws", () => {
    const event = blockSeenEvent("home", { type: "Hero", position: 1 }, 2);
    expect(() => sendLandingEvent(event)).not.toThrow();
    window.gtag = vi.fn(() => {
      throw new Error("blocked");
    });
    expect(() => sendLandingEvent(event)).not.toThrow();
  });
});
