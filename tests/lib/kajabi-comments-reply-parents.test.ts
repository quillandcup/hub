// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { extractCommentsInPage, parseComments } from "@/lib/kajabi/comments-capture";

const TZ = "America/New_York";

/** One older-template comment (`div.row.comment`), in the shape seen live. */
const row = (o: { name: string; id: string; text?: string }) => `
<div class="row comment">
  <div class="col-xs-12"><div class="media"><div class="media-body">
    <h4 class="media-heading">${o.name} <span class="time"><time datetime="2026-07-04T19:15:00Z"></time></span></h4>
    <p class="mts" data-comment-body></p>
    ${o.text === undefined ? `<p>Text of ${o.id}</p>` : o.text ? `<p>${o.text}</p>` : ""}
    <a class="btn btn-comment-reply" href="/posts/9/comments/new?parent_comment=${o.id}">Reply</a>
  </div></div></div>
</div>`;

/**
 * The live older template: a `div.comment-listing` holds the comment and, beside it, the indented `div.comment-reply`
 * container with one listing per reply. `wrap` adds the extra wrapper div seen between a reply container and its listing.
 */
const listing = (o: { name: string; id: string; text?: string; replies?: string[]; wrap?: boolean }) => {
  const replies = (o.replies ?? []).join("\n");
  const box = replies ? `<div class="comment-reply mll mts">${o.wrap ? `<div>${replies}</div>` : replies}</div>` : "";
  return `<div class="comment-listing mbs">${row(o)}${box}</div>`;
};

/** The newer template, with nested replies. */
const newer = (o: { name: string; id: string; inner?: string }) => `
<div class="comment">
  <p class="comment__name">${o.name}</p>
  <div class="comment__body">Text of ${o.id}</div>
  <a class="comment__reply" href="/posts/9/comments/new?parent_comment=${o.id}">Reply</a>
  ${o.inner ?? ""}
</div>`;

const read = (html: string) => {
  document.body.innerHTML = `<h3>Comments 5</h3><div data-comments-list>${html}</div>`;
  return extractCommentsInPage();
};

const shape = (html: string) => {
  const { comments } = read(html);
  return parseComments(comments, "9", TZ);
};

const pairs = (html: string) => shape(html).comments.map((c) => [c.commentKey, c.parentCommentKey]);

beforeEach(() => {
  document.body.innerHTML = "";
});

