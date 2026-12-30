"use client";

import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import Icon from "@/components/Icon";
import Tooltip from "@/components/Tooltip";

/** The space between two cards, in pixels: the `gap-4` the Testimonials block puts on its list. */
const GAP = 16;

/**
 * The scrolling-row layout of the Testimonials block (`layout: "row"`): the cards sit side by side in a strip that scrolls
 * sideways and snaps to a card, with Previous and Next buttons. The scrolling is the browser's own (`overflow-x`), so it works
 * with no script; the buttons need script and are not drawn until it runs, or when every card already fits. No autoplay.
 * `children` is the block's list of cards (the slot), whose classes size the cards against this wrapper (`@container`).
 */
export default function TestimonialsRow({ children }: { children: ReactNode }) {
  const scroller = useRef<HTMLDivElement>(null);
  const [state, setState] = useState({ scrollable: false, atStart: true, atEnd: true });

  const measure = useCallback(() => {
    const el = scroller.current;
    if (!el) return;
    const next = { scrollable: el.scrollWidth > el.clientWidth + 1, atStart: el.scrollLeft <= 1, atEnd: el.scrollLeft + el.clientWidth >= el.scrollWidth - 1 };
    setState((prev) => (prev.scrollable === next.scrollable && prev.atStart === next.atStart && prev.atEnd === next.atEnd ? prev : next));
  }, []);

  useEffect(() => {
    measure();
    const el = scroller.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [measure]);

  /** One card at a time (most of a screen when a card's width can't be read); the snap points finish the move. */
  const scrollByCard = useCallback((direction: 1 | -1) => {
    const el = scroller.current;
    if (!el || typeof el.scrollBy !== "function") return;
    const card = el.firstElementChild?.firstElementChild as HTMLElement | null | undefined;
    const step = card?.offsetWidth ? card.offsetWidth + GAP : el.clientWidth * 0.9;
    const reduceMotion = typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollBy({ left: direction * step, behavior: reduceMotion ? "auto" : "smooth" });
  }, []);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    // Only when the strip itself has focus: a "Read more" button inside keeps its own keys.
    if (e.target !== e.currentTarget || e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
      e.preventDefault();
      scrollByCard(e.key === "ArrowRight" ? 1 : -1);
    }
  };

  const button = "inline-flex h-9 w-9 items-center justify-center rounded-full border border-current bg-tile text-ink transition-opacity focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:opacity-40";

  return (
    <div className="@container">
      <div
        ref={scroller}
        role="region"
        aria-label="Testimonials, scrolls sideways"
        tabIndex={0}
        onScroll={measure}
        onKeyDown={onKeyDown}
        className="snap-x snap-mandatory overflow-x-auto overscroll-x-contain focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
      >
        {children}
      </div>
      {state.scrollable && (
        <div className="flex justify-end gap-2 pb-2">
          <Tooltip content="Previous testimonials">
            <button type="button" aria-label="Previous testimonials" disabled={state.atStart} onClick={() => scrollByCard(-1)} className={button}>
              <Icon name="previous" className="h-4 w-4" />
            </button>
          </Tooltip>
          <Tooltip content="Next testimonials">
            <button type="button" aria-label="Next testimonials" disabled={state.atEnd} onClick={() => scrollByCard(1)} className={button}>
              <Icon name="next" className="h-4 w-4" />
            </button>
          </Tooltip>
        </div>
      )}
    </div>
  );
}
