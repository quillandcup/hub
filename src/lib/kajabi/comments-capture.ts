/**
 * Reading lesson comments off Kajabi's member lesson pages (docs/product/COURSES.md, "Lesson comments"): the part of
 * `courses:content --comments` that needs no browser or database. `extractCommentsInPage` runs inside the page
 * and returns plain data; `parseComments` turns that into Bronze rows; `parsePostsList` reads the lesson links
 * from the admin's posts list.
 *
 * Nothing here logs or returns text for display: comments hold members' names and words. Relative imports only
 * (the script that calls this runs outside Next).
 */

import { createHash } from "node:crypto";
import { parseKajabiInstant } from "./progress-capture";

/** Where a comment's key came from. "hash" means the page gave no usable id. */
export type KeySource = "reply-link" | "reply-container" | "data-comment" | "hash";

export interface RawKeyCandidate {
  source: Exclude<KeySource, "hash">;
  /** The query parameter's name for a reply link; empty otherwise. */
  name: string;
  value: string;
}

/** One `div.comment` as read in the page (replies included), in document order. */
export interface RawComment {
  index: number;
  /** The index of the comment this one is nested in, null for a top-level comment. */
  parentIndex: number | null;
  /** The comment sits where a reply sits (nested in a comment, or in a reply container) whether or not its parent was found. Absent in older data. */
  isReply?: boolean;
  name: string;
  datetime: string | null;
  /** Text with `\n` for line breaks and paragraph ends; whitespace not yet collapsed. */
  body: string;
  idCandidates: RawKeyCandidate[];
}

export interface PageComments {
  comments: RawComment[];
  /** The total the page shows next to its Comments heading ("Comments 52"), null when it shows none. */
  total: number | null;
  /** Controls still on the page that would show more comments or replies ("Show More", "View previous comments", "3 replies"): not pressed, or pressed and still there. */
  pendingControls: number;
  /** Frames on the page. Comments inside a frame are invisible to this read, so a lesson with frames and no comments is worth a look. */
  iframes: number;
}

/**
 * What a control that reveals more comments says: "Show More", "View previous comments", "Load more replies", "See all 12
 * comments", "3 replies", "View replies". Never "Reply", "Post Comment" or "Delete": nothing that writes matches. The same
 * pattern is written out inside `extractCommentsInPage` (which cannot import it); a test keeps the two in step.
 */
export const EXPANDER_PATTERN = /^(?:(?:show|view|load|see)\s+(?:more|previous|earlier|older|all|\d+)\b.{0,30}|(?:show|view)\s+(?:\d+\s+)?repl(?:y|ies)\b.{0,20}|\d+\s+(?:more\s+)?repl(?:y|ies))$/i;

export function isExpanderText(text: string): boolean {
  const t = text.replace(/\s+/g, " ").trim();
  return t.length > 0 && t.length <= 60 && EXPANDER_PATTERN.test(t);
}

/**
 * Runs IN THE PAGE (passed to `page.evaluate`): it must stay self-contained, with no imports and no names from
 * outside. tsx adds a `__name` helper to nested functions that the page lacks; the script defines it with an init
 * script (see `describeDomShape` in probe.ts). Only reads: it never clicks, types or submits anything. Text comes
 * from text nodes only, so markup in a body is never kept.
 *
 * Kajabi's lesson pages come in two comment templates, both read here (docs/product/COURSES.md, "Reading the capture's
 * summary"). One: `p.comment__name` (author), `div.comment__body` (text), `a.comment__reply` (reply link). Two (seen on
 * a course of about 650 older lessons): the container is `div.row.comment`, the author is the direct text of
 * `h4.media-heading` (its `span.time` holds the date, not the name), the text is the non-empty `p` children of
 * `div.media-body` (the empty `p[data-comment-body]` marker is skipped), and the reply link is `a.btn-comment-reply`,
 * whose `parent_comment` value is this comment's own id, read exactly like the other template's reply link. A reply
 * is nested in its parent's `div.comment` (newer template), or, in the older template as seen live, sits in a
 * `div.comment-reply` beside its parent inside the parent's `div.comment-listing`; deeper nesting is read by the same
 * rule and has NOT been seen on the live site (unverified).
 */
