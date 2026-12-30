"use client";

import { useEffect } from "react";
import { BLOCK_ATTRIBUTE, CTA_ATTRIBUTE, blockSeenEvent, ctaClickedEvent, isSeen, sendLandingEvent, type BlockRef } from "@/lib/landing/depth-events";

/**
 * Tells Google Analytics how far down a public landing page a visitor got (docs/product/LANDING_PAGES.md, "Reading depth").
 * It draws nothing. The server-rendered blocks carry `data-lp-block="<type>"` on their box and the buttons and sign-up form carry
 * `data-lp-cta`; this one observer and two delegated listeners read those marks, so no block becomes a client component.
 *
 * - `landing_block_seen`: the first time each top-level block is half on screen (or half the viewport, for a taller one), once per page view.
 * - `landing_cta_clicked`: a marked button is clicked, or the sign-up form is submitted (the browser has checked its fields by then).
 *
 * Events go through `gtag` only, so Consent Mode decides what GA keeps, as for page views; with no GA on the page nothing happens.
 * Mounted by the public route only, never in the editor or the preview.
 */
export default function DepthTracker({ slug }: { slug: string }) {
  useEffect(() => {
    const frame = document.querySelector("[data-lp-frame] main") ?? document;
    const top = Array.from(frame.querySelectorAll<HTMLElement>(`[${BLOCK_ATTRIBUTE}]`)).filter((el) => !el.parentElement?.closest(`[${BLOCK_ATTRIBUTE}]`));
    const refOf = (el: Element): BlockRef => ({ type: el.getAttribute(BLOCK_ATTRIBUTE) ?? "", position: top.indexOf(el as HTMLElement) + 1 });

    let observer: IntersectionObserver | null = null;
    if (typeof IntersectionObserver !== "undefined") {
      const seen = new Set<Element>();
      observer = new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            if (seen.has(entry.target) || !entry.isIntersecting || !isSeen(entry)) continue;
            seen.add(entry.target);
            observer?.unobserve(entry.target);
            sendLandingEvent(blockSeenEvent(slug, refOf(entry.target), top.length));
          }
        },
        // Fine steps, so a block taller than the screen is noticed once it fills half of it.
        { threshold: Array.from({ length: 21 }, (_, i) => i / 20) },
      );
      for (const el of top) observer.observe(el);
    }

    // The block a button sits in; 0 and its own name when it is in no block (the exit popup draws over the page).
    const refAround = (el: Element): BlockRef => {
      const box = el.closest(`[${BLOCK_ATTRIBUTE}]`);
      const outer = box ? top.find((t) => t === box || t.contains(box)) : undefined;
      return outer ? refOf(outer) : { type: "popup", position: 0 };
    };
    const onClick = (event: MouseEvent) => {
      const target = event.target instanceof Element ? event.target.closest(`[${CTA_ATTRIBUTE}]`) : null;
      if (target && target.tagName !== "FORM") sendLandingEvent(ctaClickedEvent(slug, refAround(target), "button"));
    };
    const onSubmit = (event: Event) => {
      const target = event.target instanceof Element ? event.target.closest(`form[${CTA_ATTRIBUTE}]`) : null;
      if (target) sendLandingEvent(ctaClickedEvent(slug, refAround(target), "form"));
    };
    document.addEventListener("click", onClick);
    document.addEventListener("submit", onSubmit);
    return () => {
      observer?.disconnect();
      document.removeEventListener("click", onClick);
      document.removeEventListener("submit", onSubmit);
    };
  }, [slug]);

  return null;
}
