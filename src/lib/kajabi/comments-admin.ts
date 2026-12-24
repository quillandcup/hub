/**
 * Reading lesson comments off Kajabi's ADMIN comments list (docs/product/COURSES.md, "Lesson comments", "The admin list
 * source"): the part of `courses:content --comments --comments-from admin` that needs no browser or database.
 * `extractAdminListInPage` and `extractThreadInPage` run inside the page and return plain data; everything else here is
 * pure: paging, the merge of the unread and read views, the reply parents and the Bronze rows.
 *
 * Facts this is written from (checked read-only by the maintainer against a real course; everything else is unverified):
 * the page is server-rendered, `by_product_id` filters to a course, the default view lists only UNREAD comments and
 * `filter=read` the others (so both are read and merged by comment id), 10 comments per page, and a page number past the
 * last repeats the last page. A comment is `li.toplevel-comment` or `li.reply-comment` with
 * `id="courseCommentListItem-<id>"`. A reply's parent is NOT read from the order of the list but from the reply's own
 * thread page (`/admin/comments/<reply id>`).
 *
 * Nothing here logs or returns text for display. Relative imports only (the script that calls this runs outside Next).
 */

import { normalizeBody, type ParsedComment } from "./comments-capture";
import { parseKajabiInstant } from "./progress-capture";

export type AdminFilter = "unread" | "read";

/** One comment as read from a list page, before anything is decided about it. */
export interface RawAdminComment {
  id: string;
  isReply: boolean;
  /** Kajabi's contact id of the author; null when the comment has no contact link. */
  contactId: string | null;
  /** The author link's text; when there is no contact link (an admin account wrote it), the header's plain-text name span; empty when there is neither. */
  authorName: string;
  lessonId: string | null;
  courseId: string | null;
  datetime: string | null;
  /** The paragraphs of the text, joined with a blank line; whitespace not yet collapsed. */
  body: string;
}

export interface RawAdminListPage {
  comments: RawAdminComment[];
  /** The page numbers the pagination links point at. */
  pageNumbers: number[];
}

export interface RawThread {
  /** The ids of the top-level comments shown in the thread, in order. */
  topLevelIds: string[];
  /** The id of the highlighted comment (the one asked for), or null. */
  highlightedId: string | null;
}

/**
 * Runs IN THE PAGE (passed to `page.evaluate`): it must stay self-contained, with no imports. Only reads. Text comes from
 * text nodes only, so markup is never kept.
 */
export function extractAdminListInPage(): RawAdminListPage {
  const items = Array.from(document.querySelectorAll("ul.kj-admin-comments-list li.toplevel-comment, ul.kj-admin-comments-list li.reply-comment"));
  const comments = items.flatMap((li) => {
    const m = /^courseCommentListItem-(\d+)$/.exec(li.getAttribute("id") ?? "");
    if (!m) return [];
    const hrefOf = (prefix: string, re: RegExp): string | null => {
      for (const a of Array.from(li.querySelectorAll(`a[href^="${prefix}"]`))) {
        const found = re.exec(a.getAttribute("href") ?? "");
        if (found) return found[1];
      }
      return null;
    };
    const contactLinks = Array.from(li.querySelectorAll('a[href^="/admin/contacts/"]'));
    const nameLink = contactLinks.find((a) => (a.textContent ?? "").trim() !== "");
    // A comment by an admin account (the course's instructor) has no contact link: its name is plain text, the first
    // `span.t-sage-body-small-semi` of the header `div.t-sage-body-small`.
    const nameSpan = nameLink ? null : li.querySelector("div.t-sage-body-small span.t-sage-body-small-semi");
    const paragraphs = Array.from(li.querySelectorAll("div.sage-type > p")).map((p) => {
      const parts: string[] = [];
      const walk = (node: Node): void => {
        if (node.nodeType === 3) parts.push((node as Text).data);
        else if (node.nodeType === 1) {
          if ((node as Element).tagName === "BR") parts.push("\n");
          else for (const c of Array.from(node.childNodes)) walk(c);
        }
      };
      walk(p);
      return parts.join("");
    });
    const time = li.querySelector("time");
    return [
      {
        id: m[1],
        isReply: li.classList.contains("reply-comment"),
        contactId: hrefOf("/admin/contacts/", /^\/admin\/contacts\/(\d+)/),
        authorName: nameLink ? (nameLink.textContent ?? "") : nameSpan ? (nameSpan.textContent ?? "") : "",
        lessonId: hrefOf("/admin/posts/", /^\/admin\/posts\/(\d+)\/edit/),
        courseId: hrefOf("/admin/products/", /^\/admin\/products\/(\d+)/),
        datetime: time ? time.getAttribute("datetime") : null,
        body: paragraphs.join("\n\n"),
      },
    ];
  });
  const pageNumbers: number[] = [];
  for (const a of Array.from(document.querySelectorAll("a.sage-pagination__page"))) {
    const href = a.getAttribute("href") ?? "";
    const q = /[?&]page=(\d+)/.exec(href);
    const n = q ? Number(q[1]) : Number((a.textContent ?? "").trim());
    if (Number.isInteger(n) && n > 0) pageNumbers.push(n);
  }
  return { comments, pageNumbers };
}

