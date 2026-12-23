import { beforeEach, describe, expect, it, vi } from "vitest";
import type { LessonRead } from "@/lib/kajabi/comments-run";
import { commentsRunFailed, runCommentsCapture } from "@/lib/kajabi/comments-run";
import { formatCommentsTotals } from "@/lib/kajabi/capture-totals";
import type { PageComments, RawComment } from "@/lib/kajabi/comments-capture";

type Stored = { course_kajabi_id: string; comment_key: string; parent_comment_key: string | null; author_name: string; posted_at: string | null; body: string; deleted_at: string | null };
const state = vi.hoisted(() => ({
  stored: new Map<string, unknown[]>(),
  upserts: [] as unknown[][],
  softDeletes: [] as { lesson: string; keys: string[] }[],
}));

vi.mock("@/lib/data/kajabi-courses", () => ({
  SupabaseKajabiCourseRepository: class {
    async liveQuizzes() {
      return [];
    }
    async lessonComments(lesson: string) {
      return state.stored.get(lesson) ?? [];
    }
    async upsertLessonComments(rows: unknown[]) {
      state.upserts.push(rows);
    }
    async softDeleteLessonComments(lesson: string, keys: string[]) {
      state.softDeletes.push({ lesson, keys });
    }
  },
}));
vi.mock("@/lib/kajabi/progress-run", () => ({ loadKnownLessonIds: async () => new Set(["L1", "L2", "L3"]) }));

const COURSE = "c1";
const stored = (key: string): Stored => ({ course_kajabi_id: COURSE, comment_key: key, parent_comment_key: null, author_name: "Ada Example", posted_at: null, body: `Body ${key}`, deleted_at: null });
const raw = (index: number, id: string, parentIndex: number | null = null): RawComment => ({
  index,
  parentIndex,
  name: "Ada Example",
  datetime: null,
  body: `Body ${id}`,
  idCandidates: [{ source: "data-comment", name: "", value: id }],
});
const page = (comments: RawComment[], over: Partial<PageComments> = {}): LessonRead => ({
  kind: "ok",
  page: { comments, total: comments.length, pendingControls: 0, iframes: 0, ...over },
  capped: false,
  presses: 0,
});

async function run(reads: Record<string, LessonRead>) {
  const logs: string[] = [];
  const summary = await runCommentsCapture({
    db: {} as never,
    courseKajabiId: COURSE,
    lessons: Object.keys(reads).map((id) => ({ lessonKajabiId: id, url: `/p/${id}` })),
    readLesson: async (l) => reads[l.lessonKajabiId],
    apply: true,
    timeZone: "America/New_York",
    concurrency: 1,
    delayMs: 0,
    sleep: async () => undefined,
    log: (l) => logs.push(l),
  });
  return { summary, logs };
}

beforeEach(() => {
  state.stored.clear();
  state.upserts.length = 0;
  state.softDeletes.length = 0;
});

