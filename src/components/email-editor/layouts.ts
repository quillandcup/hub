import type { JSONContent } from "@tiptap/core";

/**
 * The built-in starting points for a marketing email (docs/product/EMAIL_BROADCASTS.md, "Layouts"). Each is an editor document
 * made only of blocks the editor already has, so what is sent is whatever the editor renders for them: no layout has markup of its
 * own. Single column is the rule (it behaves the same in Gmail, Apple Mail and Outlook for Windows); the one two-column layout says
 * plainly that columns have not been checked in mail apps yet. The words are placeholder guidance written to be replaced: no
 * member names, no merge fields, nothing per recipient.
 *
 * Staff-saved layouts live in the database (`email_layouts`) and carry the same document shape; the picker shows both.
 */

/** The picture the layouts that have one start with: a flat placeholder in `public/`, which staff delete and replace with their own. */
export const SAMPLE_PICTURE_PATH = "/email-layouts/sample-picture.png";

export type LayoutContext = {
  /** The Hub's address with no trailing slash: where the starter buttons lead and where the sample picture is served from. */
  appUrl: string;
};

export type BuiltInLayout = {
  id: string;
  name: string;
  /** One line, plain words: what it is for. */
  description: string;
  /** How many columns the widest part has. Anything above 1 is marked in the picker as not yet checked in mail apps. */
  columns: 1 | 2;
  build: (context: LayoutContext) => JSONContent;
};

const text = (value: string, marks?: JSONContent["marks"]): JSONContent => ({ type: "text", text: value, ...(marks ? { marks } : {}) });
const paragraph = (value: string, attrs: Record<string, unknown> = {}): JSONContent => ({ type: "paragraph", ...(Object.keys(attrs).length ? { attrs } : {}), content: [text(value)] });
const heading = (level: 1 | 2 | 3, value: string, attrs: Record<string, unknown> = {}): JSONContent => ({ type: "heading", attrs: { level, ...attrs }, content: [text(value)] });
const quote = (value: string): JSONContent => ({ type: "blockquote", content: [paragraph(value)] });
const image = (appUrl: string, alt: string): JSONContent => ({ type: "image", attrs: { src: `${appUrl}${SAMPLE_PICTURE_PATH}`, alt } });
const smallPrint = (value: string): JSONContent => paragraph(value, { style: "font-size: 13px; color: #6b7280", alignment: "center" });
const button = (label: string, href: string, options: { alignment?: "left" | "center"; prominent?: boolean } = {}): JSONContent => ({
  type: "div",
  attrs: { alignment: options.alignment ?? "left" },
  content: [
    {
      type: "button",
      attrs: { href, ...(options.prominent ? { style: "font-size: 18px; padding-top: 16px; padding-bottom: 16px; padding-left: 32px; padding-right: 32px" } : {}) },
      content: [text(label)],
    },
  ],
});
const document = (...blocks: JSONContent[]): JSONContent => ({ type: "doc", content: [{ type: "container", content: blocks }] });

export const BUILT_IN_LAYOUTS: readonly BuiltInLayout[] = [
  {
    id: "plain-letter",
    name: "Plain letter",
    description: "A short, personal note with no pictures. The safest choice: it looks the same everywhere.",
    columns: 1,
    build: () =>
      document(
        paragraph("Hello,"),
        paragraph("Start with one friendly sentence about why you are writing. Then say the one thing you most want them to know, in a few short lines, the way you would to a friend."),
        paragraph("Finish with what you hope they will do next, and a kind goodbye."),
        paragraph("Warmly,"),
        paragraph("Your name"),
      ),
  },
  {
    id: "announcement",
    name: "Announcement",
    description: "Big news in a headline, a picture, a few lines and one button.",
    columns: 1,
    build: ({ appUrl }) =>
      document(
        heading(1, "Big news, in a few words"),
        image(appUrl, "A picture that shows the news"),
        paragraph("Say what is new in two or three short sentences. Begin with what it means for the reader, then how it works."),
        paragraph("Add one more line if there is a date or a deadline they should know about."),
        button("See what is new", appUrl),
      ),
  },
  {
    id: "story",
    name: "Story",
    description: "A longer read: headings, paragraphs, a quote to remember and a button at the end.",
    columns: 1,
    build: ({ appUrl }) =>
      document(
        heading(1, "A title that sounds like a story"),
        paragraph("Open with a scene or a moment, something a reader can picture. Keep the first paragraph short so they keep reading."),
        heading(2, "How it began"),
        paragraph("Tell the beginning in plain words. Who was there, what they wanted, and what got in the way."),
        paragraph("A second paragraph can add the turn in the story, the thing that changed."),
        quote("Put one line here that a reader will want to remember."),
        heading(2, "Where it is now"),
        paragraph("Bring it up to today, and say what it could mean for the person reading."),
        button("Read the rest", appUrl),
      ),
  },
  {
    id: "offer",
    name: "Offer",
    description: "A friendly headline, a couple of lines, one big button and the small print underneath.",
    columns: 1,
    build: ({ appUrl }) =>
      document(
        heading(1, "A little something for you", { alignment: "center" }),
        paragraph("Say what the offer is in one friendly sentence. Then say who it is for and what it gets them.", { alignment: "center" }),
        button("Claim your offer", appUrl, { alignment: "center", prominent: true }),
        smallPrint("Put the dates and any rules here, for example when the offer ends. Keep it short."),
      ),
  },
  {
    id: "two-column-feature",
    name: "Two columns",
    description: "Two things side by side under a headline. Columns have not been checked in mail apps yet.",
    columns: 2,
    build: ({ appUrl }) =>
      document(
        heading(1, "Two things worth a look"),
        paragraph("Use a line or two to say why these belong together."),
        {
          type: "twoColumns",
          content: [
            // A gutter between the two, written on each cell (a column has no gap of its own).
            { type: "columnsColumn", attrs: { style: "padding-right: 12px" }, content: [heading(3, "The first thing"), paragraph("Describe it in a few short sentences. Say what it does for the reader.")] },
            { type: "columnsColumn", attrs: { style: "padding-left: 12px" }, content: [heading(3, "The second thing"), paragraph("Describe this one the same way, about the same length, so the columns line up.")] },
          ],
        },
        button("See them both", appUrl),
      ),
  },
  {
    id: "win-back",
    name: "Win-back note",
    description: "A warm note to someone who has been away, with one button to come back.",
    columns: 1,
    build: ({ appUrl }) =>
      document(
        paragraph("Hello,"),
        paragraph("It has been a while, and we have been thinking of you. Say one true, kind thing about what you remember or what you have missed."),
        paragraph("Your place is still here whenever you want it. No pressure and no catch: just a seat, and good company to write beside."),
        button("Come back and write", appUrl),
        paragraph("Warmly,"),
        paragraph("Your name"),
      ),
  },
];

/** Where a new email starts when no layout is picked: the plain letter. */
export const DEFAULT_LAYOUT_ID = "plain-letter";

export const builtInLayout = (id: string): BuiltInLayout | undefined => BUILT_IN_LAYOUTS.find((layout) => layout.id === id);

/** How many pictures in a document are still the sample picture: they have to be replaced before the email is saved for sending. */
export function samplePicturesLeft(doc: JSONContent | null | undefined): number {
  if (!doc) return 0;
  const own = doc.type === "image" && String(doc.attrs?.src ?? "").endsWith(SAMPLE_PICTURE_PATH) ? 1 : 0;
  return own + (doc.content ?? []).reduce((sum, child) => sum + samplePicturesLeft(child), 0);
}