export function extractCommentsInPage(): PageComments {
  const own = (c: Element, selector: string): Element | null =>
    Array.from(c.querySelectorAll(selector)).find((e) => e.closest("div.comment") === c) ?? null;

  const blocks = new Set(["P", "DIV", "LI", "BLOCKQUOTE", "UL", "OL"]);
  const textOf = (node: Node, out: string[]): void => {
    if (node.nodeType === 3) {
      out.push((node as Text).data);
      return;
    }
    if (node.nodeType !== 1) return;
    const tag = (node as Element).tagName;
    if (tag === "BR") {
      out.push("\n");
      return;
    }
    const block = blocks.has(tag);
    if (block) out.push("\n");
    for (const child of Array.from(node.childNodes)) textOf(child, out);
    if (block) out.push("\n");
  };

  const elements = Array.from(document.querySelectorAll("div.comment"));
  const comments: RawComment[] = elements.map((el, index) => {
    // The newer template nests a reply in its parent's `div.comment`. The older one does not: a reply sits in a
    // `div.comment-reply` that is a sibling of its parent comment, inside the parent's `div.comment-listing`.
    const nestedParent = el.parentElement ? el.parentElement.closest("div.comment") : null;
    const replyBox = nestedParent ? null : el.closest("div.comment-reply");
    let listingParent: Element | null = null;
    if (replyBox && replyBox.parentElement) {
      const listing = replyBox.parentElement.closest("div.comment-listing");
      if (listing) {
        listingParent =
          Array.from(listing.querySelectorAll("div.comment")).find((c) => {
            if (c === el || c.closest("div.comment-listing") !== listing) return false;
            const box = c.closest("div.comment-reply");
            return box === null || !listing.contains(box);
          }) ?? null;
      }
    }
    const parentEl = nestedParent ?? listingParent;
    const idCandidates: RawKeyCandidate[] = [];

    const reply = own(el, "a.comment__reply") ?? own(el, "a.btn-comment-reply");
    const href = reply ? reply.getAttribute("href") : null;
    if (href) {
      try {
        for (const [name, value] of new URL(href, "https://page.invalid").searchParams) {
          if (/^\d+$/.test(value)) idCandidates.push({ source: "reply-link", name, value });
        }
      } catch {
        // an address that does not parse carries no id
      }
    }
    const container = own(el, "div[data-comment-reply]");
    const containerId = container ? container.getAttribute("id") : null;
    const fromContainer = containerId ? /(\d+)$/.exec(containerId) : null;
    if (fromContainer) idCandidates.push({ source: "reply-container", name: "", value: fromContainer[1] });
    const attr = el.getAttribute("data-comment");
    if (attr && /^\d+$/.test(attr.trim())) idCandidates.push({ source: "data-comment", name: "", value: attr.trim() });

    const nameEl = own(el, "p.comment__name");
    const headingEl = nameEl ? null : own(el, "h4.media-heading");
    const headingName = headingEl
      ? Array.from(headingEl.childNodes)
          .filter((n) => n.nodeType === 3)
          .map((n) => (n as Text).data)
          .join("")
      : "";
    const timeEl = own(el, "p.comment__date time") ?? own(el, "time");
    const bodyEl = own(el, "div.comment__body");
    const body: string[] = [];
    if (bodyEl) {
      textOf(bodyEl, body);
    } else {
      // The second template: the comment's own paragraphs, one per line; the empty marker and empty paragraphs are skipped.
      for (const p of Array.from(el.querySelectorAll("div.media-body > p")).filter((e) => e.closest("div.comment") === el)) {
        const text: string[] = [];
        textOf(p, text);
        if (text.join("").trim() !== "") body.push(text.join("").trim(), "\n");
      }
    }
    return {
      index,
      parentIndex: parentEl ? elements.indexOf(parentEl) : null,
      isReply: nestedParent !== null || replyBox !== null,
      name: nameEl ? (nameEl.textContent ?? "") : headingName,
      datetime: timeEl ? timeEl.getAttribute("datetime") : null,
      body: body.join(""),
      idCandidates,
    };
  });

  // Controls that would reveal more: the Show More button and anything reading like "View previous comments" or "3 replies".
  const expander = /^(?:(?:show|view|load|see)\s+(?:more|previous|earlier|older|all|\d+)\b.{0,30}|(?:show|view)\s+(?:\d+\s+)?repl(?:y|ies)\b.{0,20}|\d+\s+(?:more\s+)?repl(?:y|ies))$/i;
  let pendingControls = 0;
  for (const el of Array.from(document.querySelectorAll("a, button"))) {
    const text = (el.textContent ?? "").replace(/\s+/g, " ").trim();
    if (el.matches("a.btn--more") || (text.length > 0 && text.length <= 60 && expander.test(text))) pendingControls++;
  }

  // The page's own total, when it prints one: a short heading-like element reading "Comments 52", "52 Comments" or "Comments (52)".
  let total: number | null = null;
  for (const el of Array.from(document.querySelectorAll("h1, h2, h3, h4, h5, h6, [class*='comments'], [class*='Comments']"))) {
    if (el.closest("div.comment")) continue;
    const text = (el.textContent ?? "").replace(/\s+/g, " ").trim();
    if (text.length > 30) continue;
    const m = /^comments?\s*\(?(\d+)\)?$/i.exec(text) ?? /^(\d+)\s+comments?$/i.exec(text);
    if (m) {
      total = Number(m[1]);
      break;
    }
  }
  return { comments, total, pendingControls, iframes: document.querySelectorAll("iframe").length };
}

