// @vitest-environment jsdom
/** The Demo gallery viewer as a workspace: the nav that hides and resizes (and is remembered), and the preview that scales the device to fit. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import "@testing-library/jest-dom/vitest";
import type { GalleryEntry } from "@/lib/gallery/registry";
import type { GalleryViewState } from "@/lib/gallery/view-state";
import { PHONE_MODELS } from "@/app/(admin)/admin/pages/[slug]/devices";
import { NAV_DEFAULT, NAV_MAX, NAV_MIN, NAV_OPEN_KEY, NAV_STEP, NAV_WIDTH_KEY, fitScale } from "@/lib/gallery/layout";

vi.mock("next-themes", () => ({ useTheme: () => ({ resolvedTheme: "light" }) }));

import GalleryViewer from "@/app/(admin)/admin/gallery/GalleryViewer";

const ENTRIES: GalleryEntry[] = [
  {
    id: "wrapped",
    section: "Wrapped",
    title: "Your year in review",
    keywords: [],
    personas: [{ id: "big", label: "Big year", description: "About Big year", now: "2026-12-28T15:00:00.000Z", steps: [] }],
  },
];

const frame = () => screen.getByTitle(/./) as HTMLIFrameElement;
const nav = () => screen.getByRole("navigation", { name: "Gallery" });
const separator = () => screen.getByRole("separator", { name: "Resize the list" });
const open = (device: GalleryViewState["device"] = "desktop") => render(<GalleryViewer entries={ENTRIES} initial={{ entry: "wrapped", persona: "big", step: "0", theme: null, device, options: {} }} />);

beforeEach(() => {
  window.history.replaceState(null, "", "/admin/gallery");
  window.localStorage.clear();
});

describe("the gallery workspace", () => {
  it("has one heading for the page and one for the entry", () => {
    open();
    expect(screen.getByRole("heading", { level: 1, name: "Demo gallery" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "Your year in review" })).toBeInTheDocument();
  });

  it("starts with the nav at its default width and open", () => {
    open();
    expect(nav().style.width).toBe(`${NAV_DEFAULT}px`);
    expect(screen.getByRole("button", { name: "Hide the list" })).toHaveAttribute("aria-expanded", "true");
  });

  it("hides and shows the nav, and remembers which", async () => {
    const { unmount } = open();
    await userEvent.click(screen.getByRole("button", { name: "Hide the list" }));
    expect(screen.queryByRole("navigation", { name: "Gallery" })).not.toBeInTheDocument();
    expect(window.localStorage.getItem(NAV_OPEN_KEY)).toBe("0");
    unmount();
    open();
    expect(screen.queryByRole("navigation", { name: "Gallery" })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Show the list" }));
    expect(nav()).toBeInTheDocument();
    expect(window.localStorage.getItem(NAV_OPEN_KEY)).toBe("1");
  });

  it("starts closed on a narrow screen when nothing was stored, and open when it was stored open", () => {
    const width = window.innerWidth;
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 600 });
    try {
      const { unmount } = open();
      expect(screen.queryByRole("navigation", { name: "Gallery" })).not.toBeInTheDocument();
      unmount();
      window.localStorage.setItem(NAV_OPEN_KEY, "1");
      open();
      expect(nav()).toBeInTheDocument();
    } finally {
      Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
    }
  });

  it("restores the stored width, pulled into range", () => {
    window.localStorage.setItem(NAV_WIDTH_KEY, "9999");
    open();
    expect(nav().style.width).toBe(`${NAV_MAX}px`);
  });

  it("keeps working when the browser refuses storage", async () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("denied");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("denied");
    });
    try {
      open();
      expect(nav().style.width).toBe(`${NAV_DEFAULT}px`);
      fireEvent.keyDown(separator(), { key: "ArrowRight" });
      expect(nav().style.width).toBe(`${NAV_DEFAULT + NAV_STEP}px`);
    } finally {
      vi.restoreAllMocks();
    }
  });

  it("resizes by the arrow keys, Home and End, within the range, and stores the width", () => {
    open();
    fireEvent.keyDown(separator(), { key: "ArrowRight" });
    expect(nav().style.width).toBe(`${NAV_DEFAULT + NAV_STEP}px`);
    expect(separator()).toHaveAttribute("aria-valuenow", String(NAV_DEFAULT + NAV_STEP));
    expect(window.localStorage.getItem(NAV_WIDTH_KEY)).toBe(String(NAV_DEFAULT + NAV_STEP));
    fireEvent.keyDown(separator(), { key: "ArrowLeft" });
    expect(nav().style.width).toBe(`${NAV_DEFAULT}px`);
    fireEvent.keyDown(separator(), { key: "Home" });
    expect(nav().style.width).toBe(`${NAV_MIN}px`);
    fireEvent.keyDown(separator(), { key: "End" });
    expect(nav().style.width).toBe(`${NAV_MAX}px`);
    fireEvent.keyDown(separator(), { key: "a" });
    expect(nav().style.width).toBe(`${NAV_MAX}px`);
  });

  it("resizes by dragging the edge, and stores the width when the pointer lets go", () => {
    class TestPointerEvent extends MouseEvent {
      pointerId: number;
      constructor(type: string, init: PointerEventInit = {}) {
        super(type, init);
        this.pointerId = init.pointerId ?? 1;
      }
    }
    vi.stubGlobal("PointerEvent", TestPointerEvent);
    try {
      open();
      const edge = separator();
      fireEvent.pointerMove(edge, { clientX: 500 });
      expect(nav().style.width).toBe(`${NAV_DEFAULT}px`);
      fireEvent.pointerDown(edge, { clientX: 300, pointerId: 1 });
      fireEvent.pointerMove(edge, { clientX: 360, pointerId: 1 });
      expect(nav().style.width).toBe(`${NAV_DEFAULT + 60}px`);
      expect(window.localStorage.getItem(NAV_WIDTH_KEY)).toBeNull();
      fireEvent.pointerUp(edge, { clientX: 380, pointerId: 1 });
      expect(nav().style.width).toBe(`${NAV_DEFAULT + 80}px`);
      expect(window.localStorage.getItem(NAV_WIDTH_KEY)).toBe(String(NAV_DEFAULT + 80));
      fireEvent.pointerUp(edge, { clientX: 900, pointerId: 1 });
      expect(nav().style.width).toBe(`${NAV_DEFAULT + 80}px`);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("the preview scale", () => {
  const PANE = { width: 1000, height: 800 };
  const proto = HTMLElement.prototype as unknown as Record<string, unknown>;

  beforeEach(() => {
    PANE.height = 800;
    // jsdom has no layout: every element reports the pane's size, as the pane itself would.
    Object.defineProperty(proto, "clientWidth", { configurable: true, get: () => PANE.width });
    Object.defineProperty(proto, "clientHeight", { configurable: true, get: () => PANE.height });
  });
  afterEach(() => {
    Reflect.deleteProperty(proto, "clientWidth");
    Reflect.deleteProperty(proto, "clientHeight");
    vi.unstubAllGlobals();
  });

  it("scales a phone down to fit the pane, so the whole device is visible, and says by how much", () => {
    open("phone");
    const { width, height } = PHONE_MODELS[0];
    const scale = fitScale(PANE, { width, height });
    expect(scale).toBeLessThan(1);
    expect(frame().style.transform).toBe(`scale(${scale})`);
    expect(frame().style.width).toBe(`${width}px`);
    // The frame's box in the layout is the scaled size, so the pane has nothing to scroll.
    expect((frame().parentElement as HTMLElement).style.height).toBe(`${height * scale}px`);
    expect(screen.getByText(`${Math.round(scale * 100)}%`)).toBeInTheDocument();
  });

  it("shows the device at its real size on 100%, and fits again on Fit", async () => {
    open("phone");
    const zoom = screen.getByRole("group", { name: "Zoom" });
    await userEvent.click(within(zoom).getByRole("button", { name: "100%" }));
    expect(frame().style.transform).toBe("scale(1)");
    expect((frame().parentElement as HTMLElement).style.height).toBe(`${PHONE_MODELS[0].height}px`);
    await userEvent.click(within(zoom).getByRole("button", { name: "Fit" }));
    expect(frame().style.transform).not.toBe("scale(1)");
  });

  it("fills the pane on desktop with no zoom control, and scales a tablet down", async () => {
    open("desktop");
    expect(screen.queryByRole("group", { name: "Zoom" })).not.toBeInTheDocument();
    expect(frame().style.transform).toBe("");
    await userEvent.click(within(screen.getByRole("group", { name: "Device" })).getByRole("button", { name: "Tablet" }));
    expect(Number(frame().dataset.scale)).toBeLessThan(1);
  });

  it("follows the pane when it is resized", () => {
    const callbacks: Array<() => void> = [];
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(cb: () => void) {
          callbacks.push(cb);
        }
        observe() {}
        disconnect() {}
      },
    );
    open("phone");
    const before = Number(frame().dataset.scale);
    PANE.height = 400;
    act(() => callbacks.forEach((cb) => cb()));
    expect(Number(frame().dataset.scale)).toBeLessThan(before);
  });
});

describe("an entry that names its own controls", () => {
  it("calls the persona list and the steps what the entry says, and keeps the defaults for one that does not", () => {
    const message: GalleryEntry = {
      id: "notification-x",
      section: "Notifications",
      title: "A message",
      keywords: [],
      personaLabel: "Version",
      stepLabel: "Channel",
      personas: [{ id: "v1", label: "First", description: "About it", now: "2026-12-28T15:00:00.000Z", steps: ["Email", "Slack"] }],
    };
    render(<GalleryViewer entries={[message]} initial={{ entry: "notification-x", persona: "v1", step: "0", theme: null, device: "desktop", options: {} }} />);
    expect(screen.getByLabelText("Version")).toBeInTheDocument();
    expect(screen.getByLabelText("Channel")).toBeInTheDocument();
    expect(screen.queryByLabelText("Persona")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Start on")).not.toBeInTheDocument();
  });
});
