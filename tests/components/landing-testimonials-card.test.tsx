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

import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { Testimonial, Testimonials } from "@/components/landing/blocks";
import { editorConfig } from "@/components/landing/editor-config";
import { itemsSlot } from "./landing-items-slot";
import { mockLayout } from "./landing-testimonials-layout";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const QUOTES = [
  { quote: "Short one", name: "Ada Example", detail: "Member since 2024" },
  { quote: "A very long quote ".repeat(30) + "**the key part**", name: "Grace Example", detail: "Finished a draft" },
  { quote: "Another one", name: "Edith Example", detail: "" },
];
const STRIP = { strip: { scrollWidth: 1500, clientWidth: 500 } };

const renderRow = (list: Record<string, unknown>[] = QUOTES) => render(<Testimonials layout="row" items={itemsSlot(Testimonial, list)} />);
const openStory = () => fireEvent.click(screen.getByRole("button", { name: /Read the full story/ }));

describe("Testimonials row: clamp and story dialog", () => {
  it("shows Read the full story only on a quote that overflows its clamped box", () => {
    mockLayout(STRIP);
    renderRow();
    const buttons = screen.getAllByRole("button", { name: /Read the full story/ });
    expect(buttons).toHaveLength(1);
    expect(within(screen.getAllByRole("figure")[1]).getByRole("button", { name: /Read the full story/ })).toBe(buttons[0]);
    expect(buttons[0]).toHaveAccessibleName("Read the full story from Grace Example");
  });

  it("shows no story button when every quote fits", () => {
    mockLayout(STRIP);
    vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(100);
    renderRow();
    expect(screen.queryByRole("button", { name: /Read the full story/ })).toBeNull();
  });

  it("names the button without a name when the card has none", () => {
    mockLayout(STRIP);
    renderRow([{ quote: "A very long quote ".repeat(30), name: "", detail: "" }]);
    expect(screen.getByRole("button", { name: "Read the full story" })).toBeInTheDocument();
  });

  it("opens the whole card in a modal dialog, and Close puts focus back on the button", () => {
    mockLayout(STRIP);
    renderRow();
    const opener = screen.getByRole("button", { name: /Read the full story/ });
    opener.focus();
    fireEvent.click(opener);
    const dialog = screen.getByRole("dialog", { name: "Testimonial from Grace Example" });
    expect(dialog.tagName).toBe("DIALOG");
    expect(within(dialog).getByText("the key part").tagName).toBe("STRONG");
    expect(within(dialog).getByText("Grace Example")).toBeInTheDocument();
    expect(within(dialog).getByText("Finished a draft")).toBeInTheDocument();
    // Focus is inside it, and the page behind does not scroll.
    expect(dialog).toContainElement(document.activeElement as HTMLElement);
    expect(document.body.style.overflow).toBe("hidden");
    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.body.style.overflow).toBe("");
    expect(opener).toHaveFocus();
  });

  it("closes on Escape (the dialog's cancel event) and gives focus back", () => {
    mockLayout(STRIP);
    renderRow();
    openStory();
    const cancel = new Event("cancel", { cancelable: true });
    act(() => {
      screen.getByRole("dialog").dispatchEvent(cancel);
    });
    expect(cancel.defaultPrevented).toBe(true);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("button", { name: /Read the full story/ })).toHaveFocus();
  });

  it("closes on a click on the backdrop, not on a click inside", () => {
    mockLayout(STRIP);
    renderRow();
    openStory();
    const dialog = screen.getByRole("dialog");
    fireEvent.mouseDown(within(dialog).getByText("Grace Example"));
    fireEvent.click(within(dialog).getByText("Grace Example"));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    fireEvent.mouseDown(dialog);
    fireEvent.click(dialog);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("does not close when a press starts inside the text and ends on the backdrop (a text selection)", () => {
    mockLayout(STRIP);
    renderRow();
    openStory();
    const dialog = screen.getByRole("dialog");
    fireEvent.mouseDown(within(dialog).getByText("Grace Example"));
    fireEvent.click(dialog);
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("opens with the open attribute where the browser has no showModal", () => {
    mockLayout(STRIP);
    renderRow();
    openStory();
    expect(screen.getByRole("dialog")).toHaveAttribute("open");
  });

  it("uses showModal when the browser has it", () => {
    mockLayout(STRIP);
    const showModal = vi.fn(function (this: HTMLDialogElement) {
      this.setAttribute("open", "");
    });
    HTMLDialogElement.prototype.showModal = showModal;
    try {
      renderRow();
      openStory();
      expect(showModal).toHaveBeenCalledTimes(1);
    } finally {
      // @ts-expect-error restore jsdom's lack of showModal
      delete HTMLDialogElement.prototype.showModal;
    }
  });

  it("shows the portrait in the dialog too, with its description", () => {
    mockLayout(STRIP);
    renderRow([{ ...QUOTES[1], imageAssetId: "media_AAAAAAAAAAA1", alt: "Grace smiling" }]);
    openStory();
    expect(within(screen.getByRole("dialog")).getByAltText("Grace smiling")).toBeInTheDocument();
  });
});

describe("Testimonials row: more to see", () => {
  it("has large Previous and Next buttons over the strip's edges", () => {
    mockLayout(STRIP);
    renderRow();
    for (const name of ["Previous testimonials", "Next testimonials"]) {
      const button = screen.getByRole("button", { name });
      expect(button.className).toContain("h-11");
      expect(button.className).toContain("w-11");
      expect(button.className).toContain("top-1/2");
      expect(button.className).toContain("bg-ink");
    }
  });

  it("fades only the edge that has more behind it", () => {
    const scrollLeft = mockLayout(STRIP);
    renderRow();
    const strip = screen.getByRole("region");
    // At the start: solid on the left, a fade on the right.
    expect(strip.style.maskImage).not.toContain("transparent 0");
    expect(strip.style.maskImage).toContain("transparent 100%");
    // In the middle: both.
    scrollLeft.value = 400;
    fireEvent.scroll(strip);
    expect(strip.style.maskImage).toContain("transparent 0");
    expect(strip.style.maskImage).toContain("transparent 100%");
    // At the end: a fade on the left only.
    scrollLeft.value = 1000;
    fireEvent.scroll(strip);
    expect(strip.style.maskImage).toContain("transparent 0");
    expect(strip.style.maskImage).not.toContain("transparent 100%");
  });

  it("says which cards are in view, and the caption and dots follow the scroll", () => {
    const scrollLeft = mockLayout(STRIP);
    renderRow();
    const strip = screen.getByRole("region");
    expect(screen.getByTestId("testimonials-position")).toHaveTextContent("1–2 of 3");
    const dots = screen.getAllByRole("button", { name: /Go to testimonial/ });
    expect(dots).toHaveLength(3);
    expect(dots[0]).toHaveAttribute("aria-current", "true");
    scrollLeft.value = 600;
    fireEvent.scroll(strip);
    expect(screen.getByTestId("testimonials-position")).toHaveTextContent("3 of 3");
    expect(dots[2]).toHaveAttribute("aria-current", "true");
    expect(dots[0]).not.toHaveAttribute("aria-current");
  });

  it("scrolls to a card when its dot is pressed, with no animation under reduced motion", () => {
    mockLayout(STRIP);
    renderRow();
    const strip = screen.getByRole("region");
    const scrollTo = vi.fn();
    strip.scrollTo = scrollTo as never;
    fireEvent.click(screen.getByRole("button", { name: "Go to testimonial 3" }));
    expect(scrollTo).toHaveBeenLastCalledWith({ left: 600, behavior: "smooth" });
    window.matchMedia = vi.fn().mockReturnValue({ matches: true }) as never;
    fireEvent.click(screen.getByRole("button", { name: "Go to testimonial 2" }));
    expect(scrollTo).toHaveBeenLastCalledWith({ left: 300, behavior: "auto" });
    // @ts-expect-error restore jsdom's lack of matchMedia
    delete window.matchMedia;
  });

  it("does not throw where an element cannot scrollTo", () => {
    mockLayout(STRIP);
    renderRow();
    expect(() => fireEvent.click(screen.getByRole("button", { name: "Go to testimonial 2" }))).not.toThrow();
  });

  it("draws no caption or dots when everything fits", () => {
    mockLayout({ strip: { scrollWidth: 500, clientWidth: 500 } });
    renderRow();
    expect(screen.queryByTestId("testimonials-position")).toBeNull();
    expect(screen.queryByRole("button", { name: /Go to testimonial/ })).toBeNull();
  });
});

describe("Testimonial quote markup", () => {
  const quoteOf = (quote: string, layout?: "row") => {
    const { container } = render(<Testimonials layout={layout} items={itemsSlot(Testimonial, [{ quote, name: "Ada Example", detail: "" }])} />);
    return container.querySelector("blockquote")!;
  };

  it("draws **bold** and *italic* as strong and em, in the grid and in the row", () => {
    for (const layout of [undefined, "row"] as const) {
      const q = quoteOf("It was **life changing** and *so* kind", layout);
      expect(q.innerHTML).toBe("“It was <strong>life changing</strong> and <em>so</em> kind”");
      cleanup();
    }
  });

  it("leaves a quote with no markup exactly as it was", () => {
    expect(quoteOf("Plain words, 5 stars.").innerHTML).toBe("“Plain words, 5 stars.”");
  });

  it("shows unmatched asterisks literally", () => {
    expect(quoteOf("5* hotels and **open").textContent).toBe("“5* hotels and **open”");
    cleanup();
    expect(quoteOf("a lone * star").textContent).toBe("“a lone * star”");
  });

  it("handles nested emphasis and an escaped asterisk", () => {
    expect(quoteOf("**bold and *both* here**").innerHTML).toBe("“<strong>bold and <em>both</em> here</strong>”");
    cleanup();
    expect(quoteOf("\\*not italic\\*").textContent).toBe("“*not italic*”");
  });

  it("never turns text into markup", () => {
    const q = quoteOf("**<script>alert(1)</script>** and <b>x</b> <img src=x onerror=alert(1)>");
    expect(q.querySelector("script")).toBeNull();
    expect(q.querySelector("img")).toBeNull();
    expect(q.querySelector("b")).toBeNull();
    expect(q.querySelector("strong")!.textContent).toBe("<script>alert(1)</script>");
    expect(q.textContent).toContain("<b>x</b>");
  });

  it("says in the editor that the quote takes bold and italics", () => {
    const field = (editorConfig.components.Testimonial.fields as Record<string, { label: string }>).quote;
    expect(field.label).toContain("**word** for bold");
    expect(field.label).toContain("*word* for italics");
  });
});