/** Whitespace collapsed per line, blank lines reduced to one, no leading or trailing blanks. Newlines are kept. */
export function normalizeBody(raw: string): string {
  return raw
    .replace(/\r\n?/g, "\n")
    .replace(/ /g, " ")
    .split("\n")
    .map((line) => line.replace(/[ \t\f\v]+/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export interface ParsedComment {
  commentKey: string;
  parentCommentKey: string | null;
  authorName: string;
  postedAt: string | null;
  body: string;
}

export interface ParsedComments {
  /** Comments to write: never one with no author and no text. */
  comments: ParsedComment[];
  /** Comments read with no author and no text: not rows (a page template this read does not know gives these). */
  blank: number;
  /** Comments kept that have an author but no text (an image-only comment, say), or text but no author. */
  partial: number;
  /** How the keys were found, in counts. */
  keySources: Record<KeySource, number>;
  /** Comments whose page id repeated within the lesson (hashed instead) or whose hash repeated (suffixed). */
  duplicateKeys: number;
  /** Written comments that sit where a reply sits but whose parent was not found or not written (blank): stored top-level, never guessed. */
  orphanReplies: number;
}

function pageId(candidates: RawKeyCandidate[]): { key: string; source: Exclude<KeySource, "hash"> } | null {
  const link = candidates.find((c) => c.source === "reply-link" && /(parent|comment)/i.test(c.name));
  if (link) return { key: link.value, source: "reply-link" };
  const container = candidates.find((c) => c.source === "reply-container");
  if (container) return { key: container.value, source: "reply-container" };
  const attr = candidates.find((c) => c.source === "data-comment");
  return attr ? { key: attr.value, source: "data-comment" } : null;
}

/** A comment with no author and no text once whitespace is collapsed: it is not a row. */
export function isBlankComment(c: Pick<RawComment, "name" | "body">): boolean {
  return c.name.replace(/\s+/g, " ").trim() === "" && normalizeBody(c.body) === "";
}

/** How many of the comments read have neither an author nor a text. */
export function countBlankComments(raw: readonly Pick<RawComment, "name" | "body">[]): number {
  return raw.filter(isBlankComment).length;
}

/**
 * Turns what the page returned into Bronze rows for one lesson. The key is the comment's Kajabi id when the page
 * carries one (in the reply link's query, then the reply container's id, then the `data-comment` value), else a
 * hash of lesson, author name, `datetime` and text. `datetime` is read as an instant (a bare date as noon in
 * `timeZone`); the body's whitespace is collapsed per line.
 */
export function parseComments(raw: readonly RawComment[], lessonKajabiId: string, timeZone: string): ParsedComments {
  const keySources: Record<KeySource, number> = { "reply-link": 0, "reply-container": 0, "data-comment": 0, hash: 0 };
  const used = new Map<string, number>();
  let duplicateKeys = 0;
  let orphanReplies = 0;
  const keyByIndex = new Map<number, string>();
  const comments: ParsedComment[] = [];

  // An id that two comments of the lesson carry is not a comment's own id (a reply link that names the thread, say): using
  // it would make the second comment overwrite the first. Such ids are dropped for every comment that carries them, so
  // each falls back to its content hash and the keys do not depend on the order the page lists them in.
  const ids = raw.map((c) => (isBlankComment(c) ? null : pageId(c.idCandidates)));
  let blank = 0;
  let partial = 0;
  const idCount = new Map<string, number>();
  for (const f of ids) if (f) idCount.set(f.key, (idCount.get(f.key) ?? 0) + 1);

  raw.forEach((c, i) => {
    const name = c.name.replace(/\s+/g, " ").trim();
    const body = normalizeBody(c.body);
    if (name === "" && body === "") {
      blank++;
      return;
    }
    if (name === "" || body === "") partial++;
    const candidate = ids[i];
    const found = candidate && idCount.get(candidate.key) === 1 ? candidate : null;
    if (candidate && !found) duplicateKeys++;
    let key: string;
    if (found) {
      key = found.key;
      keySources[found.source]++;
    } else {
      key = `h:${createHash("sha256").update([lessonKajabiId, name, c.datetime ?? "", body].join("\u0000")).digest("hex").slice(0, 32)}`;
      keySources.hash++;
    }
    const seen = (used.get(key) ?? 0) + 1;
    used.set(key, seen);
    if (seen > 1) {
      duplicateKeys++;
      key = `${key}~${seen}`;
    }
    keyByIndex.set(c.index, key);
    const parentCommentKey = c.parentIndex === null ? null : (keyByIndex.get(c.parentIndex) ?? null);
    if (parentCommentKey === null && (c.isReply === true || c.parentIndex !== null)) orphanReplies++;
    comments.push({
      commentKey: key,
      parentCommentKey,
      authorName: name,
      postedAt: parseKajabiInstant(c.datetime, timeZone),
      body,
    });
  });
  return { comments, blank, partial, keySources, duplicateKeys, orphanReplies };
}

export interface PostLink {
  lessonKajabiId: string;
  url: string;
}

/**
 * The lessons and their "view comments" links from the admin's `GET /api/admin/products/{id}/posts` response
 * (`data[].attributes.urls.viewCommentsUrl`). `paged` is true when the response points at a next page, which this
 * capture does not follow. Posts without a link are counted, not listed.
 */
export function parsePostsList(json: unknown): { lessons: PostLink[]; withoutLink: number; paged: boolean; declaredTotal: number | null } {
  const root = (json && typeof json === "object" ? json : {}) as {
    data?: unknown;
    links?: { next?: unknown };
    meta?: { next_page?: unknown; total?: unknown; total_count?: unknown; total_posts?: unknown };
  };
  const data = Array.isArray(root.data) ? root.data : [];
  const lessons: PostLink[] = [];
  const seen = new Set<string>();
  let withoutLink = 0;
  for (const item of data) {
    const post = item as { id?: unknown; attributes?: { urls?: { viewCommentsUrl?: unknown } } };
    const id = typeof post.id === "number" ? String(post.id) : typeof post.id === "string" ? post.id : null;
    const url = post.attributes?.urls?.viewCommentsUrl;
    if (id === null || seen.has(id)) continue;
    seen.add(id);
    if (typeof url !== "string" || url.trim() === "") {
      withoutLink++;
      continue;
    }
    lessons.push({ lessonKajabiId: id, url: url.trim() });
  }
  const declared = [root.meta?.total, root.meta?.total_count, root.meta?.total_posts].find((n) => typeof n === "number" && Number.isFinite(n));
  return {
    lessons,
    withoutLink,
    paged: Boolean(root.links?.next) || Boolean(root.meta?.next_page),
    declaredTotal: typeof declared === "number" ? declared : null,
  };
}

/**
 * The address of the posts list's next page, when the response points at one (`links.next` as an address, or
 * `meta.next_page` as a page number, applied to `current` as its `page` parameter). Null when there is none. Defensive:
 * the live response has not been seen in this repo, so both shapes a JSON API commonly uses are accepted.
 */
export function nextPostsPageUrl(json: unknown, current: string): string | null {
  const root = (json && typeof json === "object" ? json : {}) as { links?: { next?: unknown }; meta?: { next_page?: unknown } };
  const next = root.links?.next;
  if (typeof next === "string" && next.trim() !== "") {
    try {
      return new URL(next.trim(), current).toString();
    } catch {
      return null;
    }
  }
  const page = root.meta?.next_page;
  if (typeof page === "number" || (typeof page === "string" && /^\d+$/.test(page))) {
    try {
      const url = new URL(current);
      url.searchParams.set("page", String(page));
      return url.toString();
    } catch {
      return null;
    }
  }
  return null;
}

/** Joins the lessons of several pages of the posts list, a lesson listed twice counted once. */
export function mergePostLessons(pages: readonly PostLink[][]): PostLink[] {
  const seen = new Set<string>();
  const out: PostLink[] = [];
  for (const l of pages.flat()) {
    if (seen.has(l.lessonKajabiId)) continue;
    seen.add(l.lessonKajabiId);
    out.push(l);
  }
  return out;
}
