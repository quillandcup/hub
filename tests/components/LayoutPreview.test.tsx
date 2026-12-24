// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { render } from "@testing-library/react";
import LayoutPreview from "@/components/email-editor/LayoutPreview";
import { BUILT_IN_LAYOUTS, SAMPLE_PICTURE_PATH } from "@/components/email-editor/layouts";

const APP_URL = "https://hub.example.com";

describe("the layout preview", () => {
  it("is drawn from the layout's own document: its headline, its text and its button's words are in it", () => {
    for (const layout of BUILT_IN_LAYOUTS) {
      const doc = layout.build({ appUrl: APP_URL });
      const { container, unmount } = render(<LayoutPreview content={doc} />);
      const words = [...JSON.stringify(doc).matchAll(/"text":"([^"]*)"/g)].map((m) => m[1]);
      for (const word of words) expect(container.textContent, `${layout.id}: ${word}`).toContain(word);
      unmount();
    }
  });

  it("is hidden from screen readers (the card around it names the layout) and cannot be clicked into", () => {
    const { container } = render(<LayoutPreview content={BUILT_IN_LAYOUTS[0].build({ appUrl: APP_URL })} />);
    const paper = container.firstElementChild as HTMLElement;
    expect(paper).toHaveAttribute("aria-hidden", "true");
    expect(paper.querySelector("a, button, input")).toBeNull();
    expect(paper.firstElementChild).toHaveClass("pointer-events-none");
  });

  it("draws the sample picture from this site, not from the address stored in the layout, and a picture of the team's own as it is", () => {
    const doc = (src: string) => ({ type: "doc", content: [{ type: "container", content: [{ type: "image", attrs: { src, alt: "x" } }] }] });
    const sample = render(<LayoutPreview content={doc(`https://other.example.com${SAMPLE_PICTURE_PATH}`)} />);
    expect(sample.container.querySelector("img")).toHaveAttribute("src", SAMPLE_PICTURE_PATH);
    const own = render(<LayoutPreview content={doc("https://cdn.example.com/mine.png")} />);
    expect(own.container.querySelector("img")).toHaveAttribute("src", "https://cdn.example.com/mine.png");
  });

  it("draws the two columns side by side, a quote, a divider and lists, and survives blocks it does not know", () => {
    const col = (text: string) => ({ type: "columnsColumn", content: [{ type: "paragraph", content: [{ type: "text", text }] }] });
    const { container } = render(
      <LayoutPreview
        content={{
          type: "doc",
          content: [
            {
              type: "container",
              content: [
                { type: "twoColumns", content: [col("Left words"), col("Right words")] },
                { type: "blockquote", content: [{ type: "paragraph", content: [{ type: "text", text: "A quote" }] }] },
                { type: "horizontalRule" },
                { type: "bulletList", content: [{ type: "listItem", content: [{ type: "paragraph", content: [{ type: "text", text: "Tea" }] }] }] },
                { type: "somethingNew", content: [{ type: "paragraph", content: [{ type: "text", text: "Still shown" }] }] },
                { type: "div", attrs: { alignment: "center" }, content: [{ type: "button", attrs: { href: "https://example.com" }, content: [{ type: "text", text: "Go" }] }] },
              ],
            },
          ],
        }}
      />,
    );
    const text = container.textContent ?? "";
    for (const part of ["Left words", "Right words", "A quote", "Tea", "Still shown", "Go"]) expect(text).toContain(part);
    expect(container.querySelector("hr")).not.toBeNull();
    expect(container.querySelector(".flex.gap-5")?.children).toHaveLength(2);
    expect(container.querySelector(".justify-center")).not.toBeNull();
  });

  it("draws the offer's button larger and its small print small", () => {
    const offer = BUILT_IN_LAYOUTS.find((l) => l.id === "offer")!;
    const { container } = render(<LayoutPreview content={offer.build({ appUrl: APP_URL })} />);
    expect(container.querySelector("span.text-\\[20px\\]")?.textContent).toBe("Claim your offer");
    expect(container.querySelector("p.text-\\[13px\\]")?.textContent).toMatch(/small|dates/i);
  });
});
