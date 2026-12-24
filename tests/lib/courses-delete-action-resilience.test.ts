import { afterEach, describe, expect, it, vi } from "vitest";

const courses = vi.hoisted(() => ({ deleteCourse: vi.fn(), memberDataOf: vi.fn() }));
const revalidatePath = vi.hoisted(() => vi.fn());
vi.mock("@/lib/admin-auth", () => ({ requireActionPermission: async () => ({ ok: true, user: { id: "u", email: "admin@example.test" }, supabase: {} }) }));
vi.mock("@/lib/analytics/server", () => ({ withAction: async (_name: string, run: () => Promise<unknown>) => run() }));
vi.mock("next/cache", () => ({ revalidatePath }));
vi.mock("@/lib/data/repos", () => ({ createRepos: () => ({ courses }) }));

import { deleteCourse } from "@/app/(admin)/admin/courses/delete-actions";

const COURSE = "crs_AAAAAAAAAAA1";

afterEach(() => vi.clearAllMocks());

describe("deleteCourse when the member figures can't be read", () => {
  it("still refuses (the database check is the authority), with the plain sentence, and logs why the figures failed", async () => {
    courses.deleteCourse.mockRejectedValue(new Error("has_members"));
    courses.memberDataOf.mockRejectedValue(new Error("request failed"));
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await deleteCourse(COURSE)).toEqual({ error: "Members have access to this course, so it can't be deleted." });
    expect(log).toHaveBeenCalledWith("course member figures failed:", COURSE, "request failed", "no code");
    expect(revalidatePath).not.toHaveBeenCalled();
    log.mockRestore();
  });

  it("says how many when they can be read", async () => {
    courses.deleteCourse.mockRejectedValue(new Error("has_members"));
    courses.memberDataOf.mockResolvedValue({ access: 2, grants: 1, progress: 0, comments: 0, chatVideos: 0 });
    expect(await deleteCourse(COURSE)).toEqual({ error: "Members have access to it (2 with access, 1 with a grant), so it can't be deleted." });
  });
});
