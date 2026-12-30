// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render } from "@testing-library/react";
import DepthTracker from "@/components/landing/DepthTracker";

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}

type Callback = (entries: Partial<IntersectionObserverEntry>[]) => void;
let callback: Callback;
let observed: Element[];
let disconnected = false;

class FakeObserver {
  constructor(cb: Callback) {
    callback = cb;
    observed = [];
    disconnected = false;
  }
  observe(el: Element) {
    observed.push(el);
  }
  unobserve(el: Element) {
    observed = observed.filter((o) => o !== el);
  }
  disconnect() {
    disconnected = true;
  }
}

const show = (el: Element, ratio = 0.6, viewport = 800) =>
  callback([{ target: el, isIntersecting: true, intersectionRatio: ratio, intersectionRect: { height: 100 } as DOMRectReadOnly, rootBounds: { height: viewport } as DOMRectReadOnly }]);

function page() {
  return (
    <div data-lp-frame>
      <header>
        <div data-lp-block="Header" />
      </header>
      <main>
        <div data-lp-block="Hero">
          <a href="/join" data-lp-cta="">
            <span>Join</span>
          </a>
        </div>
        <div data-lp-block="Section">
          <div data-lp-block="Heading" />
        </div>
        <div data-lp-block="OptInBlock">
          <form data-lp-cta="">
            <input name="email" />
          </form>
        </div>
      </main>
    </div>
  );
}

let gtag: ReturnType<typeof vi.fn>;

beforeEach(() => {
  globalThis.ResizeObserver = ResizeObserverStub as never;
  vi.stubGlobal("IntersectionObserver", FakeObserver);
  gtag = vi.fn();
  window.gtag = gtag as never;
});

afterEach(() => {
  cleanup();
  delete window.gtag;
  vi.unstubAllGlobals();
});