/** Runs IN THE PAGE: reads a thread page (`/admin/comments/<id>`). */
export function extractThreadInPage(): RawThread {
  const idOf = (li: Element | null): string | null => {
    const m = /^courseCommentListItem-(\d+)$/.exec(li?.getAttribute("id") ?? "");
    return m ? m[1] : null;
  };
  const list = document.querySelector("ul.kj-admin-comments-list--thread");
  const topLevelIds = list ? Array.from(list.querySelectorAll("li.toplevel-comment")).flatMap((li) => idOf(li) ?? []) : [];
  const mark = list?.querySelector(".kj-admin-comments-list__highlight") ?? null;
  const li = mark ? (mark.matches("li") ? mark : (mark.closest("li") ?? mark.querySelector("li"))) : null;
  return { topLevelIds, highlightedId: idOf(li) };
}

/** The site id out of the links of an admin page (`/admin/sites/<id>/...`): the most frequent one, null when there is none. */
export function siteIdFromHrefs(hrefs: readonly string[]): string | null {
  const counts = new Map<string, number>();
  for (const h of hrefs) {
    const m = /\/admin\/sites\/(\d+)(?:\/|\?|#|$)/.exec(h);
    if (m) counts.set(m[1], (counts.get(m[1]) ?? 0) + 1);
  }
  let best: string | null = null;
  for (const [id, n] of counts) if (best === null || n > (counts.get(best) ?? 0)) best = id;
  return best;
}

export function adminListUrl(origin: string, siteId: string, courseId: string, filter: AdminFilter, page: number): string {
  return `${origin}/admin/sites/${siteId}/comments?by_product_id=${courseId}&filter=${filter}&page=${page}`;
}

export function adminThreadUrl(origin: string, commentId: string): string {
  return `${origin}/admin/comments/${commentId}`;
}

export interface FilterRead {
  comments: Map<string, RawAdminComment>;
  pagesRead: number;
  /** True only when the loop ended because a page added nothing new (a repeat of the last page, or an empty page) and the pagination agrees. */
  complete: boolean;
  warnings: string[];
}

/**
 * Reads one filter's pages until a page adds no new comment id (a page past the last repeats the last page, so an empty page is
 * not the only end). Complete only when it ended that way, within `maxPages`, and no pagination link named a page the loop did
 * not reach (a total that fell short on a repeat).
 */
export async function collectFilter(read: (page: number) => Promise<RawAdminListPage>, filter: AdminFilter, maxPages = 300): Promise<FilterRead> {
  const comments = new Map<string, RawAdminComment>();
  const warnings: string[] = [];
  let lastWithNew = 0;
  let highestLinked = 0;
  let pagesRead = 0;
  let ended = false;
  for (let page = 1; page <= maxPages; page++) {
    const result = await read(page);
    pagesRead++;
    for (const n of result.pageNumbers) highestLinked = Math.max(highestLinked, n);
    let added = 0;
    for (const c of result.comments) {
      if (comments.has(c.id)) continue;
      comments.set(c.id, c);
      added++;
    }
    if (added === 0) {
      ended = true;
      break;
    }
    lastWithNew = page;
  }
  let complete = ended;
  if (!ended) warnings.push(`the ${filter} list was still adding comments after ${maxPages} pages: read as partial`);
  // An empty view may still link to its page 1: that is not a shortfall.
  if (ended && highestLinked > Math.max(lastWithNew, 1)) {
    complete = false;
    warnings.push(`the ${filter} list links to page ${highestLinked} but the pages gave new comments only up to page ${lastWithNew}: the total fell short, read as partial`);
  }
  return { comments, pagesRead, complete, warnings };
}

export interface MergedAdminRead {
  comments: RawAdminComment[];
  /** Comments listed in both views: counted once (the unread view's copy is kept). */
  inBoth: number;
  complete: boolean;
}

/** Joins the unread and read views by comment id: a comment seen in both is one. Complete only when both reads are. */
export function mergeFilterReads(unread: FilterRead, read: FilterRead): MergedAdminRead {
  const merged = new Map(unread.comments);
  let inBoth = 0;
  for (const [id, c] of read.comments) {
    if (merged.has(id)) inBoth++;
    else merged.set(id, c);
  }
  return { comments: [...merged.values()], inBoth, complete: unread.complete && read.complete };
}

/** The comment a thread page says is the reply's parent, or null when the page gives none (or does not show the reply). */
export function parentFromThread(thread: RawThread, replyId: string): { parentId: string | null; warning: string | null } {
  if (thread.topLevelIds.length === 0) return { parentId: null, warning: "the thread page showed no top-level comment" };
  const odd = thread.highlightedId !== null && thread.highlightedId !== replyId;
  const parentId = thread.topLevelIds[0];
  if (parentId === replyId) return { parentId: null, warning: "the thread page named the reply itself as top-level" };
  return { parentId, warning: odd ? "the thread page highlighted another comment than the reply asked for" : null };
}

export interface AdminLessonComment extends ParsedComment {
  lessonId: string;
  contactId: string | null;
}

/**
 * The rows for one course out of the merged read. `parents` maps a reply id to its parent id (from the thread pages). A comment
 * of another course, or with no lesson link, is not a row and is counted.
 */
export function toAdminRows(
  raw: readonly RawAdminComment[],
  courseId: string,
  parents: ReadonlyMap<string, string | null>,
  timeZone: string,
): { rows: AdminLessonComment[]; otherCourse: number; noLesson: number; noContact: number; noContactNamed: number; blank: number } {
  const rows: AdminLessonComment[] = [];
  let otherCourse = 0;
  let noLesson = 0;
  let noContact = 0;
  let noContactNamed = 0;
  let blank = 0;
  for (const c of raw) {
    if (c.courseId !== courseId) {
      otherCourse++;
      continue;
    }
    if (!c.lessonId) {
      noLesson++;
      continue;
    }
    const authorName = c.authorName.replace(/\s+/g, " ").trim();
    const body = normalizeBody(c.body);
    if (authorName === "" && body === "") {
      blank++;
      continue;
    }
    if (!c.contactId) {
      noContact++;
      if (authorName !== "") noContactNamed++;
    }
    rows.push({
      lessonId: c.lessonId,
      contactId: c.contactId,
      commentKey: c.id,
      parentCommentKey: c.isReply ? (parents.get(c.id) ?? null) : null,
      authorName,
      postedAt: parseKajabiInstant(c.datetime, timeZone),
      body,
    });
  }
  return { rows, otherCourse, noLesson, noContact, noContactNamed, blank };
}
