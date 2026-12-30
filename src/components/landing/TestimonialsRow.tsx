"use client";

import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import Icon from "@/components/Icon";
import Tooltip from "@/components/Tooltip";
import { TestimonialRowContext } from "./testimonial-row-context";

/** The space between two cards, in pixels: the `gap-4` the Testimonials block puts on its list. */
const GAP = 16;

/** How far in from an edge a card must reach to count as in view, in pixels (a sliver of the next card is a peek, not "shown"). */
const SHOWN = 24;

type RowState = { scrollable: boolean; atStart: boolean; atEnd: boolean; first: number; last: number; count: number };
const INITIAL: RowState = { scrollable: false, atStart: true, atEnd: true, first: 0, last: 0, count: 0 };

/** The fade at an edge that still has more behind it. A mask, so it works on any section colour. */
const fadeStyle = (atStart: boolean, atEnd: boolean) => {
  const mask = `linear-gradient(to right, ${atStart ? "#000 0" : "transparent 0, #000 2rem"}, ${atEnd ? "#000 100%" : "#000 calc(100% - 2rem), transparent 100%"})`;
  return { maskImage: mask, WebkitMaskImage: mask };
};

/**
 * The scrolling-row layout of the Testimonials block (`layout: "row"`): the cards sit side by side in a strip that scrolls sideways and
 * snaps to a card. The scrolling is the browser's own (`overflow-x`), so it works with no script. With script, and when the cards do not
 * all fit, it also draws what says there is more: large Previous and Next buttons over the strip's edges, a soft fade on an edge that has
 * more behind it, a caption ("1-3 of 10") and a dot for each card. The cards are sized so a peek of the next one always shows.
 * No autoplay. `children` is the block's list of cards (the slot), whose classes size the cards against this wrapper (`@container`).
 */
export default function TestimonialsRow({ children }: { children: ReactNode }) {
  const scroller = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<RowState>(INITIAL);

  /** The cards of the strip: the children of the slot's list. */
  const cards = useCallback(() => [...(scroller.current?.firstElementChild?.children ?? [])] as HTMLElement[], []);

  const measure = useCallback(() => {
    const el = scroller.current;
    if (!el) return;
    const list = cards();
    const box = el.getBoundingClientRect();
    let first = -1;
    let last = -1;
    list.forEach((card, i) => {
      const r = card.getBoundingClientRect();
      // In view when at least SHOWN pixels of it are inside the strip.
      if (r.right - box.left > SHOWN && box.right - r.left > SHOWN) {
        if (first < 0) first = i;
        last = i;
      }
    });
    const next: RowState = {
      scrollable: el.scrollWidth > el.clientWidth + 1,
      atStart: el.scrollLeft <= 1,
      atEnd: el.scrollLeft + el.clientWidth >= el.scrollWidth - 1,
      first: Math.max(first, 0),
      last: Math.max(last, 0),
      count: list.length,
    };
    setState((prev) => (Object.keys(next) as (keyof RowState)[]).every((k) => prev[k] === next[k]) ? prev : next);
  }, [cards]);

  useEffect(() => {
    measure();
    const el = scroller.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [measure]);

  const reduceMotion = () => typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  /** One card at a time (most of a screen when a card's width can't be read); the snap points finish the move. */
  const scrollByCard = useCallback((direction: 1 | -1) => {
    const el = scroller.current;
    if (!el || typeof el.scrollBy !== "function") return;
    const card = cards()[0];
    const step = card?.offsetWidth ? card.offsetWidth + GAP : el.clientWidth * 0.9;
    el.scrollBy({ left: direction * step, behavior: reduceMotion() ? "auto" : "smooth" });
  }, [cards]);

  /** Bring card `index` to the start of the strip. */
  const scrollToCard = (index: number) => {
    const el = scroller.current;
    const card = cards()[index];
    if (!el || !card || typeof el.scrollTo !== "function") return;
    const left = card.getBoundingClientRect().left - el.getBoundingClientRect().left + el.scrollLeft;
    el.scrollTo({ left, behavior: reduceMotion() ? "auto" : "smooth" });
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    // Only when the strip itself has focus: a button inside a card keeps its own keys.
    if (e.target !== e.currentTarget || e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
      e.preventDefault();
      scrollByCard(e.key === "ArrowRight" ? 1 : -1);
    }
  };

  // Large, solid and high contrast (the card's colour on the text colour), over the strip's edge, so they are seen and easy to hit.
  const arrow = "absolute top-1/2 inline-flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full border-2 border-tile bg-ink text-tile shadow-lg transition-opacity hover:opacity-90 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:opacity-30";

  return (
    <TestimonialRowContext.Provider value>
      <div className="@container">
        <div className="relative">
          <div
            ref={scroller}
            role="region"
            aria-label="Testimonials, scrolls sideways"
            tabIndex={0}
            onScroll={measure}
            onKeyDown={onKeyDown}
            style={state.scrollable ? fadeStyle(state.atStart, state.atEnd) : undefined}
            className="snap-x snap-mandatory overflow-x-auto overscroll-x-contain focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
          >
            {children}
          </div>
          {state.scrollable && (
            <>
              <Tooltip content="Previous testimonials">
                <button type="button" aria-label="Previous testimonials" disabled={state.atStart} onClick={() => scrollByCard(-1)} className={`${arrow} left-1 @columns:-left-5`}>
                  <Icon name="previous" className="h-5 w-5" />
                </button>
              </Tooltip>
              <Tooltip content="Next testimonials">
                <button type="button" aria-label="Next testimonials" disabled={state.atEnd} onClick={() => scrollByCard(1)} className={`${arrow} right-1 @columns:-right-5`}>
                  <Icon name="next" className="h-5 w-5" />
                </button>
              </Tooltip>
            </>
          )}
        </div>
        {state.scrollable && state.count > 1 && (
          <div className="flex flex-col items-center gap-1 pb-2 text-sm">
            <p data-testid="testimonials-position">
              {state.first === state.last ? `${state.first + 1} of ${state.count}` : `${state.first + 1}–${state.last + 1} of ${state.count}`}
            </p>
            <div role="group" aria-label="Go to a testimonial" className="flex flex-wrap justify-center">
              {Array.from({ length: state.count }, (_, i) => {
                const shown = i >= state.first && i <= state.last;
                return (
                  <button
                    key={i}
                    type="button"
                    aria-label={`Go to testimonial ${i + 1}`}
                    aria-current={i === state.first ? "true" : undefined}
                    onClick={() => scrollToCard(i)}
                    className="group inline-flex h-6 w-6 items-center justify-center rounded-full focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-0"
                  >
                    <span aria-hidden="true" className={`block h-2.5 w-2.5 rounded-full border-2 border-ink ${shown ? "bg-ink" : "bg-transparent"}`} />
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </TestimonialRowContext.Provider>
  );
}
