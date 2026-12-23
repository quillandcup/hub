import { caniemail, rawData } from "caniemail";
import { CHECKED_CLIENTS, describeClients } from "./clients";
import type { CompatIssue } from "./types";

/**
 * The mail-app support check: the `caniemail` package (MIT, the caniemail.com data, bundled with the package, no network) run
 * over the final HTML for the clients in `CHECKED_CLIENTS`. The package says "not supported" about a great deal that does no
 * harm (every email has a `<body>`, a hidden preview line, rounded corners), so its answer is sorted here:
 *
 * - `BLOCKING`: a feature that breaks the layout or the content in a major app (flex and grid, positioning, linked stylesheets,
 *   forms, video, ...). Unsupported there = an error.
 * - `LOOKS`: only the look changes (no shadow, no custom font). A warning. (Rounded corners are not listed: every button has them and Outlook for Windows
 *   draws them square, which nobody can fix.)
 * - `HARMLESS`: the editor's own output and things nobody notices (`<body>`, the hidden preview text, `target`, ...). Dropped.
 * - Anything else the package flags as unsupported is a warning. "Partly supported" is not reported: it is on almost every line.
 *
 * Refresh the data by raising the `caniemail` version in package.json (see the doc, "Refreshing the support data").
 */
export const CANIEMAIL_VERSION = "2.0.2";
export const SUPPORT_DATA_DATE = String((rawData as { last_update_date?: string }).last_update_date ?? "").slice(0, 10);
export const LINTER_VERSION = `caniemail ${CANIEMAIL_VERSION}, data of ${SUPPORT_DATA_DATE}`;

type Words = { title: string; detail: string; fix?: string };

/** Features that break an email, in the words staff see. Keys are the package's own feature titles. */
const BLOCKING: Record<string, Words> = {
  "display:flex": { title: "Side-by-side boxes built with flexbox", detail: "Outlook for Windows ignores it, so the boxes pile up or lose their spacing.", fix: "Use the Columns block instead: it is built the way every mail app understands." },
  "display:grid": { title: "A grid layout", detail: "Many mail apps ignore grids, so the content falls out of place.", fix: "Use the Columns block instead." },
  position: { title: "Text or pictures placed at an exact spot", detail: "Several mail apps ignore it, so things end up in the wrong place or on top of each other.", fix: "Take the placing out and let the blocks follow each other." },
  "<link> element": { title: "A style sheet loaded from the web", detail: "Gmail and most other apps never load it, so the email loses its look.", fix: "Remove it. Everything the editor sets is already written into the email." },
  "<form> element": { title: "A form inside the email", detail: "Forms do not work in most mail apps.", fix: "Use a button that opens a page with the form." },
  "<video> element": { title: "A video inside the email", detail: "Gmail and Outlook do not play it, and the space stays empty.", fix: "Use a picture with a button that opens the video on the web." },
  "<audio> element": { title: "Audio inside the email", detail: "Gmail and Outlook do not play it.", fix: "Link to the page that plays it." },
  "<object> element": { title: "An embedded object", detail: "Mail apps do not show it.", fix: "Use a picture or a link." },
  "<dialog> element": { title: "A pop-up box", detail: "Mail apps do not show it.", fix: "Put the text in the email itself." },
  "<marquee> element": { title: "Scrolling text", detail: "Mail apps do not scroll it.", fix: "Use plain text." },
  "Embedded <svg> image": { title: "A drawing (SVG) inside the email", detail: "Gmail and Outlook do not show it.", fix: "Use a PNG or JPEG picture." },
  "SVG image format": { title: "An SVG picture", detail: "Gmail and Outlook do not show SVG pictures.", fix: "Use a PNG or JPEG picture." },
  "webP image format": { title: "A WebP picture", detail: "Outlook for Windows cannot show WebP pictures.", fix: "Upload the picture as JPEG or PNG." },
  "AVIF image format": { title: "An AVIF picture", detail: "Many mail apps cannot show AVIF pictures.", fix: "Upload the picture as JPEG or PNG." },
  "CSS Variables (Custom Properties)": { title: "Styles that use CSS variables", detail: "Gmail and Outlook ignore them, so colors and sizes disappear.", fix: "Set the color or size directly." },
  "CSS calc() function": { title: "Sizes worked out with calc()", detail: "Several mail apps ignore them, so widths and spacing break.", fix: "Use a fixed size or a percentage." },
  "@import": { title: "A style sheet or font loaded with @import", detail: "Gmail and most apps do not load it.", fix: "Remove it." },
  "background-image": { title: "A picture used as a background", detail: "Outlook for Windows does not show background pictures, so the text on top may be unreadable.", fix: "Give the block a plain background color as well, or use a normal picture." },
  float: { title: "Text wrapped around a picture (float)", detail: "Outlook ignores it, so the layout breaks.", fix: "Use the Columns block." },
  "clip-path": { title: "A cut-out shape", detail: "Several apps ignore it.", fix: "Use a picture that already has the shape." },
  animation: { title: "An animation", detail: "Most apps do not play it.", fix: "Use an animated GIF." },
  transform: { title: "A turned or moved element", detail: "Several apps ignore it.", fix: "Remove it." },
  "<script>": { title: "A script", detail: "Mail apps remove scripts.", fix: "Remove it." },
};

