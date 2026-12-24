// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { findScrollContainer, scrollToElement } from "@/lib/scroll-to-element";

type Box = { top?: number; height?: number };

/** A scroller stub: its computed overflow, its box and a scrollTo spy (jsdom does no layout). */
function box(el: HTMLElement, overflowY: string, { top = 0, height = 0 }: Box, scrollHeight: number, clientHeight: number, scrollTop = 0) {
  el.style.overflowY = overflowY;
  el.getBoundingClientRect = () => ({ top, height, bottom: top + height }) as DOMRect;
  Object.defineProperty(el, "scrollHeight", { value: scrollHeight, configurable: true });
  Object.defineProperty(el, "clientHeight", { value: clientHeight, configurable: true });
  el.scrollTop = scrollTop;
  el.scrollTo = vi.fn() as never;
  return el;
}

function tree() {
  // shell (overflow hidden, as tall as its content) > main (overflow auto, scrolls) > target
  const shell = document.createElement("div");
  const main = document.createElement("main");
  const target = document.createElement("div");
  shell.append(main);
  main.append(target);
  document.body.append(shell);
  return { shell, main, target };
}

let reduce = false;
beforeEach(() => {
  reduce = false;
  window.matchMedia = vi.fn(() => ({ matches: reduce }) as unknown as MediaQueryList);
});
afterEach(() => {
  document.body.replaceChildren();
});

describe("scrollToElement", () => {
  it("scrolls the nearest overflow:auto ancestor and never the overflow:hidden shell around it", () => {
    const { shell, main, target } = tree();
    box(shell, "hidden", { top: 0, height: 800 }, 1000, 800);
    box(main, "auto", { top: 100, height: 700 }, 3000, 700, 50);
    box(target, "visible", { top: 500, height: 40 }, 0, 0);

    scrollToElement(target, { block: "start" });

    expect(main.scrollTo).toHaveBeenCalledWith({ top: 50 + (500 - 100), behavior: "auto" });
    expect(shell.scrollTo).not.toHaveBeenCalled();
    expect(shell.scrollTop).toBe(0);
  });

  it("centers the element in its container", () => {
    const { main, target } = tree();
    box(main, "scroll", { top: 100, height: 700 }, 3000, 700, 0);
    box(target, "visible", { top: 500, height: 40 }, 0, 0);

    scrollToElement(target, { block: "center" });

    expect(main.scrollTo).toHaveBeenCalledWith({ top: 400 - (700 - 40) / 2, behavior: "auto" });
  });

  it("does not go above the top", () => {
    const { main, target } = tree();
    box(main, "auto", { top: 100, height: 700 }, 3000, 700, 0);
    box(target, "visible", { top: 110, height: 40 }, 0, 0);

    scrollToElement(target, { block: "center" });

    expect(main.scrollTo).toHaveBeenCalledWith({ top: 0, behavior: "auto" });
  });

  it("skips an auto ancestor that has nothing to scroll and falls back to the document", () => {
    const { main, target } = tree();
    box(main, "auto", { top: 0, height: 700 }, 700, 700);
    box(target, "visible", { top: 900, height: 40 }, 0, 0);
    const doc = (document.scrollingElement ?? document.documentElement) as HTMLElement;
    doc.scrollTo = vi.fn() as never;
    doc.scrollTop = 200;
    Object.defineProperty(window, "innerHeight", { value: 600, configurable: true });

    expect(findScrollContainer(target)).toBeNull();
    scrollToElement(target, { block: "center" });

    expect(main.scrollTo).not.toHaveBeenCalled();
    expect(doc.scrollTo).toHaveBeenCalledWith({ top: 200 + 900 - (600 - 40) / 2, behavior: "auto" });
  });

  it("is smooth only when asked, and instant under reduced motion", () => {
    const { main, target } = tree();
    box(main, "auto", { top: 0, height: 700 }, 3000, 700);
    box(target, "visible", { top: 300, height: 40 }, 0, 0);

    scrollToElement(target, { smooth: true });
    expect(main.scrollTo).toHaveBeenLastCalledWith({ top: 300, behavior: "smooth" });

    reduce = true;
    scrollToElement(target, { smooth: true });
    expect(main.scrollTo).toHaveBeenLastCalledWith({ top: 300, behavior: "auto" });
  });

  it("sets scrollTop when the container has no scrollTo", () => {
    const { main, target } = tree();
    box(main, "auto", { top: 0, height: 700 }, 3000, 700);
    box(target, "visible", { top: 300, height: 40 }, 0, 0);
    (main as { scrollTo?: unknown }).scrollTo = undefined;

    scrollToElement(target);

    expect(main.scrollTop).toBe(300);
  });

  it("works when matchMedia is missing", () => {
    const { main, target } = tree();
    box(main, "auto", { top: 0, height: 700 }, 3000, 700);
    box(target, "visible", { top: 300, height: 40 }, 0, 0);
    (window as { matchMedia?: unknown }).matchMedia = undefined;

    scrollToElement(target, { smooth: true });

    expect(main.scrollTo).toHaveBeenCalledWith({ top: 300, behavior: "smooth" });
  });
});
