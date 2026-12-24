// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import {
  adminListUrl,
  adminThreadUrl,
  collectFilter,
  extractAdminListInPage,
  extractThreadInPage,
  mergeFilterReads,
  parentFromThread,
  siteIdFromHrefs,
  toAdminRows,
  type RawAdminComment,
  type RawAdminListPage,
} from "@/lib/kajabi/comments-admin";
import { sameCommentText } from "@/lib/kajabi/comments-admin-run";

const TZ = "America/New_York";

/** One list item in the shape of Kajabi's admin comments list (fake ids and names). */
const item = (o: { id: string; reply?: boolean; contact?: string | null; name?: string; lesson?: string; course?: string; time?: string; paragraphs?: string[]; highlight?: boolean; adminName?: string }) => `
<li class="${o.reply ? "reply-comment" : "toplevel-comment"}${o.highlight ? " kj-admin-comments-list__highlight" : ""}" id="courseCommentListItem-${o.id}">
  ${o.adminName === undefined ? "" : `<div class="t-sage-body-small"><span class="t-sage--color-grey-900 t-sage-body-small-semi">${o.adminName}</span> <span class="t-sage--color-grey-600">on</span> <span class="t-sage-body-small-semi">"Lesson title"</span> <span class="t-sage--color-grey-600">from course</span></div>`}
  ${o.contact === null ? "" : `<a href="/admin/contacts/${o.contact ?? "9001"}"><img alt=""></a><a href="/admin/contacts/${o.contact ?? "9001"}?tab=x">${o.name ?? "Ada Example"}</a>`}
  <a href="/admin/posts/${o.lesson ?? "7001"}/edit">Lesson title</a>
  <a href="/admin/products/${o.course ?? "5001"}">Course title</a>
  <time datetime="${o.time ?? "2026-06-27T14:30:00Z"}">Jun 27</time>
  <div class="sage-type">${(o.paragraphs ?? ["Hello there"]).map((p) => `<p>${p}</p>`).join("")}</div>
  <a href="/admin/comments/${o.id}">Open</a>
  <a href="/admin/comments/${o.id}/new_reply">Reply</a>
</li>`;

const listPage = (items: string[], pages: number[] = [1, 2]) =>
  `<ul class="kj-admin-comments-list">${items.join("")}</ul><nav>${pages.map((n) => `<a class="sage-pagination__page" href="?page=${n}">${n}</a>`).join("")}</nav>`;

beforeEach(() => {
  document.body.innerHTML = "";
});

describe("extractAdminListInPage", () => {
  it("reads ids, kind, contact, author, lesson, course, time and paragraphs, and the pagination", () => {
    document.body.innerHTML = listPage([
      item({ id: "101", paragraphs: ["First paragraph", "Second &amp; last"] }),
      item({ id: "102", reply: true, contact: "9002", name: "Bea Example", lesson: "7002" }),
    ]);

    const page = extractAdminListInPage();

    expect(page.pageNumbers).toEqual([1, 2]);
    expect(page.comments).toEqual([
      { id: "101", isReply: false, contactId: "9001", authorName: "Ada Example", lessonId: "7001", courseId: "5001", datetime: "2026-06-27T14:30:00Z", body: "First paragraph\n\nSecond & last" },
      { id: "102", isReply: true, contactId: "9002", authorName: "Bea Example", lessonId: "7002", courseId: "5001", datetime: "2026-06-27T14:30:00Z", body: "Hello there" },
    ]);
  });

  it("reads the plain-text name span of the header when an admin account wrote it (no contact link), and no contact id", () => {
    document.body.innerHTML = listPage([item({ id: "104", reply: true, contact: null, adminName: "Ada  Example (Admin)" })]);

    expect(extractAdminListInPage().comments[0]).toMatchObject({ id: "104", isReply: true, contactId: null, authorName: "Ada  Example (Admin)" });
  });

  it("keeps the contact link's name when there is one, even if the header has a name span too", () => {
    document.body.innerHTML = listPage([item({ id: "105", contact: "9003", name: "Bea Example", adminName: "Someone Else" })]);

    expect(extractAdminListInPage().comments[0]).toMatchObject({ contactId: "9003", authorName: "Bea Example" });
  });

  it("reads a comment with no contact link and no name span as an unknown author, never a guess", () => {
    document.body.innerHTML = listPage([item({ id: "103", contact: null })]);

    expect(extractAdminListInPage().comments[0]).toMatchObject({ id: "103", contactId: null, authorName: "" });
  });

  it("ignores list items without a comment id and pages with none", () => {
    document.body.innerHTML = `<ul class="kj-admin-comments-list"><li class="toplevel-comment" id="other-1">x</li></ul>`;

    expect(extractAdminListInPage()).toEqual({ comments: [], pageNumbers: [] });
  });
});

