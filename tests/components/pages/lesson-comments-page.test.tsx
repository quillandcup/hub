// @vitest-environment jsdom
/** The comments section of the member lesson page: on for everyone who can open the lesson, read-only in sudo, read-only in a staff preview. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, screen, within } from "@testing-library/react";
import { buildOutline, courseProgress, type OutlineLesson, type OutlineModule } from "@/lib/courses/outline";
import { renderServerPage, resetServerPageMocks } from "@/tests/helpers/server-page";

vi.mock("next/navigation", () => import("@/tests/helpers/server-page").then((m) => m.nextNavigationModule));
vi.mock("@/lib/supabase/service", () => ({ createServiceRoleClient: () => ({}) }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({}) }));
// A quiz lesson's questions come from the quiz tables (tests/lib/quiz-member.test.ts); these pages are plain lessons unless a test says otherwise.
const loadMemberQuiz = vi.fn();
vi.mock("@/lib/courses/quiz-member", () => ({ loadMemberQuiz: (...a: unknown[]) => loadMemberQuiz(...a) }));

const caller = { userId: "u", identity: { memberId: "m1", isSudo: false }, scope: { memberId: "m1", isAdminActing: false } };
vi.mock("@/lib/courses/caller", () => ({ requireCoursesPage: async () => caller }));

const loadLessonView = vi.fn();
vi.mock("@/lib/courses/member", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/courses/member")>()),
  loadLessonView: (...a: unknown[]) => loadLessonView(...a),
}));
vi.mock("@/lib/courses/address-redirect", () => ({ redirectOldCourseAddress: vi.fn() }));

const thread = { entries: [] as unknown[], count: 0 };
const read = { previous: null as string | null, following: false };
const markRead = vi.fn(async (..._args: unknown[]) => read.previous);
const resolveNotifications = vi.fn(async (..._args: unknown[]) => {});
vi.mock("@/lib/courses/comment-notifications", () => ({ resolveLessonCommentNotifications: (...a: unknown[]) => resolveNotifications(...a) }));
vi.mock("@/lib/data/repos", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/data/repos")>();
  return { ...actual, createRepos: (client: never) => ({ ...actual.createRepos(client), courseComments: { threadFor: async () => thread, isFollowing: async () => read.following, markRead: (...a: unknown[]) => markRead(...a) } }) };
});
vi.mock("@/lib/timezone", () => ({ getUserTimezonePreference: async () => "browser" }));
vi.mock("@/app/(member)/courses/actions", () => ({ setLessonComplete: vi.fn(async () => ({})), clearMyLessonProgress: vi.fn(async () => ({})) }));
vi.mock("@/app/(member)/courses/comment-actions", () => ({
  setLessonCommentFollow: vi.fn(async () => ({})),
  postLessonComment: vi.fn(async () => ({})),
  editLessonComment: vi.fn(async () => ({})),
  deleteLessonComment: vi.fn(async () => ({})),
}));

import LessonPage from "@/app/(member)/courses/[slug]/lessons/[lessonId]/page";

const LESSON = "les_AAAAAAAAAAA1";
const mod: OutlineModule = { id: "mod", parent_id: null, title: "Month 1", position: 1, state: "open" };
const lesson: OutlineLesson = { id: LESSON, module_id: "mod", title: "Voice", position: 1, state: "open", duration_seconds: null, thumbnail_url: null };
const outline = buildOutline([mod], [lesson]);
const course = { id: "crs_AAAAAAAAAAA1", slug: "the-ready-writer", title: "The Ready Writer", description: null };
const params = { params: Promise.resolve({ slug: "the-ready-writer", lessonId: LESSON }) };

const view = (over: Record<string, unknown> = {}) => ({
  kind: "ok",
  view: { course, access: { kind: "open", endsAt: null }, outline, completed: new Set<string>(), progress: courseProgress(outline, new Set<string>()) },
  lesson: { ...lesson, body_html: "<p>Write.</p>" },
  neighbors: { previous: null, next: null },
  completed: false,
  video: null,
  resumeSeconds: 0,
  files: [],
  ...over,
});

beforeEach(() => {
  loadMemberQuiz.mockReset().mockResolvedValue(null);
  cleanup();
  resetServerPageMocks();
  loadLessonView.mockReset();
  thread.entries = [];
  thread.count = 0;
  read.previous = null;
  read.following = false;
  markRead.mockClear();
  resolveNotifications.mockClear();
  caller.identity.isSudo = false;
  caller.scope.isAdminActing = false;
});

describe("lesson page comments", () => {
  it("shows the thread under the lesson with no flag involved, a name's & and < as typed", async () => {
    thread.entries = [
      {
        comment: { id: "cmnt_AAAAAAAAAAA1", lessonId: LESSON, memberId: "m2", parentId: null, authorName: "Ada <Quill> & Co", isInstructorReply: false, createdAt: "2027-03-01T12:00:00.000Z", editedAt: null, removed: false, body: "How do I start?" },
        replies: [],
      },
    ];
    thread.count = 1;
    loadLessonView.mockResolvedValue(view());
    await renderServerPage(LessonPage, params);

    const region = screen.getByRole("region", { name: "Comments (1)" });
    expect(within(region).getByText("Ada <Quill> & Co")).toBeInTheDocument();
    expect(within(region).getByText("How do I start?")).toBeInTheDocument();
  });

  it("counts what is new since the last visit, marks the thread read and its notifications resolved", async () => {
    read.previous = "2027-03-01T10:00:00.000Z";
    read.following = true;
    thread.entries = [
      {
        comment: { id: "cmnt_AAAAAAAAAAA1", lessonId: LESSON, memberId: "m2", parentId: null, authorName: "Bea", isInstructorReply: false, createdAt: "2027-03-01T12:00:00.000Z", editedAt: null, removed: false, body: "New one", hidden: false, held: false },
        replies: [],
      },
    ];
    thread.count = 1;
    loadLessonView.mockResolvedValue(view());
    await renderServerPage(LessonPage, params);

    expect(screen.getByText("1 new since your last visit")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Following" })).toBeInTheDocument();
    expect(markRead).toHaveBeenCalledWith("m1", LESSON, expect.any(String));
    expect(resolveNotifications).toHaveBeenCalledWith(expect.anything(), "m1", LESSON);
  });

  it("says nothing is new on a first visit", async () => {
    thread.entries = [
      {
        comment: { id: "cmnt_AAAAAAAAAAA1", lessonId: LESSON, memberId: "m2", parentId: null, authorName: "Bea", isInstructorReply: false, createdAt: "2027-03-01T12:00:00.000Z", editedAt: null, removed: false, body: "Old news", hidden: false, held: false },
        replies: [],
      },
    ];
    thread.count = 1;
    loadLessonView.mockResolvedValue(view());
    await renderServerPage(LessonPage, params);
    expect(screen.queryByText(/new since your last visit/)).not.toBeInTheDocument();
    expect(markRead).toHaveBeenCalledTimes(1);
  });

  it("does not mark anything read in sudo", async () => {
    caller.identity.isSudo = true;
    loadLessonView.mockResolvedValue(view());
    await renderServerPage(LessonPage, params);
    expect(markRead).not.toHaveBeenCalled();
    expect(resolveNotifications).not.toHaveBeenCalled();
  });

  it("is read-only in sudo", async () => {
    caller.identity.isSudo = true;
    loadLessonView.mockResolvedValue(view());
    await renderServerPage(LessonPage, params);
    expect(screen.getByRole("button", { name: "Post comment" })).toBeDisabled();
    expect(screen.getByText(/Read-only while previewing/)).toBeInTheDocument();
  });

  const entry = {
    comment: { id: "cmnt_AAAAAAAAAAA1", lessonId: LESSON, memberId: "m2", parentId: null, authorName: "Bea", isInstructorReply: true, createdAt: "2027-03-01T12:00:00.000Z", editedAt: null, removed: false, body: "Imported words", hidden: false, held: false },
    replies: [],
  };

  it("shows the thread read-only on a staff preview, without recording a visit", async () => {
    caller.scope.isAdminActing = true;
    read.previous = "2027-03-01T10:00:00.000Z";
    thread.entries = [entry];
    thread.count = 1;
    loadLessonView.mockResolvedValue(view({ preview: true }));
    await renderServerPage(LessonPage, params);

    const region = screen.getByRole("region", { name: "Comments (1)" });
    expect(within(region).getByText("Bea")).toBeInTheDocument();
    expect(within(region).getByText("Imported words")).toBeInTheDocument();
    expect(within(region).getByText("Instructor")).toBeInTheDocument();
    expect(within(region).getByLabelText("Ask a question or leave a comment")).toBeDisabled();
    expect(within(region).getByText(/Read-only while previewing/)).toBeInTheDocument();
    expect(within(region).getByRole("button", { name: "Reply" })).toBeDisabled();
    expect(within(region).queryByRole("button", { name: /Follow/ })).not.toBeInTheDocument();
    expect(within(region).queryByRole("button", { name: /Report|Edit|Delete/ })).not.toBeInTheDocument();
    expect(screen.queryByText(/new since your last visit/)).not.toBeInTheDocument();
    expect(markRead).not.toHaveBeenCalled();
    expect(resolveNotifications).not.toHaveBeenCalled();
  });

  it("never shows the thread on a preview to someone who is not staff acting as themselves", async () => {
    thread.entries = [entry];
    thread.count = 1;
    loadLessonView.mockResolvedValue(view({ preview: true }));
    await renderServerPage(LessonPage, params);
    expect(screen.queryByRole("region", { name: /Comments/ })).not.toBeInTheDocument();
  });

  describe.each([
    ["without a video", null],
    ["with a video still being prepared", { status: "preparing", playbackId: null }],
  ])("placement %s", (_name, video) => {
    for (const preview of [false, true]) {
      it(`puts the comments after the lesson card, in the left column on an explicit row${preview ? " (staff preview)" : ""}`, async () => {
        if (preview) caller.scope.isAdminActing = true;
        thread.entries = [entry];
        thread.count = 1;
        loadLessonView.mockResolvedValue(view({ video, preview }));
        await renderServerPage(LessonPage, params);

        const card = screen.getByRole("article");
        const block = screen.getByTestId("lesson-comments");
        expect(block).toContainElement(screen.getByRole("region", { name: "Comments (1)" }));
        expect(card.compareDocumentPosition(block) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        expect(block).toHaveClass("@outline:col-start-1", "@outline:row-start-4");
        // The card sits on row 3: the comments row must be below it, whether or not row 1 is taken by a video.
        expect(card).toHaveClass("@outline:col-start-1", "@outline:row-start-3");
      });
    }
  });

  it("leaves a member's own view of an open lesson interactive", async () => {
    thread.entries = [entry];
    thread.count = 1;
    loadLessonView.mockResolvedValue(view({ preview: false }));
    await renderServerPage(LessonPage, params);
    expect(screen.getByLabelText("Ask a question or leave a comment")).toBeEnabled();
    expect(screen.getByRole("button", { name: "Reply" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Follow" })).toBeInTheDocument();
    expect(markRead).toHaveBeenCalledTimes(1);
  });
});
