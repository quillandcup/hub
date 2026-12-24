import { Editor, Extension, type Content } from "@tiptap/core";
import { composeReactEmail } from "@react-email/editor/core";
import { broadcastExtensions, starterContent } from "@/components/email-editor/extensions";
import { BUILT_IN_LAYOUTS } from "@/components/email-editor/layouts";

/**
 * The emails the preview job renders, built the way the app builds them (`composeReactEmail` with `pretty: false`). Fake content only
 * (example.com, "Ada Example"): the starter, one with plenty of text formatting, and every built-in layout (`BUILT_IN_LAYOUTS`), so a new
 * layout is drawn and checked with no change here. The layouts' sample picture points at a fixed fake address; the job is offline, so it
 * shows as its description.
 */
export type FixtureEmail = { name: string; subject: string; preheader: string; html: string; text: string };

const RICH_HTML =
  "<h1>A note for Ada Example</h1>" +
  "<p>We saved your seat at the table. Here is what is new since you left:</p>" +
  "<ul><li>Daily writing sprints</li><li>A new <strong>cozy</strong> room for <em>quiet</em> mornings</li></ul>" +
  "<blockquote>Come back whenever you are ready.</blockquote>" +
  "<hr />" +
  "<h2>Small things that help</h2>" +
  "<p>Read the <a href=\"https://example.com/news\">latest news</a> or reply to this email.</p>";

async function compose(name: string, content: Content, subject: string, preheader: string): Promise<FixtureEmail> {
  // The image extension is a hook in the app (it needs an upload handler); a stand-in is enough to build the document model.
  const editor = new Editor({ extensions: broadcastExtensions(Extension.create({ name: "imageStandIn" })), content });
  try {
    const { unformattedHtml, text } = await composeReactEmail({ editor, preview: preheader, pretty: false });
    return { name, subject, preheader, html: unformattedHtml, text };
  } finally {
    editor.destroy();
  }
}

export async function fixtureEmails(): Promise<FixtureEmail[]> {
  return [
    await compose("starter", starterContent("https://example.com/come-back"), "We saved you a seat", "A short note from the team"),
    await compose("rich-text", `${RICH_HTML}${starterContent("https://example.com/come-back")}`, "What is new at the table", "A few small things since you left"),
    ...(await Promise.all(BUILT_IN_LAYOUTS.map((layout) => compose(`layout-${layout.id}`, layout.build({ appUrl: "https://hub.example.com" }), `A note about ${layout.name}`, "A short note from the team")))),
  ];
}