describe("extractThreadInPage and parentFromThread", () => {
  it("reads the top-level comment and the highlighted reply of a thread page", () => {
    document.body.innerHTML = `<ul class="kj-admin-comments-list--thread">${item({ id: "100" })}${item({ id: "104", reply: true, highlight: true })}</ul>`;

    const thread = extractThreadInPage();

    expect(thread).toEqual({ topLevelIds: ["100"], highlightedId: "104" });
    expect(parentFromThread(thread, "104")).toEqual({ parentId: "100", warning: null });
  });

  it("warns when the page shows no top-level comment, or highlights another comment", () => {
    expect(parentFromThread({ topLevelIds: [], highlightedId: null }, "104")).toMatchObject({ parentId: null, warning: expect.stringContaining("no top-level") });
    expect(parentFromThread({ topLevelIds: ["100"], highlightedId: "999" }, "104")).toMatchObject({ parentId: "100", warning: expect.stringContaining("another comment") });
    expect(parentFromThread({ topLevelIds: ["104"], highlightedId: "104" }, "104").parentId).toBeNull();
  });

  it("reads an empty page as no top-level comment", () => {
    document.body.innerHTML = "<p>nothing</p>";

    expect(extractThreadInPage()).toEqual({ topLevelIds: [], highlightedId: null });
  });
});

describe("siteIdFromHrefs and the urls", () => {
  it("takes the most common site id of the admin links, and null when there is none", () => {
    expect(siteIdFromHrefs(["/admin/sites/111/comments", "/admin/sites/111/pages", "/admin/sites/222/x", "/other"])).toBe("111");
    expect(siteIdFromHrefs(["/admin/products/5"])).toBeNull();
  });

  it("builds the list and thread addresses", () => {
    expect(adminListUrl("https://app.example.test", "111", "5001", "read", 3)).toBe("https://app.example.test/admin/sites/111/comments?by_product_id=5001&filter=read&page=3");
    expect(adminThreadUrl("https://app.example.test", "104")).toBe("https://app.example.test/admin/comments/104");
  });
});

const raw = (id: string, over: Partial<RawAdminComment> = {}): RawAdminComment => ({
  id,
  isReply: false,
  contactId: "9001",
  authorName: "Ada Example",
  lessonId: "7001",
  courseId: "5001",
  datetime: "2026-06-27T14:30:00Z",
  body: `Text ${id}`,
  ...over,
});

/** A list of `ids` served 10 per page, a page past the last repeating the last page (as Kajabi does). */
const served = (ids: string[], size = 10, pageLinks?: number[]) => {
  const last = Math.max(1, Math.ceil(ids.length / size));
  const requested: number[] = [];
  const read = async (page: number): Promise<RawAdminListPage> => {
    requested.push(page);
    const shown = Math.min(page, last);
    return {
      comments: ids.slice((shown - 1) * size, shown * size).map((id) => raw(id)),
      pageNumbers: pageLinks ?? Array.from({ length: last }, (_, i) => i + 1),
    };
  };
  return { read, requested };
};

