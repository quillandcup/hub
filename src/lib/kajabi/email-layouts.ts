/**
 * How the team lays out its emails, read from the stored Kajabi broadcast HTML (docs/product/KAJABI_EMAIL_IMPORT.md), to
 * model the broadcast editor's layout presets on real use. Read-only and aggregate: `analyzeEmail` reduces one email to its
 * structure (block order, counts, widths, fonts, colors, button styles) and `formatLayoutReport` prints counts of those. Nothing
 * of an email's words, names or addresses is kept in a layout or printed in the report; a button's label is not read at all.
 *
 * Relative imports only.
 */

import { parse, type DefaultTreeAdapterMap } from "parse5";

type Node = DefaultTreeAdapterMap["node"];
type Element = DefaultTreeAdapterMap["element"];

export type Block = "IMG" | "H" | "P" | "BTN" | "HR" | "LIST" | "COLS" | "FOOT";

export interface EmailLayout {
  /** The blocks in reading order, consecutive paragraphs and images kept apart (see `signatureOf` for the folded form). */
  blocks: Block[];
  images: number;
  /** An image before any heading or paragraph. */
  heroImage: boolean;
  headings: number;
  paragraphs: number;
  buttons: number;
  /** Where each button falls among the paragraphs: "start" (before any), "middle", "end" (after all of them). */
  buttonPositions: Array<"start" | "middle" | "end">;
  columns: number;
  dividers: number;
  footer: boolean;
  /** Widths in px of the images that say one. */
  imageWidths: number[];
  /** The email's container width in px (the widest table or block that says one, up to 800), or null. */
  containerWidth: number | null;
  fontFamilies: string[];
  fontSizes: number[];
  textColors: string[];
  backgroundColors: string[];
  buttonStyles: Array<{ background: string | null; color: string | null; radius: string | null }>;
}

const isElement = (node: Node): node is Element => "tagName" in node;
const childrenOf = (node: Node): Node[] => ("childNodes" in node ? (node.childNodes as Node[]) : []);
const attr = (el: Element, name: string): string | null => el.attrs.find((a) => a.name === name)?.value ?? null;
const SKIPPED = new Set(["script", "style", "head", "noscript", "title"]);
/** Images this wide or narrower are icons and spacers, not part of the layout. */
const ICON_MAX_WIDTH = 60;
const isIcon = (img: Element) => {
  const width = px(attr(img, "width")) ?? px(styleOf(img).width);
  return width !== null && width <= ICON_MAX_WIDTH;
};
const BLOCK_TAGS = new Set(["p", "div", "td", "th", "li", "table", "tr", "tbody", "ul", "ol", "h1", "h2", "h3", "h4", "h5", "h6", "section", "article", "center", "blockquote"]);

function styleOf(el: Element): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (attr(el, "style") ?? "").split(";")) {
    const i = part.indexOf(":");
    if (i > 0) out[part.slice(0, i).trim().toLowerCase()] = part.slice(i + 1).trim().toLowerCase();
  }
  return out;
}

const px = (value: string | null | undefined): number | null => {
  const m = /^(\d+(?:\.\d+)?)(?:px)?$/.exec((value ?? "").trim().toLowerCase());
  return m ? Math.round(Number(m[1])) : null;
};

function textBelow(node: Node, withoutButtons = false): string {
  let out = "";
  const visit = (n: Node) => {
    if (isElement(n) && (SKIPPED.has(n.tagName) || (withoutButtons && n.tagName === "a" && isButton(n)))) return;
    if (n.nodeName === "#text") out += (n as DefaultTreeAdapterMap["textNode"]).value;
    for (const c of childrenOf(n)) visit(c);
  };
  visit(node);
  return out.replace(/\s+/g, " ").trim();
}