describe("runCommentsCapture summary and warnings", () => {
  it("reports, per lesson and in total, what was seen and how many controls were pressed, with no names or text", async () => {
    const first = page([raw(0, "1"), raw(1, "2", 0)]);
    if (first.kind === "ok") first.presses = 3;
    const { summary, logs } = await run({ L1: first, L2: page([raw(0, "9")]) });
    expect(summary).toMatchObject({ lessonsCaptured: 2, lessonsWithComments: 2, comments: 3, replies: 1, presses: 3, warnings: [] });
    expect(summary.lessonReports).toEqual([
      { lessonKajabiId: "L1", comments: 2, replies: 1, presses: 3, declaredTotal: 2, warnings: [] },
      { lessonKajabiId: "L2", comments: 1, replies: 0, presses: 0, declaredTotal: 1, warnings: [] },
    ]);
    expect(logs).toContain("lesson L1: 2 comments (1 replies), 3 controls pressed, page total 2");
    expect(logs.join("\n")).not.toMatch(/Ada|Body/);
    const text = formatCommentsTotals(true, summary);
    expect(text).toContain("seen: 2 lessons in the posts list, 2 read, 2 with comments, 3 comments and replies (1 replies), 3 Show More or similar controls pressed");
    expect(text).toContain("warnings: 0 (none)");
  });

  it("warns when a comments list is on the page but no comment was read from it, and when a frame could hold them", async () => {
    const { summary, logs } = await run({ L1: page([], { total: null, iframes: 1 }) });
    expect(summary).toMatchObject({ lessonsEmptyList: 1, lessonsWithFrames: 1 });
    expect(logs.filter((l) => l.startsWith("WARNING: lesson L1"))).toHaveLength(2);
    expect(formatCommentsTotals(true, summary)).toContain("warnings: 2");
  });

  it("keeps both warnings when the page's total is unknown (null), which is not the same as 0", async () => {
    const { summary } = await run({ L1: page([], { total: null, iframes: 1, pendingControls: 0 }) });
    expect(summary).toMatchObject({ lessonsVerifiedEmpty: 0, lessonsEmptyList: 1 });
    expect(summary.warnings).toHaveLength(2);
  });

  it("raises no warning for a lesson whose page total of exactly 0 was read, nothing was read and no control is left, and counts it instead", async () => {
    const { summary, logs } = await run({ L1: page([], { total: 0, iframes: 1 }), L2: page([], { total: 0 }), L3: page([raw(0, "9")]) });
    expect(summary).toMatchObject({ lessonsVerifiedEmpty: 2, lessonsEmptyList: 0, lessonsWithFrames: 0, lessonsCaptured: 3, lessonsWithComments: 1, warnings: [] });
    expect(logs.filter((l) => l.startsWith("WARNING"))).toEqual([]);
    const text = formatCommentsTotals(true, summary);
    expect(text).toContain("empty: 2 lessons with no comments, as the page's own total says");
    expect(text).toContain("warnings: 0 (none)");
  });

  it("keeps the warnings for an empty read with total 0 when a Show More or reply control is still on the page", async () => {
    const { summary } = await run({ L1: page([], { total: 0, pendingControls: 1 }) });
    expect(summary).toMatchObject({ lessonsVerifiedEmpty: 0, lessonsEmptyList: 1, lessonsPendingControls: 1 });
    expect(summary.warnings.join("\n")).toContain("no comment was read");
  });

  it("keeps the warnings when the page's total is above what was read, including nothing read", async () => {
    const { summary } = await run({ L1: page([], { total: 3 }), L2: page([raw(0, "1")], { total: 2 }) });
    expect(summary).toMatchObject({ lessonsVerifiedEmpty: 0, lessonsEmptyList: 1, lessonsMismatched: 2 });
    expect(summary.warnings.join("\n")).toContain("the page says 3 comments, read 0");
    expect(summary.warnings.join("\n")).toContain("no comment was read");
  });

  it("keeps the mismatch warning when comments were read but the page total is 0", async () => {
    const { summary } = await run({ L1: page([raw(0, "1")], { total: 0 }) });
    expect(summary).toMatchObject({ lessonsVerifiedEmpty: 0, lessonsMismatched: 1 });
    expect(summary.warnings.join("\n")).toContain("the page says 0 comments, read 1");
  });

  it("counts replies in the lesson line and warns about a reply whose comment was not found", async () => {
    const orphan: RawComment = { ...raw(1, "2"), isReply: true };
    const { summary, logs } = await run({ L1: page([raw(0, "1"), raw(1, "2", 0), raw(2, "3", 0)]), L2: page([raw(0, "4"), orphan]) });
    expect(summary.replies).toBe(2);
    expect(logs.join("\n")).toContain("3 comments (2 replies)");
    expect(summary.warnings.join("\n")).toContain("1 repl(ies) whose comment could not be found");
  });

  it("warns when the page says more comments than were read, and when a Show More style control is still there", async () => {
    const { summary } = await run({ L1: page([raw(0, "1")], { total: 5, pendingControls: 2 }) });
    expect(summary).toMatchObject({ lessonsMismatched: 1, lessonsPendingControls: 1 });
    expect(summary.warnings.join("\n")).toContain("the page says 5 comments, read 1");
    expect(summary.warnings.join("\n")).toContain("2 control(s) that would show more");
  });

  it("warns for a lesson with a comment box and no list when the page still prints a total, or has frames", async () => {
    const { summary } = await run({
      L1: { kind: "noList", hasCommentBox: true, declaredTotal: 4 },
      L2: { kind: "noList", hasCommentBox: true, declaredTotal: null, iframes: 2 },
      L3: { kind: "noList", hasCommentBox: true, declaredTotal: 0 },
    });
    expect(summary).toMatchObject({ lessonsNoComments: 3, lessonsEmptyList: 1, lessonsWithFrames: 1 });
    expect(summary.warnings).toHaveLength(2);
  });

  it("warns for a lesson cut off at the limit", async () => {
    const capped: LessonRead = { kind: "ok", page: { comments: [raw(0, "1")], total: null, pendingControls: 1, iframes: 0 }, capped: true };
    const { summary } = await run({ L1: capped });
    expect(summary.lessonsCapped).toBe(1);
    expect(summary.warnings[0]).toContain("stopped at the Show More limit");
  });
});

