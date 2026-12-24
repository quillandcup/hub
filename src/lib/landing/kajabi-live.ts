import { parse } from "parse5";

/**
 * What the public (live) Kajabi page shows, read from its HTML, to set beside what a page export says (docs/product/LANDING_PAGES.md,
 * "Importing from Kajabi", "The live page"). An export is a snapshot and the live page may have been edited since; the live HTML has the ids
 * Kajabi writes for each section (`section-<key>`) and block (`block-<key>`), so the two can be matched by id. Pure: it reads a string and
 * makes facts; fetching is in kajabi-lookups.ts. Nothing here is ever put on a page as markup: only text, addresses and field names are kept,
 * and every one goes through the same checks as the export's own values later.
 */

export type LiveButton = {
  label: string;
  /** The address as the live page has it (a path or an address). */
  href: string;
  /** "primary" is the block's own button, "secondary" a pricing block's second one, "body" a link styled as a button inside the block's words. */
  role: "primary" | "secondary" | "body";
};

export type LiveBlock = {
  buttons: LiveButton[];
  /** The words the block shows, lower-cased and reduced to letters and digits. */
  words: Set<string>;
  /** The block's kind as the page's class says it (`pricing`, `text`, ...), or "". */
  kind: string;
  /** The first words it shows, to tell the reader which block this is. */
  snippet: string;
};

export type LiveField = { name: string; placeholder: string; type: string; required: boolean };

export type LivePage = {
  /** Block key -> what it shows. */
  blocks: Record<string, LiveBlock>;
  /** Section key -> the keys of the blocks inside it (a section the page shows with nothing in it has an empty list). */
  sections: Record<string, string[]>;
  /** Kajabi form id -> the fields its form asks for (the form posts to `/forms/<id>/form_submissions`). */
  forms: Record<string, LiveField[]>;
  /** Header logo block key -> its picture. */
  logos: Record<string, { src: string; alt: string }>;
};

interface DomNode {
  nodeName: string;
  tagName?: string;
  value?: string;
  childNodes?: DomNode[];
  attrs?: { name: string; value: string }[];
}

const SKIP = new Set(["script", "style", "noscript", "template", "svg", "head"]);
const KEY = /^[A-Za-z0-9_]{1,60}$/;
const MAX_NODES = 200_000;
const SNIPPET_MAX = 70;

const attr = (node: DomNode, name: string) => node.attrs?.find((a) => a.name === name)?.value ?? "";
const clean = (s: string) => s.replace(/ /g, " ").replace(/\s+/g, " ").trim();
const wordsOf = (s: string) => s.toLowerCase().replace(/[‘’']/g, "").match(/[a-z0-9]+/g) ?? [];

function textOf(node: DomNode): string {
  if (node.nodeName === "#text") return node.value ?? "";
  if (node.nodeName === "#comment" || (node.tagName && SKIP.has(node.tagName))) return "";
  return (node.childNodes ?? []).map(textOf).join(" ");
}

/** The live page's facts, or null when the HTML has none of the ids a Kajabi page has (it isn't one). */
export function readLivePage(html: string): LivePage | null {
  const page: LivePage = { blocks: {}, sections: {}, forms: {}, logos: {} };
  let seen = 0;

  const walk = (node: DomNode, block: string | null, section: string | null) => {
    if (++seen > MAX_NODES) return;
    if (node.nodeName === "#text") {
      if (block) {
        const live = page.blocks[block];
        for (const w of wordsOf(node.value ?? "")) live.words.add(w);
        if (live.snippet.length < SNIPPET_MAX) live.snippet = clean(`${live.snippet} ${node.value ?? ""}`).slice(0, SNIPPET_MAX);
      }
      return;
    }
    const tag = node.tagName;
    if (node.nodeName === "#document") {
      for (const child of node.childNodes ?? []) walk(child, block, section);
      return;
    }
    if (!tag || SKIP.has(tag)) return;
    let nextBlock = block;
    let nextSection = section;
    const id = attr(node, "id");
    const blockKey = /^block-(.+)$/.exec(id)?.[1];
    const sectionKey = /^section-(.+)$/.exec(id)?.[1];
    if (sectionKey && KEY.test(sectionKey)) {
      nextSection = sectionKey;
      page.sections[sectionKey] ??= [];
    }
    if (blockKey && KEY.test(blockKey)) {
      nextBlock = blockKey;
      page.blocks[blockKey] ??= { buttons: [], words: new Set(), kind: /(?:^|\s)block-type--([a-z_]{1,30})(?:\s|$)/.exec(attr(node, "class"))?.[1] ?? "", snippet: "" };
      if (nextSection && !page.sections[nextSection].includes(blockKey)) page.sections[nextSection].push(blockKey);
    }

    if (tag === "a" && nextBlock && /(^|\s)btn(\s|$)/.test(attr(node, "class"))) {
      const classes = attr(node, "class");
      const setting = attr(node, "kjb-settings-id");
      const role = /(^|\s)secondary(\s|$)/.test(classes) ? "secondary" : /_settings_(btn|action)/.test(setting) ? "primary" : "body";
      page.blocks[nextBlock].buttons.push({ label: clean(textOf(node)), href: attr(node, "href").trim(), role });
    } else if (tag === "img") {
      const logo = /^sections_header_blocks_([A-Za-z0-9_]{1,60})_settings_logo$/.exec(attr(node, "kjb-settings-id"))?.[1];
      if (logo) page.logos[logo] = { src: attr(node, "src").trim(), alt: clean(attr(node, "alt")) };
    } else if (tag === "form") {
      const formId = /\/forms\/(\d{1,20})\/form_submissions\/?$/.exec(attr(node, "action").split("?")[0])?.[1];
      if (formId) page.forms[formId] = formFields(node);
    }
    for (const child of node.childNodes ?? []) walk(child, nextBlock, nextSection);
  };

  walk(parse(html) as unknown as DomNode, null, null);
  return Object.keys(page.blocks).length > 0 || Object.keys(page.forms).length > 0 ? page : null;
}

/** The inputs a visitor fills in (a hidden one, a button and Kajabi's own spam trap are not fields). */
function formFields(form: DomNode): LiveField[] {
  const fields: LiveField[] = [];
  const visit = (node: DomNode) => {
    const tag = node.tagName;
    if (tag && SKIP.has(tag)) return;
    if (tag === "input" || tag === "textarea" || tag === "select") {
      const type = tag === "input" ? attr(node, "type").toLowerCase() || "text" : tag;
      const name = /^form_submission\[([a-z0-9_]{1,40})\]$/.exec(attr(node, "name"))?.[1];
      if (name && !["hidden", "submit", "button", "image"].includes(type) && !/display:\s*none/i.test(attr(node, "style"))) {
        fields.push({ name, placeholder: clean(attr(node, "placeholder")), type, required: node.attrs?.some((a) => a.name === "required") === true });
      }
    }
    for (const child of node.childNodes ?? []) visit(child);
  };
  visit(form);
  return fields;
}

/** An address as the page links to it, with Kajabi's own host dropped so `https://www.example.com/path` and `/path` compare equal. */
export function liveHref(href: string, siteHost: string): string {
  const value = href.trim();
  try {
    const url = new URL(value, `https://${siteHost}`);
    const bare = (h: string) => h.toLowerCase().replace(/^www\./, "");
    if (bare(url.hostname) === bare(siteHost)) {
      const path = url.pathname.replace(/\/+$/, "") || "/";
      return path === "/" && !url.search && url.hash ? url.hash : `${path}${url.search}${url.hash}`;
    }
    return url.href;
  } catch {
    return value;
  }
}