describe("DepthTracker", () => {
  it("watches only the top-level blocks of the page body", () => {
    const { container } = render(
      <>
        {page()}
        <DepthTracker slug="home" />
      </>,
    );
    expect(observed).toHaveLength(3);
    expect(observed.map((el) => el.getAttribute("data-lp-block"))).toEqual(["Hero", "Section", "OptInBlock"]);
    expect(container).toBeTruthy();
  });

  it("sends one event per block, once, with its place and the block count", () => {
    render(
      <>
        {page()}
        <DepthTracker slug="home" />
      </>,
    );
    const [hero, section] = observed;
    show(hero);
    show(hero);
    expect(gtag).toHaveBeenCalledTimes(1);
    expect(gtag).toHaveBeenCalledWith("event", "landing_block_seen", { page_slug: "home", block_type: "Hero", block_position: 1, block_count: 3 });
    show(section);
    expect(gtag).toHaveBeenLastCalledWith("event", "landing_block_seen", { page_slug: "home", block_type: "Section", block_position: 2, block_count: 3 });
    expect(observed).not.toContain(hero);
  });

  it("ignores a block that is not yet half shown, and counts a tall one that fills half the viewport", () => {
    render(
      <>
        {page()}
        <DepthTracker slug="home" />
      </>,
    );
    const hero = observed[0];
    callback([{ target: hero, isIntersecting: true, intersectionRatio: 0.1, intersectionRect: { height: 50 } as DOMRectReadOnly, rootBounds: { height: 800 } as DOMRectReadOnly }]);
    callback([{ target: hero, isIntersecting: false, intersectionRatio: 0, intersectionRect: { height: 0 } as DOMRectReadOnly, rootBounds: { height: 800 } as DOMRectReadOnly }]);
    expect(gtag).not.toHaveBeenCalled();
    callback([{ target: hero, isIntersecting: true, intersectionRatio: 0.1, intersectionRect: { height: 450 } as DOMRectReadOnly, rootBounds: { height: 800 } as DOMRectReadOnly }]);
    expect(gtag).toHaveBeenCalledTimes(1);
  });

  it("sends nothing and does not throw when gtag is absent (consent not given, or no GA id)", () => {
    delete window.gtag;
    const { getByText } = render(
      <>
        {page()}
        <DepthTracker slug="home" />
      </>,
    );
    expect(() => show(observed[0])).not.toThrow();
    expect(() => fireEvent.click(getByText("Join"))).not.toThrow();
  });

  it("sends a click for a marked button with the block it sits in, even when a child of the link is clicked", () => {
    const { getByText } = render(
      <>
        {page()}
        <DepthTracker slug="home" />
      </>,
    );
    fireEvent.click(getByText("Join"));
    expect(gtag).toHaveBeenCalledWith("event", "landing_cta_clicked", { page_slug: "home", block_type: "Hero", block_position: 1, cta_kind: "button" });
  });

  it("does not send for a click on something unmarked", () => {
    const { container } = render(
      <>
        {page()}
        <DepthTracker slug="home" />
      </>,
    );
    fireEvent.click(container.querySelector("input") as Element);
    fireEvent.click(document.body);
    expect(gtag).not.toHaveBeenCalled();
  });

  it("sends a click for the sign-up form on submit, with the kind form and no field values", () => {
    const { container } = render(
      <>
        {page()}
        <DepthTracker slug="join" />
      </>,
    );
    fireEvent.submit(container.querySelector("form") as Element);
    expect(gtag).toHaveBeenCalledTimes(1);
    expect(gtag).toHaveBeenCalledWith("event", "landing_cta_clicked", { page_slug: "join", block_type: "OptInBlock", block_position: 3, cta_kind: "form" });
  });

  it("names a control outside any block (the exit popup) as a popup", () => {
    const { container } = render(
      <>
        <div>
          <form data-lp-cta="" />
        </div>
        <DepthTracker slug="home" />
      </>,
    );
    fireEvent.submit(container.querySelector("form") as Element);
    expect(gtag).toHaveBeenCalledWith("event", "landing_cta_clicked", { page_slug: "home", block_type: "popup", block_position: 0, cta_kind: "form" });
  });

  it("stops watching and listening when the page goes away", () => {
    const { unmount, getByText } = render(
      <>
        {page()}
        <DepthTracker slug="home" />
      </>,
    );
    unmount();
    expect(disconnected).toBe(true);
    fireEvent.click(document.body);
    expect(gtag).not.toHaveBeenCalled();
    expect(getByText).toBeTruthy();
  });

  it("copes with a browser that has no IntersectionObserver", () => {
    vi.stubGlobal("IntersectionObserver", undefined);
    expect(() =>
      render(
        <>
          {page()}
          <DepthTracker slug="home" />
        </>,
      ),
    ).not.toThrow();
  });
});

describe("LandingRender and the tracker", () => {
  const data = {
    content: [
      { type: "Heading", props: { id: "h1", text: "Welcome", level: "h1", align: "center" } },
      { type: "Button", props: { id: "b1", label: "Join us", href: "https://example.com/join", look: "solid", color: "plum", shape: "pill", align: "center", full: false } },
    ],
    root: { props: {} },
  };

  it("marks each block and button on the public page and watches it when given a slug", async () => {
    const { default: LandingRender } = await import("@/components/landing/LandingRender");
    const { container } = render(<LandingRender data={data} trackSlug="home" />);
    expect(Array.from(container.querySelectorAll("[data-lp-block]")).map((el) => el.getAttribute("data-lp-block"))).toEqual(["Heading", "Button"]);
    expect(container.querySelector("a[data-lp-cta]")).not.toBeNull();
    expect(observed.map((el) => el.getAttribute("data-lp-block"))).toEqual(["Heading", "Button"]);
  });

  it("sends nothing without a slug (the admin preview and the member area)", async () => {
    const { default: LandingRender } = await import("@/components/landing/LandingRender");
    observed = [];
    const { container } = render(<LandingRender data={data} />);
    expect(observed).toEqual([]);
    fireEvent.click(container.querySelector("a") as Element);
    expect(gtag).not.toHaveBeenCalled();
  });
});
