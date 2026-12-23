// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { renderHook } from "@testing-library/react";
import { Editor, type JSONContent } from "@tiptap/core";
import { composeReactEmail } from "@react-email/editor/core";
import { useEditorImage } from "@react-email/editor/plugins";
import { broadcastExtensions, imagesMissingAlt } from "@/components/email-editor/extensions";
import { BUILT_IN_LAYOUTS, DEFAULT_LAYOUT_ID, SAMPLE_PICTURE_PATH, builtInLayout, samplePicturesLeft } from "@/components/email-editor/layouts";

const APP_URL = "https://hub.example.com";

let editor: Editor | null = null;
afterEach(() => {
  editor?.destroy();
  editor = null;
});

/** Opens a document in the editor with the real picture extension, as the compose page does. */
function open(content: JSONContent) {
  const { result } = renderHook(() => useEditorImage({ uploadImage: async () => ({ url: "https://example.com/x.png" }) }));
  editor = new Editor({ extensions: broadcastExtensions(result.current), content });
  return editor;
}

const nodeTypes = (node: JSONContent): string[] => [node.type ?? "", ...(node.content ?? []).flatMap(nodeTypes)];

describe("the built-in layouts", () => {
  it("are the six starting points, plain letter first, each with a name and a one-line description", () => {
    expect(BUILT_IN_LAYOUTS.map((l) => l.id)).toEqual(["plain-letter", "announcement", "story", "offer", "two-column-feature", "win-back"]);
    expect(new Set(BUILT_IN_LAYOUTS.map((l) => l.id)).size).toBe(BUILT_IN_LAYOUTS.length);
    expect(DEFAULT_LAYOUT_ID).toBe("plain-letter");
    expect(builtInLayout("offer")?.name).toBe("Offer");
    expect(builtInLayout("nope")).toBeUndefined();
    for (const layout of BUILT_IN_LAYOUTS) {
      expect(layout.name.trim(), layout.id).not.toBe("");
      expect(layout.description.length, layout.id).toBeGreaterThan(20);
      expect(layout.description.length, layout.id).toBeLessThan(120);
    }
  });

  it("are single column except the one that says it is not checked yet", () => {
    expect(BUILT_IN_LAYOUTS.filter((l) => l.columns > 1).map((l) => l.id)).toEqual(["two-column-feature"]);
    expect(builtInLayout("two-column-feature")!.description).toMatch(/not been checked in mail apps/i);
    for (const layout of BUILT_IN_LAYOUTS) {
      const hasColumns = nodeTypes(layout.build({ appUrl: APP_URL })).some((type) => /Columns$/.test(type));
      expect(hasColumns, layout.id).toBe(layout.columns > 1);
    }
  });

  describe.each(BUILT_IN_LAYOUTS.map((l) => [l.id, l] as const))("%s", (_id, layout) => {
    const doc = () => layout.build({ appUrl: APP_URL });

    it("is an editor document that opens in the editor with every block kept", () => {
      const built = doc();
      expect(built.type).toBe("doc");
      const opened = open(built).getJSON();
      // Nothing was dropped: every block type in the layout is still in what the editor holds.
      const kept = new Set(nodeTypes(opened));
      for (const type of new Set(nodeTypes(built))) expect(kept.has(type), `${layout.id}: ${type}`).toBe(true);
    });

    it("renders to an email with inline styles only, no classes, and its words in the plain text", async () => {
      const { unformattedHtml, text } = await composeReactEmail({ editor: open(doc()), preview: "A line for the inbox list", pretty: false });
      expect(unformattedHtml).toContain("A line for the inbox list");
      // Mail apps strip or ignore stylesheets, so nothing the blocks look like may depend on one. The library tags two elements
      // (the phone text size hook and the button) and draws both with inline styles or plain tags, so these are the only classes.
      const classes = [...unformattedHtml.matchAll(/\sclass="([^"]*)"/g)].map((m) => m[1]);
      for (const name of classes) expect(["mobile-text", "button"], `${layout.id}: class ${name}`).toContain(name);
      const button = unformattedHtml.match(/<a class="button"[^>]*style="([^"]*)"/);
      if (button) expect(button[1]).toMatch(/background-color:#[0-9a-f]{6}.*color:#[0-9a-f]{6}|color:#[0-9a-f]{6}.*background-color/);
      expect(unformattedHtml).not.toMatch(/<link\b/);
      for (const [, css] of unformattedHtml.matchAll(/<style>(.*?)<\/style>/g)) expect(css).toMatch(/^@media/);
      expect(unformattedHtml).toMatch(/style="/);
      expect(unformattedHtml).not.toMatch(/<script|javascript:/i);
      // The first sentence of the layout is in both parts.
      const firstWords = (JSON.stringify(doc()).match(/"text":"([^"]{12,})"/) ?? [])[1];
      expect(unformattedHtml).toContain(firstWords);
      expect(text.toLowerCase()).toContain(firstWords.toLowerCase());
    });

    it("has no per-member merge data, no real addresses and no emoji", () => {
      const json = JSON.stringify(doc());
      const words = [...json.matchAll(/"text":"([^"]*)"/g)].map((m) => m[1]).join(" ");
      expect(words.length).toBeGreaterThan(40);
      expect(words).not.toMatch(/\{\{|\}\}|\[\[|%[A-Z_]+%|first_?name|\$\{|\|\|/i);
      expect(json).not.toMatch(/@[a-z0-9-]+\.[a-z]{2,}/i);
      expect(json).not.toMatch(/\p{Extended_Pictographic}/u);
      // The buttons and the picture lead to the Hub's own address from the config, never a literal elsewhere.
      for (const [, url] of json.matchAll(/"(?:href|src)":"([^"]+)"/g)) expect(url.startsWith(APP_URL)).toBe(true);
    });

    it("describes every picture, and says which are still the sample picture", () => {
      expect(imagesMissingAlt(doc())).toBe(0);
      const pictures = nodeTypes(doc()).filter((t) => t === "image").length;
      expect(samplePicturesLeft(doc())).toBe(pictures);
    });
  });

  it("puts the sample picture in the announcement, and a button in every layout", async () => {
    expect(samplePicturesLeft(builtInLayout("announcement")!.build({ appUrl: APP_URL }))).toBe(1);
    expect(samplePicturesLeft(builtInLayout("plain-letter")!.build({ appUrl: APP_URL }))).toBe(0);
    const { unformattedHtml } = await composeReactEmail({ editor: open(builtInLayout("announcement")!.build({ appUrl: APP_URL })), pretty: false });
    expect(unformattedHtml).toContain(`<img`);
    expect(unformattedHtml).toContain(`${APP_URL}${SAMPLE_PICTURE_PATH}`);
    expect(unformattedHtml).toMatch(/alt="A picture that shows the news"/);
    for (const layout of BUILT_IN_LAYOUTS.filter((l) => l.id !== "plain-letter")) {
      expect(nodeTypes(layout.build({ appUrl: APP_URL })), layout.id).toContain("button");
    }
  });

  it("gives the offer's button a larger size than the others, and centers it", async () => {
    const { unformattedHtml } = await composeReactEmail({ editor: open(builtInLayout("offer")!.build({ appUrl: APP_URL })), pretty: false });
    const label = unformattedHtml.indexOf("Claim your offer");
    const tag = unformattedHtml.slice(unformattedHtml.lastIndexOf("<a ", label), label);
    expect(tag).toContain("font-size:18px");
    expect(unformattedHtml).toMatch(/align="center"|text-align:center/);
  });

  it("renders a document saved by the editor itself the same as the layout it came from (the save and load round trip)", async () => {
    for (const layout of BUILT_IN_LAYOUTS) {
      const built = layout.build({ appUrl: APP_URL });
      const first = open(built);
      const saved = JSON.parse(JSON.stringify(first.getJSON())) as JSONContent;
      const original = await composeReactEmail({ editor: first, pretty: false });
      const reopened = await composeReactEmail({ editor: open(saved), pretty: false });
      expect(reopened.unformattedHtml, layout.id).toBe(original.unformattedHtml);
      expect(reopened.text, layout.id).toBe(original.text);
    }
  });
});

describe("the sample picture", () => {
  it("counts only pictures that still point at it, however deep they sit", () => {
    const sample = { type: "image", attrs: { src: `https://hub.example.com${SAMPLE_PICTURE_PATH}`, alt: "x" } };
    const own = { type: "image", attrs: { src: "https://example.com/mine.png", alt: "x" } };
    expect(samplePicturesLeft(null)).toBe(0);
    expect(samplePicturesLeft({ type: "doc", content: [{ type: "container", content: [sample, own, { type: "div", content: [sample] }] }] })).toBe(2);
  });
});
