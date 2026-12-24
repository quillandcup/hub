import { StarterKit } from "@react-email/editor/extensions";
import { EmailTheming } from "@react-email/editor/plugins";
import { Placeholder } from "@tiptap/extension-placeholder";
import type { Extensions, JSONContent } from "@tiptap/core";

/**
 * What the broadcast editor writes: the React Email editor's own StarterKit (headings, paragraphs, bold, italic, links, buttons,
 * dividers, images, and the layout blocks: columns, sections, tables), the same Placeholder and EmailTheming it uses itself,
 * and the image extension. Nothing is switched off: which blocks have been checked in Gmail, Apple Mail and Outlook is
 * recorded in docs/product/EMAIL_BROADCASTS.md, and a new email starts from a layout (`layouts.ts`).
 */
export function broadcastExtensions(imageExtension: Extensions[number]): Extensions {
  return [
    StarterKit.configure(),
    Placeholder.configure({
      placeholder: ({ node }) => (node.type.name === "heading" ? `Heading ${node.attrs.level}` : "Press '/' for headings, an image or a button"),
      includeChildren: true,
    }),
    EmailTheming.configure({ theme: "basic" }),
    imageExtension,
  ];
}

/** A single column with a heading, a paragraph and a button, as HTML. New emails now start from a layout (`layouts.ts`); this stays as the plain document the editor tests open. */
export function starterContent(buttonUrl: string): string {
  const href = buttonUrl.replace(/&/g, "&amp;").replace(/"/g, "&quot;");
  return (
    "<h1>Write your headline here</h1>" +
    "<p>Say hello, then say what you want them to know. Press / on an empty line for a heading, an image or a button.</p>" +
    `<div class="align-left"><a class="node-button button" data-id="react-email-button" href="${href}">Come back</a></div>`
  );
}

/** The pictures in a document that have no description yet. Every picture needs one: it is read aloud and shown where mail apps block pictures. */
export function imagesMissingAlt(doc: JSONContent | null | undefined): number {
  if (!doc) return 0;
  const own = doc.type === "image" && !String(doc.attrs?.alt ?? "").trim() ? 1 : 0;
  return own + (doc.content ?? []).reduce((sum, child) => sum + imagesMissingAlt(child), 0);
}