describe("collectFilter", () => {
  it("stops when a page adds no new comment id: a page past the last repeats the last one", async () => {
    const s = served(Array.from({ length: 25 }, (_, i) => String(100 + i)));

    const result = await collectFilter(s.read, "unread");

    expect(result.comments.size).toBe(25);
    expect(s.requested).toEqual([1, 2, 3, 4]);
    expect(result).toMatchObject({ pagesRead: 4, complete: true, warnings: [] });
  });

  it("ends at an empty first page with nothing listed", async () => {
    const result = await collectFilter(async () => ({ comments: [], pageNumbers: [] }), "read");

    expect(result).toMatchObject({ pagesRead: 1, complete: true });
    expect(result.comments.size).toBe(0);
  });

  it("treats an empty view that still links to its page 1 as complete", async () => {
    const result = await collectFilter(async () => ({ comments: [], pageNumbers: [1] }), "unread");

    expect(result).toMatchObject({ complete: true, warnings: [] });
  });

  it("is not complete when the pagination named a page the loop never got new comments from (a total that fell short on a repeat)", async () => {
    const s = served(Array.from({ length: 12 }, (_, i) => String(100 + i)), 10, [1, 2, 3]);

    const result = await collectFilter(s.read, "unread");

    expect(result.comments.size).toBe(12);
    expect(result.complete).toBe(false);
    expect(result.warnings.join(" ")).toContain("fell short");
  });

  it("is not complete when the page cap is reached", async () => {
    const result = await collectFilter(async (page) => ({ comments: [raw(`c${page}`)], pageNumbers: [] }), "unread", 3);

    expect(result.complete).toBe(false);
    expect(result.pagesRead).toBe(3);
    expect(result.warnings.join(" ")).toContain("partial");
  });
});

describe("mergeFilterReads", () => {
  it("merges the unread and read views by comment id, a comment in both counted once, and is complete only when both reads are", async () => {
    const unread = await collectFilter(served(["1", "2", "3"]).read, "unread");
    const read = await collectFilter(served(["3", "4"]).read, "read");

    const merged = mergeFilterReads(unread, read);

    expect(merged.comments.map((c) => c.id).sort()).toEqual(["1", "2", "3", "4"]);
    expect(merged).toMatchObject({ inBoth: 1, complete: true });
    expect(mergeFilterReads(unread, { ...read, complete: false }).complete).toBe(false);
  });
});

describe("toAdminRows", () => {
  it("makes rows with the contact id and lesson, the parent from the thread map, an instant, and counts what it leaves out", () => {
    const comments = [
      raw("1", { body: "  Line one \n\n\n\nLine two " }),
      raw("2", { isReply: true, contactId: null, authorName: "", body: "A reply" }),
      raw("3", { courseId: "5999" }),
      raw("4", { lessonId: null }),
      raw("5", { authorName: "", body: "" }),
      raw("6", { contactId: null, authorName: "  Sam   Staff " }),
    ];

    const out = toAdminRows(comments, "5001", new Map([["2", "1"]]), TZ);

    expect(out).toMatchObject({ otherCourse: 1, noLesson: 1, noContact: 2, noContactNamed: 1, blank: 1 });
    expect(out.rows).toEqual([
      { lessonId: "7001", contactId: "9001", commentKey: "1", parentCommentKey: null, authorName: "Ada Example", postedAt: "2026-06-27T14:30:00.000Z", body: "Line one\n\nLine two" },
      { lessonId: "7001", contactId: null, commentKey: "2", parentCommentKey: "1", authorName: "", postedAt: "2026-06-27T14:30:00.000Z", body: "A reply" },
      { lessonId: "7001", contactId: null, commentKey: "6", parentCommentKey: null, authorName: "Sam Staff", postedAt: "2026-06-27T14:30:00.000Z", body: "Text 6" },
    ]);
  });

  it("gives a reply with no parent read a null parent", () => {
    expect(toAdminRows([raw("2", { isReply: true })], "5001", new Map(), TZ).rows[0].parentCommentKey).toBeNull();
  });
});

describe("sameCommentText", () => {
  it("is the same words despite spacing and case, or when one holds the other, and not when they differ", () => {
    expect(sameCommentText("Hello  there\nfriend", "hello there friend")).toBe(true);
    expect(sameCommentText("Hello there friend", "Hello there")).toBe(true);
    expect(sameCommentText("Hello there", "Something else entirely")).toBe(false);
  });
});
