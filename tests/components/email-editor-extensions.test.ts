// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { Editor, Extension, type Content, type JSONContent } from "@tiptap/core";
import { composeReactEmail } from "@react-email/editor/core";
import { broadcastExtensions, imagesMissingAlt, starterContent } from "@/components/email-editor/extensions";

let editor: Editor | null = null;
afterEach(() => {
  editor?.destroy();
  editor = null;
});

// The image extension is a hook in the app (it needs an upload handler); a stand-in is enough to build the document model.
const open = (content: Content) => {
  editor = new Editor({ extensions: broadcastExtensions(Extension.create({ name: "imageStandIn" })), content });
  return editor;
};

describe("the editor's starter content", () => {
  it("is a single column: a heading, a paragraph and a button, with the address escaped", () => {
    const html = starterContent('https://example.com/?a=1&b="2"');
    expect(html).toMatch(/^<h1>.*<\/h1><p>.*<\/p><div class="align-left"><a class="node-button button"/);
    expect(html).toContain('href="https://example.com/?a=1&amp;b=&quot;2&quot;"');
    expect(html).not.toMatch(/columns|<table/i);
  });

  it("opens as a heading, a paragraph and an aligned button, and renders to HTML and plain text with the preview text and the button's address", async () => {
    const e = open(starterContent("https://example.com/come-back"));
    const [container] = (e.getJSON().content ?? []) as JSONContent[];
    expect(container.type).toBe("container");
    expect(container.content?.map((node) => node.type)).toEqual(["heading", "paragraph", "div", "paragraph"]);
    expect(container.content?.[2].content?.[0].type).toBe("button");

    const { unformattedHtml, text } = await composeReactEmail({ editor: e, preview: "A line for the inbox list", pretty: false });
    expect(unformattedHtml).toContain("Write your headline here");
    expect(unformattedHtml).toContain("A line for the inbox list");
    expect(unformattedHtml).toContain('href="https://example.com/come-back"');
    expect(text.toLowerCase()).toContain("write your headline here");
    expect(text).toContain("https://example.com/come-back");
  });

  it("keeps what is typed as text: markup in a paragraph is escaped in the email", async () => {
    const e = open({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "<script>alert(1)</script> & more" }] }] });
    const { unformattedHtml } = await composeReactEmail({ editor: e, pretty: false });
    expect(unformattedHtml).not.toContain("<script>alert(1)</script>");
    expect(unformattedHtml).toContain("&lt;script&gt;");
  });
});

describe("every picture needs a description", () => {
  const image = (alt?: string) => ({ type: "image", attrs: { src: "https://example.com/a.png", alt } });

  it("counts the pictures without one, however deep they sit", () => {
    expect(imagesMissingAlt(null)).toBe(0);
    expect(imagesMissingAlt({ type: "doc", content: [{ type: "paragraph" }] })).toBe(0);
    expect(imagesMissingAlt({ type: "doc", content: [image("A cup of tea"), image(""), image("   "), image(undefined), { type: "paragraph", content: [image()] }] })).toBe(4);
  });
});