describe("replies in the older template (a sibling div.comment-reply inside the parent's div.comment-listing)", () => {
  const live = () =>
    listing({
      name: "Ada Example",
      id: "11",
      replies: [listing({ name: "Bo Sample", id: "12" }), listing({ name: "Cy Demo", id: "13" })],
    }) + listing({ name: "Ada Example", id: "14", replies: [listing({ name: "Bo Sample", id: "15" })] });

  it("finds each reply's parent: 2 top-level comments, 3 replies, a parent always before its replies", () => {
    const { comments } = read(live());
    expect(comments.map((c) => c.parentIndex)).toEqual([null, 0, 0, null, 3]);
    expect(comments.map((c) => c.isReply)).toEqual([false, true, true, false, true]);
    const parsed = parseComments(comments, "9", TZ);
    expect(parsed.comments.map((c) => [c.commentKey, c.parentCommentKey])).toEqual([
      ["11", null],
      ["12", "11"],
      ["13", "11"],
      ["14", null],
      ["15", "14"],
    ]);
    expect(parsed.orphanReplies).toBe(0);
    expect(parsed.comments.filter((c) => c.parentCommentKey !== null)).toHaveLength(3);
  });

  it("is not thrown by an extra wrapper div between the reply container and its listings", () => {
    const html = listing({ name: "Ada Example", id: "21", wrap: true, replies: [listing({ name: "Bo Sample", id: "22" })] });
    expect(pairs(html)).toEqual([
      ["21", null],
      ["22", "21"],
    ]);
  });

  it("reads a reply to a reply by the same rule", () => {
    const html = listing({
      name: "Ada Example",
      id: "31",
      replies: [listing({ name: "Bo Sample", id: "32", replies: [listing({ name: "Cy Demo", id: "33" })] }), listing({ name: "Di Sample", id: "34" })],
    });
    const { comments } = read(html);
    expect(comments.map((c) => c.parentIndex)).toEqual([null, 0, 1, 0]);
    expect(pairs(html)).toEqual([
      ["31", null],
      ["32", "31"],
      ["33", "32"],
      ["34", "31"],
    ]);
  });

  it("links to the parent's final key when keys are hashed or repeated within the lesson", () => {
    // No reply link on the parent: its key is a hash. Two replies with the same id are made distinct, and each still points at the parent.
    const parentNoLink = row({ name: "Ada Example", id: "41" }).replace(/<a class="btn btn-comment-reply"[^>]*>Reply<\/a>/, "");
    const sameId = (name: string) => listing({ name, id: "42", text: "Same text" });
    const html = `<div class="comment-listing mbs">${parentNoLink}<div class="comment-reply mll mts">${sameId("Bo Sample")}${sameId("Bo Sample")}</div></div>`;
    const parsed = shape(html);
    expect(parsed.comments).toHaveLength(3);
    const [parent, r1, r2] = parsed.comments;
    expect(parent.commentKey).toMatch(/^h:/);
    expect(parent.parentCommentKey).toBeNull();
    expect(r1.parentCommentKey).toBe(parent.commentKey);
    expect(r2.parentCommentKey).toBe(parent.commentKey);
    expect(new Set([parent.commentKey, r1.commentKey, r2.commentKey]).size).toBe(3);
  });

  it("counts a reply whose parent cannot be found as an orphan and writes it top-level, never guessing", () => {
    // A reply container with no listing around it, and a listing that holds only a reply container.
    const lone = `<div class="comment-reply mll mts">${listing({ name: "Bo Sample", id: "51" })}</div>`;
    const headless = `<div class="comment-listing mbs"><div class="comment-reply mll mts">${listing({ name: "Cy Demo", id: "52" })}</div></div>`;
    const parsed = shape(lone + headless + listing({ name: "Ada Example", id: "53" }));
    expect(parsed.comments.map((c) => [c.commentKey, c.parentCommentKey])).toEqual([
      ["51", null],
      ["52", null],
      ["53", null],
    ]);
    expect(parsed.orphanReplies).toBe(2);
  });

  it("counts a reply whose parent was read blank (so not written) as an orphan", () => {
    const html = listing({ name: "", id: "61", text: "", replies: [listing({ name: "Bo Sample", id: "62" })] });
    const parsed = shape(html);
    expect(parsed.blank).toBe(1);
    expect(parsed.comments.map((c) => [c.commentKey, c.parentCommentKey])).toEqual([["62", null]]);
    expect(parsed.orphanReplies).toBe(1);
  });
});

describe("the newer template and mixed pages", () => {
  it("still nests a reply in its parent's div.comment, with no orphans", () => {
    const html = newer({ name: "Ada Example", id: "71", inner: newer({ name: "Bo Sample", id: "72" }) });
    const { comments } = read(html);
    expect(comments.map((c) => [c.parentIndex, c.isReply])).toEqual([
      [null, false],
      [0, true],
    ]);
    const parsed = parseComments(comments, "9", TZ);
    expect(parsed.comments.map((c) => [c.commentKey, c.parentCommentKey])).toEqual([
      ["71", null],
      ["72", "71"],
    ]);
    expect(parsed.orphanReplies).toBe(0);
  });

  it("reads a page mixing both templates, each with its own replies", () => {
    const html =
      newer({ name: "Ada Example", id: "81", inner: newer({ name: "Bo Sample", id: "82" }) }) +
      listing({ name: "Cy Demo", id: "83", replies: [listing({ name: "Di Sample", id: "84" })] });
    expect(pairs(html)).toEqual([
      ["81", null],
      ["82", "81"],
      ["83", null],
      ["84", "83"],
    ]);
  });

  it("counts a nested comment whose parent was blank as an orphan even without the reply flag (older data)", () => {
    const parsed = parseComments(
      [
        { index: 0, parentIndex: null, name: "", datetime: null, body: "", idCandidates: [] },
        { index: 1, parentIndex: 0, name: "Bo Sample", datetime: null, body: "Hi", idCandidates: [] },
      ],
      "9",
      TZ,
    );
    expect(parsed.orphanReplies).toBe(1);
    expect(parsed.comments[0].parentCommentKey).toBeNull();
  });
});
