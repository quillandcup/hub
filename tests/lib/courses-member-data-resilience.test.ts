import { afterEach, describe, expect, it, vi } from "vitest";
import { SupabaseCourseRepository } from "@/lib/data/courses";
import type { Db } from "@/lib/data/db";
import { InMemoryDataset } from "@/lib/data/in-memory";
import { createInMemoryRepos } from "@/lib/data/repos";
import { loadDeletePreview } from "@/lib/courses/delete";
import { deleteBlockedReason } from "@/lib/courses/blocked-reasons";
import { courseRow } from "../helpers/course-fixtures";

const COURSE = "crs_AAAAAAAAAAA1";

type Answer = { count: number | null; error: { message: string; code?: string } | null };
const ok = (count: number): Answer => ({ count, error: null });

/** A client where each table answers from its own queue, one answer per request (the last repeats), so a retry is visible as a second request. */
function scriptedDb(script: Record<string, Answer[]>) {
  const requests: Record<string, number> = {};
  const client = {
    from: (table: string) => {
      const chain: Record<string, unknown> = {};
      for (const m of ["select", "eq"]) chain[m] = () => chain;
      chain.then = (resolve: (v: unknown) => unknown) => {
        const queue = script[table] ?? [ok(0)];
        const at = requests[table] ?? 0;
        requests[table] = at + 1;
        return resolve(queue[Math.min(at, queue.length - 1)]);
      };
      return chain;
    },
  };
  return { db: client as unknown as Db, requests };
}

afterEach(() => vi.restoreAllMocks());

describe("memberDataOf on a failing request", () => {
  const empty = { message: "", code: undefined };

  it("retries a failed request once (no database code) and uses the answer", async () => {
    const { db, requests } = scriptedDb({ chat_message_videos: [{ count: null, error: empty }, ok(3)] });
    expect(await new SupabaseCourseRepository(db).memberDataOf(COURSE)).toEqual({ access: 0, grants: 0, progress: 0, comments: 0, chatVideos: 3 });
    expect(requests.chat_message_videos).toBe(2);
    expect(requests.course_access).toBe(1);
  });

  it("gives up after that one retry and names the cause even when the message is empty", async () => {
    const { db, requests } = scriptedDb({ lesson_comments: [{ count: null, error: empty }] });
    const failure = await new SupabaseCourseRepository(db).memberDataOf(COURSE).then(
      () => null,
      (e: Error) => e,
    );
    expect(requests.lesson_comments).toBe(2);
    expect(failure).toMatchObject({ name: "CourseWriteError", message: expect.stringMatching(/request failed/) });
  });

  it("does not retry a database error, which has a code", async () => {
    const { db, requests } = scriptedDb({ lesson_progress: [{ count: null, error: { message: "permission denied", code: "42501" } }, ok(1)] });
    await expect(new SupabaseCourseRepository(db).memberDataOf(COURSE)).rejects.toMatchObject({ message: "permission denied", code: "42501" });
    expect(requests.lesson_progress).toBe(1);
  });
});

describe("loadDeletePreview when the member figures can't be read", () => {
  const repos = () => {
    const r = createInMemoryRepos(new InMemoryDataset({ courses: [courseRow({ id: COURSE, slug: "c", title: "C", source: "hub", source_key: null, is_draft: true })] }));
    vi.spyOn(r.courses, "memberDataOf").mockRejectedValue(Object.assign(new Error("request failed"), { code: undefined }));
    return r;
  };

  it("still returns the preview, marked unknown, and logs the cause", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const preview = await loadDeletePreview(repos(), COURSE);
    expect(preview).toMatchObject({ modules: 0, lessons: 0, source: "hub", isDraft: true, membersUnknown: true });
    expect(log).toHaveBeenCalledWith("course member figures failed:", COURSE, "request failed", "no code");
  });

  it("holds the delete back instead of calling the course empty", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const reason = deleteBlockedReason((await loadDeletePreview(repos(), COURSE))!);
    expect(reason).toMatch(/Couldn't check whether members use this course/);
  });

  it("does not mark a preview whose figures were read", async () => {
    const r = createInMemoryRepos(new InMemoryDataset({ courses: [courseRow({ id: COURSE, slug: "c", title: "C", source: "hub", source_key: null, is_draft: true })] }));
    expect((await loadDeletePreview(r, COURSE))!.membersUnknown).toBeUndefined();
  });
});