describe("comments read with no author and no text", () => {
  const blankRaw = (index: number): RawComment => ({ index, parentIndex: null, name: "  ", datetime: null, body: " \n ", idCandidates: [{ source: "data-comment", name: "", value: `b${index}` }] });

  it("warns for the lesson, writes nothing and fails the run, while other lessons are still saved", async () => {
    const { summary, logs } = await run({ L1: page([blankRaw(0), raw(1, "2")], { total: 2 }), L2: page([raw(0, "9")]) });
    expect(summary).toMatchObject({ lessonsBlankRead: 1, commentsBlank: 1, lessonsCaptured: 1, comments: 1, lessonsFailed: 0 });
    expect(logs).toContain("WARNING: lesson L1: 1 comments read with no author or text (the page's comment template is not recognised)");
    expect(state.upserts.flat().map((r) => (r as { lesson_kajabi_id: string }).lesson_kajabi_id)).toEqual(["L2"]);
    expect(commentsRunFailed(summary)).toBe(true);
    expect(summary.lessonReports.find((r) => r.lessonKajabiId === "L1")?.warnings).toHaveLength(1);
    const text = formatCommentsTotals(true, summary);
    expect(text).toContain("blank: 1 lessons with comments read with no author or text (1 comments, never written");
    expect(text).toContain("1 read with blank comments");
  });

  it("never lets the removal rule soft-delete stored comments after a blank read, even when the page total matches", async () => {
    state.stored.set("L1", [stored("1"), stored("2"), stored("3")]);
    const { summary } = await run({ L1: page([blankRaw(0), blankRaw(1), blankRaw(2)], { total: 3 }) });
    expect(summary.rows).toEqual({ written: 0, unchanged: 0, removed: 0 });
    expect(state.softDeletes).toEqual([]);
    expect(state.upserts).toEqual([]);
  });

  it("only warns for a comment with a body and no author, or an author and no body, and writes it", async () => {
    const noAuthor = { ...raw(0, "1"), name: "" };
    const noBody = { ...raw(1, "2"), body: "" };
    const { summary, logs } = await run({ L1: page([noAuthor, noBody]) });
    expect(summary).toMatchObject({ lessonsBlankRead: 0, commentsPartial: 2, comments: 2 });
    expect(summary.rows.written).toBe(2);
    expect(logs.some((l) => l.startsWith("WARNING: lesson L1: 2 comment(s) read with an author but no text, or text but no author"))).toBe(true);
    expect(commentsRunFailed(summary)).toBe(false);
  });

  it("fails only when a lesson failed, was cut off or was read blank", () => {
    expect(commentsRunFailed({ lessonsFailed: 0, lessonsCapped: 0, lessonsBlankRead: 0 })).toBe(false);
    expect(commentsRunFailed({ lessonsFailed: 1, lessonsCapped: 0, lessonsBlankRead: 0 })).toBe(true);
    expect(commentsRunFailed({ lessonsFailed: 0, lessonsCapped: 1, lessonsBlankRead: 0 })).toBe(true);
  });
});

describe("a partial capture never marks live rows deleted", () => {
  const seed = () => state.stored.set("L1", [stored("1"), stored("2"), stored("3")]);

  it("removes a comment only when the page's own total says everything was read", async () => {
    seed();
    const { summary } = await run({ L1: page([raw(0, "1"), raw(1, "2")]) });
    expect(summary.rows.removed).toBe(1);
    expect(state.softDeletes).toEqual([{ lesson: "L1", keys: ["3"] }]);
    expect(summary.removalsHeld).toBe(0);
  });

  it("holds every removal when the page prints no total (a read that cannot show it is complete)", async () => {
    seed();
    const { summary, logs } = await run({ L1: page([raw(0, "1")], { total: null }) });
    expect(summary.rows.removed).toBe(0);
    expect(state.softDeletes).toEqual([{ lesson: "L1", keys: [] }]);
    expect(summary.removalsHeld).toBe(2);
    expect(logs.some((l) => l.includes("2 stored comment(s) were not seen again and were NOT marked removed"))).toBe(true);
  });

  it("holds every removal when the read came back empty, or fewer than the page's total, or a control is still on the page", async () => {
    seed();
    for (const p of [page([], { total: null }), page([raw(0, "1")], { total: 3 }), page([raw(0, "1")], { total: 1, pendingControls: 1 })]) {
      state.softDeletes.length = 0;
      const { summary } = await run({ L1: p });
      expect(summary.rows.removed).toBe(0);
      expect(state.softDeletes.every((s) => s.keys.length === 0)).toBe(true);
    }
  });
});
