// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render } from "@testing-library/react";
import { Section } from "@/components/landing/blocks";
import { MUX_BACKGROUND_RENDITION, MUX_STREAM_URL } from "@/lib/config";

const Content = () => <p>Words</p>;
const base = { background: "none", overlay: "dark", width: "narrow", align: "left", card: false, fadeIn: false, content: Content } as const;
const PLAYBACK_ID = "AbCd1234EfGh5678";
const clip = { backgroundImageAssetId: "media_AAAAAAAAAAA1", backgroundVideoPlaybackId: PLAYBACK_ID } as const;

type Observed = { callback: IntersectionObserverCallback; element: Element | null; options?: IntersectionObserverInit; disconnected: boolean };
let observers: Observed[] = [];
let play: ReturnType<typeof vi.fn>;
let pause: ReturnType<typeof vi.fn>;

function stubBrowser({ reducedMotion = false, saveData = false }: { reducedMotion?: boolean; saveData?: boolean } = {}) {
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: reducedMotion && query.includes("prefers-reduced-motion"), addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  Object.defineProperty(navigator, "connection", { value: { saveData }, configurable: true });
  class FakeObserver {
    entry: Observed;
    constructor(callback: IntersectionObserverCallback, options?: IntersectionObserverInit) {
      this.entry = { callback, element: null, options, disconnected: false };
      observers.push(this.entry);
    }
    observe(el: Element) {
      this.entry.element = el;
    }
    disconnect() {
      this.entry.disconnected = true;
    }
    unobserve() {}
    takeRecords() {
      return [];
    }
  }
  vi.stubGlobal("IntersectionObserver", FakeObserver);
}

const intersect = (isIntersecting: boolean) => act(() => observers[observers.length - 1].callback([{ isIntersecting } as IntersectionObserverEntry], {} as IntersectionObserver));
const video = (c: HTMLElement) => c.querySelector("video");

beforeEach(() => {
  observers = [];
  play = vi.fn(() => Promise.resolve());
  pause = vi.fn();
  vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(play as never);
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(pause as never);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  Reflect.deleteProperty(navigator, "connection");
});

describe("a Section's background video", () => {
  it("is not in the markup the server renders: the picture paints first and the clip waits for the browser", async () => {
    const { renderToString } = await import("react-dom/server");
    const html = renderToString(<Section {...base} {...clip} />);
    expect(html).not.toContain("<video");
    expect(html).toContain("background-image");
  });

  it("is muted, looping, inline and silent: no controls, hidden from screen readers, covering the band", () => {
    stubBrowser();
    const { container } = render(<Section {...base} {...clip} />);
    const el = video(container)!;
    expect(el).not.toBeNull();
    expect(el.muted).toBe(true);
    expect(el.loop).toBe(true);
    expect(el.hasAttribute("playsinline")).toBe(true);
    expect(el.hasAttribute("controls")).toBe(false);
    expect(el.hasAttribute("autoplay")).toBe(false);
    expect(el.getAttribute("preload")).toBe("none");
    expect(el.getAttribute("aria-hidden")).toBe("true");
    expect(el.className).toContain("object-cover");
    expect(el.getAttribute("poster")).toBe("/api/media/media_AAAAAAAAAAA1/event_hero");
  });

  it("requests nothing until the band is near the screen, then plays the clip's MP4 file built from the playback id alone", () => {
    stubBrowser();
    const { container } = render(<Section {...base} {...clip} />);
    expect(video(container)!.hasAttribute("src")).toBe(false);
    expect(observers[0].options?.rootMargin).toBe("200px");
    intersect(true);
    expect(video(container)!.getAttribute("src")).toBe(`${MUX_STREAM_URL}/${PLAYBACK_ID}/${MUX_BACKGROUND_RENDITION}`);
    expect(play).toHaveBeenCalled();
  });

  it("pauses when it scrolls out of view and plays again when it returns, keeping its file", () => {
    stubBrowser();
    const { container } = render(<Section {...base} {...clip} />);
    intersect(true);
    play.mockClear();
    intersect(false);
    expect(pause).toHaveBeenCalled();
    expect(video(container)!.getAttribute("src")).toContain(PLAYBACK_ID);
    intersect(true);
    expect(play).toHaveBeenCalledTimes(1);
  });

  it("fades in only once it is really playing, so the picture shows until then", () => {
    stubBrowser();
    const { container } = render(<Section {...base} {...clip} />);
    intersect(true);
    expect(video(container)!.style.opacity).toBe("0");
    act(() => {
      video(container)!.dispatchEvent(new Event("playing"));
    });
    expect(video(container)!.style.opacity).toBe("1");
  });

  it("leaves the picture alone when the file can't load (the MP4 is not made yet, or the id is wrong)", () => {
    stubBrowser();
    const { container } = render(<Section {...base} {...clip} />);
    intersect(true);
    act(() => {
      video(container)!.dispatchEvent(new Event("error"));
    });
    expect(video(container)).toBeNull();
    expect(container.querySelector("section")!.style.backgroundImage).toContain("media_AAAAAAAAAAA1");
  });

  it("shows the picture only for a visitor who prefers reduced motion", () => {
    stubBrowser({ reducedMotion: true });
    const { container } = render(<Section {...base} {...clip} />);
    expect(video(container)).toBeNull();
    expect(observers).toHaveLength(0);
    expect(container.querySelector("section")!.style.backgroundImage).toContain("media_AAAAAAAAAAA1");
  });

  it("shows the picture only when the browser asks to save data", () => {
    stubBrowser({ saveData: true });
    const { container } = render(<Section {...base} {...clip} />);
    expect(video(container)).toBeNull();
  });

  it("shows the picture only in the editor's canvas", () => {
    stubBrowser();
    const { container } = render(<Section {...base} {...clip} editing />);
    expect(video(container)).toBeNull();
    expect(container.querySelector("section")!.style.backgroundImage).toContain("media_AAAAAAAAAAA1");
  });

  it("draws nothing for a value that is not a Mux playback id, so a pasted address can't point the video anywhere", () => {
    stubBrowser();
    for (const bad of ["https://evil.example/x.mp4", "abc/../def", "short", "", "id with spaces 12345"]) {
      const { container } = render(<Section {...base} {...clip} backgroundVideoPlaybackId={bad} />);
      expect(video(container)).toBeNull();
    }
  });

  it("keeps the shade over the clip and the text readable on it, with no picture at all", () => {
    stubBrowser();
    const { container } = render(<Section {...base} backgroundVideoPlaybackId={PLAYBACK_ID} />);
    const band = container.querySelector("section")!;
    expect(band.className).toContain("text-white");
    expect(band.querySelector("div[aria-hidden='true']")!.className).toContain("bg-black/55");
    const order = Array.from(band.children).map((c) => c.tagName);
    expect(order.slice(0, 2)).toEqual(["VIDEO", "DIV"]);
  });

  it("changes nothing for a Section without a clip", () => {
    stubBrowser();
    const { container } = render(<Section {...base} backgroundImageAssetId="media_AAAAAAAAAAA1" />);
    expect(video(container)).toBeNull();
    expect(observers).toHaveLength(0);
  });
});
