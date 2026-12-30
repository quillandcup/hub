// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from "vitest";

vi.hoisted(() => {
  const g = globalThis as Record<string, unknown>;
  g.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { Testimonial, Testimonials } from "@/components/landing/blocks";
import { BLOCK_DEFAULTS } from "@/components/landing/config";
import { editorConfig } from "@/components/landing/editor-config";
import { checkLandingPage } from "@/lib/landing/a11y";
import { migrateLandingData } from "@/lib/landing/migrations";
import { itemsSlot } from "./landing-items-slot";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const QUOTES = [
  { quote: "Short one", name: "Ada Example", detail: "Member since 2024" },
  { quote: "A very long quote ".repeat(30), name: "Grace Example", detail: "" },
  { quote: "Another one", name: "Edith Example", detail: "" },
];

/** jsdom has no layout: give the sideways strip the sizes a browser would measure. */
function mockLayout({ strip }: { strip?: { scrollWidth: number; clientWidth: number } }) {
  const scrollLeft = { value: 0 };
  const isStrip = (el: HTMLElement) => el.getAttribute("role") === "region";
  vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockImplementation(function (this: HTMLElement) {
    return isStrip(this) && strip ? strip.scrollWidth : 0;
  });
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(function (this: HTMLElement) {
    return isStrip(this) && strip ? strip.clientWidth : 0;
  });
  vi.spyOn(HTMLElement.prototype, "scrollLeft", "get").mockImplementation(() => scrollLeft.value);
  return scrollLeft;
}

const renderRow = (props: Record<string, unknown> = { layout: "row" }) => render(<Testimonials items={itemsSlot(Testimonial, QUOTES)} {...props} />);

describe("Testimonials layout", () => {
  it("is the grid by default, so a page saved before the choice draws as it did", () => {
    const { container } = renderRow({});
    expect(container.querySelector('[role="region"]')).toBeNull();
    expect(container.querySelector(".testimonials-row")).toBeNull();
    expect(container.firstElementChild!.className).toContain("grid");
    expect(container.firstElementChild!.className).toContain("@cards:grid-cols-2");
    expect(screen.queryByRole("button")).toBeNull();
    expect(BLOCK_DEFAULTS.Testimonials.layout).toBe("grid");
  });

  it("draws the grid for layout grid, with the whole quote and no Read more", () => {
    mockLayout({});
    const { container } = renderRow({ layout: "grid" });
    expect(container.firstElementChild!.className).toContain("grid");
    expect(screen.getAllByRole("figure")).toHaveLength(3);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("draws a sideways strip for layout row: a labelled, focusable region of cards that snap", () => {
    const { container } = renderRow();
    const strip = screen.getByRole("region", { name: /Testimonials/ });
    expect(strip).toHaveAttribute("tabindex", "0");
    expect(strip.className).toContain("overflow-x-auto");
    expect(strip.className).toContain("snap-x");
    expect(container.querySelector(".testimonials-row")!.className).toContain("[&>*]:snap-start");
    // Cards are as tall as the tallest in the row.
    expect(container.querySelector(".testimonials-row")!.className).toContain("items-stretch");
    // Every quote is shown whole: nothing is cut and there is no Read more.
    expect(container.querySelector(".line-clamp-6")).toBeNull();
    expect(screen.queryByRole("button", { name: /Read more/ })).toBeNull();
    // One card with a peek of the next, then two, then three, by the room the row has (named container sizes).
    expect(container.querySelector(".testimonials-row")!.className).toMatch(/@cards:\[&>\*\]:w-.*\/2/);
    expect(container.querySelector(".testimonials-row")!.className).toMatch(/@columns:\[&>\*\]:w-.*\/3/);
    expect(screen.getAllByRole("figure")).toHaveLength(3);
  });

  it("draws the grid in the editor even for a row, so the cards can be dragged into place", () => {
    const { container } = renderRow({ layout: "row", editing: true });
    expect(container.querySelector('[role="region"]')).toBeNull();
    expect(container.firstElementChild!.className).toContain("grid");
  });

  it("offers the choice in the editor with plain labels", () => {
    const field = (editorConfig.components.Testimonials.fields as Record<string, { type: string; label: string; options: { label: string; value: string }[] }>).layout;
    expect(field.type).toBe("select");
    expect(field.options.map((o) => o.value)).toEqual(["grid", "row"]);
    expect(field.options[0].label).toBe("Grid");
    expect(field.options[1].label).toMatch(/^Scrolling row/);
  });

  it("needs no data migration: a block with no layout is left as it is", () => {
    const data = { content: [{ type: "Testimonials", props: { id: "t1", items: [] } }], root: { props: {} } };
    const out = migrateLandingData(data) as typeof data;
    expect(out.content[0].props).not.toHaveProperty("layout");
  });

  it("does not change the publish check: the same photo rules apply in a row", () => {
    const page = { content: [{ type: "Testimonials", props: { id: "t", layout: "row", items: [{ type: "Testimonial", props: { id: "i", imageAssetId: "media_AAAAAAAAAAA1", quote: "Loved it", name: "Ada Example", alt: "", detail: "" } }] } }], root: { props: {} } };
    const messages = checkLandingPage(page).filter((i) => i.block === "Testimonials" && i.severity === "error").map((i) => `${i.block}: ${i.message}`);
    expect(messages).toEqual(["Testimonials: The photo of Ada Example needs a description for people who can't see it, or mark it as decoration."]);
  });
});

describe("Testimonials row controls", () => {
  it("shows no buttons when every card fits", () => {
    mockLayout({ strip: { scrollWidth: 500, clientWidth: 500 } });
    renderRow();
    expect(screen.queryByRole("button", { name: /testimonials$/ })).toBeNull();
  });

  it("has Previous and Next buttons that disable at the ends and scroll a card at a time", () => {
    const scrollLeft = mockLayout({ strip: { scrollWidth: 1500, clientWidth: 500 } });
    renderRow();
    const strip = screen.getByRole("region");
    const scrollBy = vi.fn();
    strip.scrollBy = scrollBy as never;
    const prev = screen.getByRole("button", { name: "Previous testimonials" });
    const next = screen.getByRole("button", { name: "Next testimonials" });
    // At the start: nothing before.
    expect(prev).toBeDisabled();
    expect(next).toBeEnabled();
    fireEvent.click(next);
    expect(scrollBy).toHaveBeenLastCalledWith({ left: 450, behavior: "smooth" });
    // In the middle: both work.
    scrollLeft.value = 400;
    fireEvent.scroll(strip);
    expect(prev).toBeEnabled();
    expect(next).toBeEnabled();
    fireEvent.click(prev);
    expect(scrollBy).toHaveBeenLastCalledWith({ left: -450, behavior: "smooth" });
    // At the end: nothing after.
    scrollLeft.value = 1000;
    fireEvent.scroll(strip);
    expect(next).toBeDisabled();
    expect(prev).toBeEnabled();
  });

  it("does not animate the scroll for someone who asked for less motion", () => {
    mockLayout({ strip: { scrollWidth: 1500, clientWidth: 500 } });
    window.matchMedia = vi.fn().mockReturnValue({ matches: true }) as never;
    renderRow();
    const strip = screen.getByRole("region");
    strip.scrollBy = vi.fn() as never;
    fireEvent.click(screen.getByRole("button", { name: "Next testimonials" }));
    expect(strip.scrollBy).toHaveBeenCalledWith({ left: 450, behavior: "auto" });
    // @ts-expect-error restore jsdom's lack of matchMedia
    delete window.matchMedia;
  });

  it("scrolls with the arrow keys when the strip has focus, and leaves other keys alone", () => {
    mockLayout({ strip: { scrollWidth: 1500, clientWidth: 500 } });
    renderRow();
    const strip = screen.getByRole("region");
    strip.scrollBy = vi.fn() as never;
    expect(fireEvent.keyDown(strip, { key: "ArrowRight" })).toBe(false);
    expect(strip.scrollBy).toHaveBeenLastCalledWith({ left: 450, behavior: "smooth" });
    fireEvent.keyDown(strip, { key: "ArrowLeft" });
    expect(strip.scrollBy).toHaveBeenLastCalledWith({ left: -450, behavior: "smooth" });
    expect(fireEvent.keyDown(strip, { key: "a" })).toBe(true);
    expect(strip.scrollBy).toHaveBeenCalledTimes(2);
  });

  it("does nothing, and does not throw, where the browser cannot scroll an element", () => {
    mockLayout({ strip: { scrollWidth: 1500, clientWidth: 500 } });
    renderRow();
    const strip = screen.getByRole("region");
    // jsdom has no scrollBy
    expect(() => fireEvent.click(screen.getByRole("button", { name: "Next testimonials" }))).not.toThrow();
    expect(() => fireEvent.keyDown(strip, { key: "ArrowRight" })).not.toThrow();
  });
});
