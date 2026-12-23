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

describe("what the toolbar and the side panel set reaches the sent email, inline", () => {
  const render = async (content: Content) => composeReactEmail({ editor: open(content), pretty: false });
  const para = (text: string, attrs: Record<string, unknown> = {}, marks: JSONContent["marks"] = []) => ({ type: "paragraph", attrs, content: [{ type: "text", text, marks }] });
  /** The element's opening tag that holds the text, so a style is checked on the element it was set on. */
  const tagBefore = (html: string, text: string) => html.slice(0, html.indexOf(text)).match(/<[^<]*$/)?.[0] ?? "";

  it("puts text color, size, line height and background on the block as inline styles", async () => {
    const { unformattedHtml } = await render({ type: "doc", content: [para("Colourful", { style: "color: #ff0000; font-size: 22px; line-height: 150%; background-color: #ffeedd" })] });
    const tag = tagBefore(unformattedHtml, "Colourful");
    expect(tag).toContain("<p ");
    for (const declaration of ["color:#ff0000", "font-size:22px", "line-height:150%", "background-color:#ffeedd"]) expect(tag).toContain(declaration);
  });

  it("writes alignment as a text-align style on paragraphs and headings", async () => {
    const { unformattedHtml } = await render({
      type: "doc",
      content: [para("Centred", { alignment: "center" }), { type: "heading", attrs: { level: 2, alignment: "right" }, content: [{ type: "text", text: "Right hand" }] }],
    });
    expect(tagBefore(unformattedHtml, "Centred")).toContain("text-align:center");
    expect(tagBefore(unformattedHtml, "Right hand")).toContain("text-align:right");
  });

  it("writes bold, italic, underline and strikethrough as tags, which every mail app draws", async () => {
    const { unformattedHtml } = await render({ type: "doc", content: [para("Marked", {}, [{ type: "bold" }, { type: "italic" }, { type: "underline" }, { type: "strike" }])] });
    for (const tag of ["<strong>", "<em>", "<u>", "<s>"]) expect(unformattedHtml).toContain(tag);
  });

  it("writes a link with its address and its own color inline, and the address in the plain text", async () => {
    const { unformattedHtml, text } = await render({ type: "doc", content: [para("Read on", {}, [{ type: "link", attrs: { href: "https://example.com/more", style: "color: #00aa00" } }])] });
    expect(unformattedHtml).toMatch(/<a href="https:\/\/example\.com\/more"[^>]*style="color:#00aa00/);
    expect(text).toContain("https://example.com/more");
  });

  it("writes bullet and numbered lists as real lists, and a quote as a blockquote, with the words in the plain text", async () => {
    const item = (t: string) => ({ type: "listItem", content: [{ type: "paragraph", content: [{ type: "text", text: t }] }] });
    const { unformattedHtml, text } = await render({
      type: "doc",
      content: [
        { type: "bulletList", content: [item("Tea"), item("Biscuits")] },
        { type: "orderedList", content: [item("First"), item("Second")] },
        { type: "blockquote", content: [{ type: "paragraph", content: [{ type: "text", text: "Write anyway" }] }] },
      ],
    });
    expect(unformattedHtml).toMatch(/<ul[^>]*><li[^>]*>.*Tea.*<\/li><li[^>]*>.*Biscuits/);
    expect(unformattedHtml).toMatch(/<ol[^>]*><li/);
    expect(unformattedHtml).toContain("<blockquote");
    for (const word of ["Tea", "Biscuits", "First", "Second", "Write anyway"]) expect(text).toContain(word);
  });

  it("inlines a button's color, background and alignment, and a divider", async () => {
    const { unformattedHtml } = await render({
      type: "doc",
      content: [
        { type: "div", attrs: { alignment: "center" }, content: [{ type: "button", attrs: { href: "https://example.com/go", style: "background-color: #7c3aed; color: #ffffff; padding-top: 12px" }, content: [{ type: "text", text: "Join us" }] }] },
        { type: "horizontalRule" },
      ],
    });
    // The library wraps the label in Outlook helper spans, so read the link element that holds it.
    const tag = unformattedHtml.slice(unformattedHtml.lastIndexOf("<a ", unformattedHtml.indexOf("Join us")), unformattedHtml.indexOf("Join us"));
    expect(tag).toContain('href="https://example.com/go"');
    expect(tag).toContain("background-color:#7c3aed");
    expect(tag).toContain("color:#ffffff");
    expect(unformattedHtml).toContain("<hr");
    expect(unformattedHtml).toMatch(/align="center"|text-align:center/);
  });

  it("does not rely on classes or a stylesheet for anything the controls set", async () => {
    const { unformattedHtml } = await render({ type: "doc", content: [para("Styled", { alignment: "center", style: "color: #123456; font-size: 20px" }, [{ type: "bold" }])] });
    const block = unformattedHtml.slice(unformattedHtml.indexOf("<p "), unformattedHtml.indexOf("</p>"));
    expect(block).not.toMatch(/class=/);
    // The only <style> blocks are the library's optional media queries (dark-mode list markers, phone font size).
    for (const [, css] of unformattedHtml.matchAll(/<style>(.*?)<\/style>/g)) expect(css).toMatch(/^@media/);
  });

  it("opens a draft saved before the toolbar existed, and renders it as it did", async () => {
    // A saved draft is the editor's JSON; opening it again must give the same email as the HTML it came from.
    const original = await render(starterContent("https://example.com/come-back"));
    const saved = open(starterContent("https://example.com/come-back")).getJSON();
    const reopened = await render(saved);
    expect(reopened.unformattedHtml).toBe(original.unformattedHtml);
    expect(reopened.text).toBe(original.text);
  });
});
