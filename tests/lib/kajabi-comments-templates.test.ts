// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { countBlankComments, extractCommentsInPage, parseComments } from "@/lib/kajabi/comments-capture";

const TZ = "America/New_York";

/** The first template: p.comment__name, div.comment__body, a.comment__reply. `inner` holds nested replies. */
const first = (o: { name: string; body: string; id: string; inner?: string }) => `
<div class="comment" id="comment-${o.id}">
  <p class="comment__name">${o.name}</p>
  <p class="comment__date"><time datetime="2026-06-27T14:30:00Z"></time></p>
  <div class="comment__body">${o.body}</div>
  <a class="comment__reply" href="/posts/9/comments/new?parent_comment=${o.id}">Reply</a>
  ${o.inner ?? ""}
</div>`;

/** The second template (older lessons), in the shape seen on the live site. `paragraphs` are the p elements after the empty marker. */
const second = (o: { name: string; id: string; paragraphs?: string[]; inner?: string; time?: string }) => `
<div class="row comment">
  <div class="col-xs-12"><div class="media">
    <div class="media-left"><img class="media-object img-circle"></div>
    <div class="media-body">
      <h4 class="media-heading">${o.name} <span class="time"><time datetime="${o.time ?? "2026-07-04T19:15:00Z"}" data-local="time-ago" title="July 4, 2026 at 2:15 PM CDT"></time></span></h4>
      <p class="mts" data-comment-body></p>
      ${(o.paragraphs ?? []).map((p) => `<p>${p}</p>`).join("\n")}
      <p></p>
      <div class="btn-group-sm mts"><a kjb-settings-id="language_comment_reply" class="btn btn-comment-reply" data-remote="true" href="/posts/9/comments/new?parent_comment=${o.id}">Reply</a></div>
      ${o.inner ?? ""}
    </div>
  </div></div>
</div>`;

const read = (html: string) => {
  document.body.innerHTML = `<h3>Comments 2</h3><div data-comments-list>${html}</div>`;
  return extractCommentsInPage();
};

beforeEach(() => {
  document.body.innerHTML = "";
});

describe("extractCommentsInPage, second template", () => {
  it("reads author (heading text only, not the time), body paragraphs, time and the reply link's id", () => {
    const { comments } = read(second({ name: "Ada Example", id: "501", paragraphs: ["First line<br>second line", "Another paragraph with <b>bold</b> markup"] }));
    expect(comments).toHaveLength(1);
    expect(comments[0].name.trim()).toBe("Ada Example");
    expect(comments[0].datetime).toBe("2026-07-04T19:15:00Z");
    expect(comments[0].body).not.toContain("<b>");
    expect(comments[0].idCandidates).toEqual([{ source: "reply-link", name: "parent_comment", value: "501" }]);

    const parsed = parseComments(comments, "9", TZ);
    expect(parsed.comments[0]).toMatchObject({
      commentKey: "501",
      authorName: "Ada Example",
      body: "First line\nsecond line\nAnother paragraph with bold markup",
      postedAt: "2026-07-04T19:15:00.000Z",
    });
    expect(parsed.keySources).toMatchObject({ "reply-link": 1, hash: 0 });
    expect(parsed.blank).toBe(0);
  });

  it("reads a reply nested in its parent's media-body, with its own author, text and id (nesting is unverified on the live site)", () => {
    const inner = second({ name: "Bo Sample", id: "502", paragraphs: ["Reply text"] });
    const { comments } = read(second({ name: "Ada Example", id: "501", paragraphs: ["Parent text"], inner }));
    expect(comments).toHaveLength(2);
    expect(comments.map((c) => c.parentIndex)).toEqual([null, 0]);
    const parsed = parseComments(comments, "9", TZ);
    expect(parsed.comments.map((c) => [c.commentKey, c.authorName, c.body, c.parentCommentKey])).toEqual([
      ["501", "Ada Example", "Parent text", null],
      ["502", "Bo Sample", "Reply text", "501"],
    ]);
  });

  it("reads no text from a comment with only the empty marker and empty paragraphs, and flags it blank when it has no author either", () => {
    const { comments } = read(second({ name: "", id: "503" }));
    const parsed = parseComments(comments, "9", TZ);
    expect(parsed.comments).toEqual([]);
    expect(parsed.blank).toBe(1);
    expect(countBlankComments(comments)).toBe(1);
  });

  it("keeps an author with no text (an image-only comment) as a row, counted as partial", () => {
    const { comments } = read(second({ name: "Ada Example", id: "504" }));
    const parsed = parseComments(comments, "9", TZ);
    expect(parsed.comments).toHaveLength(1);
    expect(parsed.comments[0]).toMatchObject({ authorName: "Ada Example", body: "" });
    expect(parsed.partial).toBe(1);
    expect(parsed.blank).toBe(0);
  });
});

describe("extractCommentsInPage, first template and mixed pages", () => {
  it("still reads the first template unchanged, with a nested reply", () => {
    const inner = first({ name: "Bo Sample", body: "Reply text", id: "602" });
    const { comments } = read(first({ name: "Ada Example", body: "Parent <i>text</i>", id: "601", inner }));
    const parsed = parseComments(comments, "9", TZ);
    expect(parsed.comments.map((c) => [c.commentKey, c.authorName, c.body, c.parentCommentKey])).toEqual([
      ["601", "Ada Example", "Parent text", null],
      ["602", "Bo Sample", "Reply text", "601"],
    ]);
    expect(parsed.keySources["reply-link"]).toBe(2);
  });

  it("reads a page that mixes both templates", () => {
    const { comments } = read(first({ name: "Ada Example", body: "Old one", id: "701" }) + second({ name: "Cy Demo", id: "702", paragraphs: ["Second one"] }));
    const parsed = parseComments(comments, "9", TZ);
    expect(parsed.comments.map((c) => [c.commentKey, c.authorName, c.body])).toEqual([
      ["701", "Ada Example", "Old one"],
      ["702", "Cy Demo", "Second one"],
    ]);
    expect(parsed.blank).toBe(0);
  });

  it("reads a first-template comment's body with markup removed", () => {
    const { comments } = read(first({ name: "Ada Example", body: "<p>One</p><p>Two<br>three</p>", id: "801" }));
    expect(parseComments(comments, "9", TZ).comments[0].body).toBe("One\n\nTwo\nthree");
  });
});
