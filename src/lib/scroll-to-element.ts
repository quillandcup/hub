/**
 * Scroll an element into view without moving anything but the container that really scrolls it.
 *
 * `Element.scrollIntoView` also scrolls every ancestor that can scroll, and browsers count an
 * `overflow: hidden` ancestor as one. The member shell is exactly that (a `h-dvh overflow-hidden`
 * wrapper around the `<main>` that scrolls), so a call from a page left the wrapper shifted, and the
 * navigation rail and the page showed a blank band under them. This walks up to the nearest ancestor
 * that scrolls by itself (`overflow-y: auto | scroll` and taller inside than it shows), else the
 * document, and sets only its scroll position. `hidden` and `clip` ancestors are never touched.
 */

export type ScrollToElementOptions = {
  /** Where the element ends up in the container: its top edge, or its middle. Default "start". */
  block?: "start" | "center";
  /** Animate the scroll. Ignored (instant) when the member prefers reduced motion. Default false. */
  smooth?: boolean;
};

/** The nearest ancestor that scrolls on its own (never an `overflow: hidden` or `clip` one), else null. */
export function findScrollContainer(el: Element): HTMLElement | null {
  for (let node = el.parentElement; node; node = node.parentElement) {
    const { overflowY } = getComputedStyle(node);
    if ((overflowY === "auto" || overflowY === "scroll") && node.scrollHeight > node.clientHeight) return node;
  }
  return null;
}

export function scrollToElement(el: Element, { block = "start", smooth = false }: ScrollToElementOptions = {}) {
  const reduce = typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const behavior: ScrollBehavior = smooth && !reduce ? "smooth" : "auto";

  const found = findScrollContainer(el);
  const container: Element | null = found ?? document.scrollingElement ?? document.documentElement;
  // The visible window of the container, in viewport coordinates. For the document that is the viewport.
  const view = found
    ? { top: found.getBoundingClientRect().top, height: found.clientHeight }
    : { top: 0, height: window.innerHeight };

  const rect = el.getBoundingClientRect();
  let top = container.scrollTop + (rect.top - view.top);
  if (block === "center") top -= (view.height - rect.height) / 2;
  top = Math.max(0, top);

  if (typeof container.scrollTo === "function") container.scrollTo({ top, behavior });
  else container.scrollTop = top;
}