const colorOf = (value: string | undefined): string | null => {
  const v = (value ?? "").trim().toLowerCase();
  if (!v || v === "transparent" || v === "inherit" || v === "none") return null;
  if (/^rgba?\(/.test(v)) return v.replace(/\s+/g, "").split(")")[0] + ")";
  return /^#[0-9a-f]{3}$/.test(v) ? `#${v[1]}${v[1]}${v[2]}${v[2]}${v[3]}${v[3]}` : v.split(/\s+/)[0];
};

/** Looks like a button: a link with a background or padding and radius, a button class, or the only content of a colored cell. */
function isButton(a: Element): boolean {
  const style = styleOf(a);
  if (/btn|button/i.test(attr(a, "class") ?? "") || attr(a, "role") === "button") return true;
  if (style.background || style["background-color"]) return true;
  if (style.padding && (style["border-radius"] || style.border)) return true;
  if (style.display === "inline-block" && style.padding) return true;
  const parent = (a as unknown as { parentNode?: Node }).parentNode;
  if (parent && isElement(parent) && parent.tagName === "td" && (attr(parent, "bgcolor") || styleOf(parent)["background-color"]) && textBelow(parent) === textBelow(a)) return true;
  return false;
}

/**
 * Folds the block list into a short structural signature: "IMG>H>P*>BTN>FOOT" (a star is a run of the same block; column
 * markers are left out, they are counted on their own). Long emails stop after 14 blocks with "...".
 */
export function signatureOf(blocks: Block[]): string {
  const folded: string[] = [];
  for (const block of blocks) {
    if (block === "COLS") continue;
    const last = folded[folded.length - 1];
    if (last === block || last === `${block}*`) folded[folded.length - 1] = `${block}*`;
    else folded.push(block);
  }
  const shown = folded.slice(0, 14).join(">");
  return folded.length === 0 ? "(empty)" : folded.length > 14 ? `${shown}>...` : shown;
}

/** The text of the document's <style> elements. */
function styleSheets(node: Node): string[] {
  const out: string[] = [];
  const visit = (n: Node) => {
    if (isElement(n) && n.tagName === "style") out.push(childrenOf(n).map((c) => (c.nodeName === "#text" ? (c as DefaultTreeAdapterMap["textNode"]).value : "")).join(""));
    else for (const c of childrenOf(n)) visit(c);
  };
  visit(node);
  return out;
}

export function analyzeEmail(html: string): EmailLayout {
  const doc = parse(html);
  const layout: EmailLayout = {
    blocks: [],
    images: 0,
    heroImage: false,
    headings: 0,
    paragraphs: 0,
    buttons: 0,
    buttonPositions: [],
    columns: 0,
    dividers: 0,
    footer: false,
    imageWidths: [],
    containerWidth: null,
    fontFamilies: [],
    fontSizes: [],
    textColors: [],
    backgroundColors: [],
    buttonStyles: [],
  };
  const seenText = { value: false };
  const buttonParagraphIndex: number[] = [];

  const note = (el: Element) => {
    const style = styleOf(el);
    const family = style["font-family"]?.split(",")[0]?.replace(/["']/g, "").trim();
    if (family) layout.fontFamilies.push(family);
    const size = px(style["font-size"]);
    if (size) layout.fontSizes.push(size);
    const color = colorOf(style.color);
    if (color) layout.textColors.push(color);
    const bg = colorOf(style["background-color"] ?? style.background) ?? colorOf(attr(el, "bgcolor") ?? undefined);
    if (bg) layout.backgroundColors.push(bg);
    const width = px(style.width ?? style["max-width"]) ?? px(attr(el, "width"));
    if (width && width <= 800 && ["table", "div", "td"].includes(el.tagName) && (layout.containerWidth === null || width > layout.containerWidth)) layout.containerWidth = width;
  };

  const isLeafText = (el: Element) => {
    if (!["p", "div", "td", "span", "li"].includes(el.tagName)) return false;
    if (childrenOf(el).some((c) => isElement(c) && BLOCK_TAGS.has(c.tagName))) return false;
    return textBelow(el, true) !== "";
  };

  const visit = (node: Node): void => {
    if (!isElement(node)) {
      for (const c of childrenOf(node)) visit(c);
      return;
    }
    if (SKIPPED.has(node.tagName)) return;
    note(node);

    const tag = node.tagName;
    if (tag === "img") {
      const width = px(attr(node, "width")) ?? px(styleOf(node).width);
      // A tracking pixel or spacer, and an icon (social links, bullets), is not a picture in the layout.
      if (width !== null && width <= ICON_MAX_WIDTH) return;
      layout.images++;
      if (!seenText.value && layout.blocks.every((b) => b === "IMG")) layout.heroImage = true;
      layout.blocks.push("IMG");
      if (width) layout.imageWidths.push(width);
      return;
    }
    if (/^h[1-6]$/.test(tag)) {
      layout.headings++;
      seenText.value = true;
      layout.blocks.push("H");
      return;
    }
    if (tag === "hr") {
      layout.dividers++;
      layout.blocks.push("HR");
      return;
    }
    if (tag === "ul" || tag === "ol") {
      layout.blocks.push("LIST");
      seenText.value = true;
      return;
    }
    if (tag === "a" && isButton(node)) {
      layout.buttons++;
      layout.blocks.push("BTN");
      buttonParagraphIndex.push(layout.paragraphs);
      const style = styleOf(node);
      layout.buttonStyles.push({
        background: colorOf(style["background-color"] ?? style.background),
        color: colorOf(style.color),
        radius: style["border-radius"] ?? null,
      });
      return;
    }
    if (tag === "tr") {
      const cells = childrenOf(node).filter((c): c is Element => isElement(c) && (c.tagName === "td" || c.tagName === "th"));
      const filled = cells.filter((c) => textBelow(c) !== "" || [...descendants(c)].some((d) => isElement(d) && d.tagName === "img" && !isIcon(d)));
      if (filled.length >= 2) {
        layout.columns++;
        layout.blocks.push("COLS");
      }
    }
    // A thin cell with a border and no text is a divider drawn without <hr>.
    const style = styleOf(node);
    if ((tag === "td" || tag === "div") && textBelow(node) === "" && (style["border-top"] || style["border-bottom"]) && !style["background-color"] && !childrenOf(node).some((c) => isElement(c) && c.tagName === "img")) {
      layout.dividers++;
      layout.blocks.push("HR");
      return;
    }
    if (isLeafText(node) && tag !== "span") {
      const words = textBelow(node);
      if (/unsubscribe|manage (your )?(email )?(preferences|subscription)/i.test(words) || [...descendants(node)].some((d) => isElement(d) && d.tagName === "a" && /unsubscribe/i.test(`${attr(d, "href") ?? ""} ${textBelow(d)}`))) {
        layout.footer = true;
        layout.blocks.push("FOOT");
      } else {
        layout.paragraphs++;
        layout.blocks.push("P");
      }
      seenText.value = true;
      // Links inside the text can still be buttons: look for them.
      for (const c of childrenOf(node)) if (isElement(c) && c.tagName === "a" && isButton(c)) visit(c);
      return;
    }
    for (const c of childrenOf(node)) visit(c);
  };

  function* descendants(node: Node): Generator<Node> {
    for (const c of childrenOf(node)) {
      yield c;
      yield* descendants(c);
    }
  }

  visit(doc);

  // Most of the type and color is in the email's own stylesheet, not in inline styles.
  for (const css of styleSheets(doc)) {
    for (const m of css.matchAll(/font-family\s*:\s*([^;}]+)/gi)) {
      const family = m[1].split(",")[0].replace(/["']|!important/gi, "").trim();
      if (family) layout.fontFamilies.push(family);
    }
    for (const m of css.matchAll(/(?:^|[;{\s])font-size\s*:\s*(\d+(?:\.\d+)?)px/gi)) layout.fontSizes.push(Math.round(Number(m[1])));
    for (const m of css.matchAll(/(?:^|[;{\s])color\s*:\s*([^;}!]+)/gi)) {
      const c = colorOf(m[1]);
      if (c) layout.textColors.push(c);
    }
    for (const m of css.matchAll(/background(?:-color)?\s*:\s*([^;}!]+)/gi)) {
      const c = colorOf(m[1]);
      if (c) layout.backgroundColors.push(c);
    }
  }

  const total = layout.paragraphs;
  layout.buttonPositions = buttonParagraphIndex.map((i) => (i === 0 ? "start" : i >= total ? "end" : "middle"));
  return layout;
}

// --- aggregate ------------------------------------------------------------------------------------

export interface LayoutReport {
  emails: number;
  withHeroImage: number;
  withHeadline: number;
  withFooter: number;
  withColumns: number;
  withDividers: number;
  paragraphCounts: Map<number, number>;
  buttonCounts: Map<number, number>;
  buttonPositions: Map<string, number>;
  imageCounts: Map<number, number>;
  imageWidths: Map<number, number>;
  containerWidths: Map<number, number>;
  fontFamilies: Map<string, number>;
  fontSizes: Map<number, number>;
  textColors: Map<string, number>;
  backgroundColors: Map<string, number>;
  buttonStyles: Map<string, number>;
  signatures: Map<string, number>;
}

const bump = <K>(map: Map<K, number>, key: K) => map.set(key, (map.get(key) ?? 0) + 1);

export function aggregateLayouts(layouts: EmailLayout[]): LayoutReport {
  const report: LayoutReport = {
    emails: layouts.length,
    withHeroImage: 0,
    withHeadline: 0,
    withFooter: 0,
    withColumns: 0,
    withDividers: 0,
    paragraphCounts: new Map(),
    buttonCounts: new Map(),
    buttonPositions: new Map(),
    imageCounts: new Map(),
    imageWidths: new Map(),
    containerWidths: new Map(),
    fontFamilies: new Map(),
    fontSizes: new Map(),
    textColors: new Map(),
    backgroundColors: new Map(),
    buttonStyles: new Map(),
    signatures: new Map(),
  };
  for (const l of layouts) {
    if (l.heroImage) report.withHeroImage++;
    if (l.headings > 0) report.withHeadline++;
    if (l.footer) report.withFooter++;
    if (l.columns > 0) report.withColumns++;
    if (l.dividers > 0) report.withDividers++;
    bump(report.paragraphCounts, l.paragraphs);
    bump(report.buttonCounts, l.buttons);
    bump(report.imageCounts, l.images);
    for (const p of l.buttonPositions) bump(report.buttonPositions, p);
    for (const w of l.imageWidths) bump(report.imageWidths, w);
    if (l.containerWidth) bump(report.containerWidths, l.containerWidth);
    for (const f of l.fontFamilies) bump(report.fontFamilies, f);
    for (const s of l.fontSizes) bump(report.fontSizes, s);
    for (const c of l.textColors) bump(report.textColors, c);
    for (const c of l.backgroundColors) bump(report.backgroundColors, c);
    for (const b of l.buttonStyles) bump(report.buttonStyles, `${b.background ?? "no background"} / text ${b.color ?? "inherited"} / radius ${b.radius ?? "none"}`);
    bump(report.signatures, signatureOf(l.blocks));
  }
  return report;
}

const top = <K>(map: Map<K, number>, n: number): Array<[K, number]> =>
  [...map.entries()].sort((a, b) => b[1] - a[1] || (String(a[0]) < String(b[0]) ? -1 : 1)).slice(0, n);

const list = <K>(map: Map<K, number>, n: number, label: (k: K) => string = String) => (top(map, n).map(([k, c]) => `${label(k)} (${c})`).join(", ") || "none");

/** The report as terminal text: counts and structure only. */
export function formatLayoutReport(report: LayoutReport, { signatures = 5 }: { signatures?: number } = {}): string {
  const pct = (n: number) => `${n} of ${report.emails}${report.emails ? ` (${Math.round((n / report.emails) * 100)}%)` : ""}`;
  const lines = [
    `Emails analysed: ${report.emails}`,
    "",
    "Structure",
    `  hero image first: ${pct(report.withHeroImage)}`,
    `  a headline: ${pct(report.withHeadline)}`,
    `  columns: ${pct(report.withColumns)}`,
    `  dividers: ${pct(report.withDividers)}`,
    `  unsubscribe footer: ${pct(report.withFooter)}`,
    `  paragraphs per email (count of emails): ${list(report.paragraphCounts, 8, (k) => `${k} paragraph${k === 1 ? "" : "s"}`)}`,
    `  buttons per email: ${list(report.buttonCounts, 6, (k) => `${k} button${k === 1 ? "" : "s"}`)}`,
    `  where buttons sit among the paragraphs: ${list(report.buttonPositions, 3)}`,
    `  images per email: ${list(report.imageCounts, 6, (k) => `${k} image${k === 1 ? "" : "s"}`)}`,
    "",
    "Sizes",
    `  container width: ${list(report.containerWidths, 5, (k) => `${k}px`)}`,
    `  image widths: ${list(report.imageWidths, 6, (k) => `${k}px`)}`,
    "",
    "Type and color",
    `  fonts: ${list(report.fontFamilies, 5)}`,
    `  font sizes: ${list(report.fontSizes, 6, (k) => `${k}px`)}`,
    `  text colors: ${list(report.textColors, 5)}`,
    `  background colors: ${list(report.backgroundColors, 5)}`,
    `  button styles: ${list(report.buttonStyles, 4)}`,
    "",
    `Most common structures (top ${signatures}; a star is a run of the same block)`,
    ...top(report.signatures, signatures).map(([sig, count], i) => `  ${i + 1}. ${sig}: ${pct(count)}`),
  ];
  return lines.join("\n");
}