/** Only the look changes. */
const LOOKS: Record<string, Words> = {
  "box-shadow": { title: "Shadows", detail: "Some apps do not draw them. Nothing else changes." },
  "text-shadow": { title: "Text shadows", detail: "Some apps do not draw them. Nothing else changes." },
  "gap, column-gap, row-gap": { title: "Spacing set with gap", detail: "Some apps ignore it, so spacing may be tighter." },
  "@font-face": { title: "A custom font", detail: "Most apps use a standard font instead." },
  "text-decoration-line": { title: "Struck-through or underlined text", detail: "A few apps show it as plain text. Nothing else changes." },
  "letter-spacing": { title: "Letter spacing", detail: "Some apps ignore it. Nothing else changes." },
  "linear-gradient()": { title: "A color gradient", detail: "Some apps show a flat color." },
};

/** The editor's own output and things no reader notices. */
const HARMLESS = new Set([
  "border-radius",
  "opacity",
  "<body> element",
  "<style> element",
  "@media",
  "@media (prefers-color-scheme)",
  "display:none",
  "display",
  "target attribute",
  "box-sizing",
  "overflow",
  "max-height property",
  "min-height property",
  "role attribute",
  "aria-hidden attribute",
  "aria-label attribute",
  "lang attribute",
  "dir attribute",
  "HTML comments",
  "CSS comments",
  "!important keyword",
  "::marker",
  "border",
  "background",
  "background-color",
  "<span> element",
  "<div> element",
  "<table> element",
  "<img> element",
  "<p> element",
  "<h1> to <h6> elements",
  "<strong> element",
  "<code> element",
  "<blockquote> element",
  "<hr> element",
  "<ul>, <ol> and <dl>",
  "<small> element",
  "HTML5 doctype",
  "HTML5 semantics",
  "align attribute",
  "width attribute",
  "height attribute",
  "cellpadding attribute",
  "cellspacing attribute",
  "valign attribute",
  "mailto: links",
  "Local anchors",
]);

/** A few words of the email around a position in the html, so the writer can find the block. */
export function excerptAt(html: string, line: number, column: number, endLine = line, endColumn = column): string | undefined {
  const lines = html.split("\n");
  const offset = (l: number, c: number) => lines.slice(0, l - 1).reduce((n, row) => n + row.length + 1, 0) + (c - 1);
  const start = offset(line, column);
  const end = Math.max(offset(endLine, endColumn), start + 1);
  const words = (chunk: string) => chunk.replace(/<[^>]*>/g, " ").replace(/[\u200b-\u200f\u2060\ufeff]/g, "").replace(/&#?\w+;/g, " ").replace(/\s+/g, " ").trim();
  const text = words(html.slice(start, end)) || words(html.slice(end, end + 600));
  if (!text) return undefined;
  return text.length > 60 ? `${text.slice(0, 57)}…` : text;
}

/** Runs the support table over the html and answers one issue per feature, with the apps it affects. */
export function lintForClients(html: string): CompatIssue[] {
  const { issues } = caniemail({ clients: CHECKED_CLIENTS as never, html });
  const byFeature = new Map<string, { clients: Set<string>; where?: string }>();
  for (const [client, list] of issues.errors) {
    for (const issue of list) {
      if (HARMLESS.has(issue.title)) continue;
      const entry = byFeature.get(issue.title) ?? { clients: new Set<string>() };
      entry.clients.add(client);
      if (!entry.where && issue.position) {
        const { start, end } = issue.position;
        entry.where = excerptAt(html, start.line, start.column, end.line, end.column);
      }
      byFeature.set(issue.title, entry);
    }
  }

  const result: CompatIssue[] = [];
  for (const [feature, { clients, where }] of byFeature) {
    const blocking = BLOCKING[feature];
    const looks = LOOKS[feature];
    const words = blocking ?? looks ?? { title: `“${feature}” is not understood by some mail apps`, detail: "It may look different or be left out in the apps listed." };
    result.push({
      id: `client:${feature}`,
      severity: blocking ? "error" : "warning",
      source: "client-support",
      title: words.title,
      detail: words.detail,
      fix: "fix" in words ? words.fix : undefined,
      clients: describeClients(clients),
      where,
    });
  }
  // Errors first, then by name, so the list is the same every time.
  return result.sort((a, b) => (a.severity === b.severity ? a.id.localeCompare(b.id) : a.severity === "error" ? -1 : 1));
}
