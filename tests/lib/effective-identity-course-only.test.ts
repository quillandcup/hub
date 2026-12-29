import { beforeEach, describe, expect, it, vi } from "vitest";
import { InMemoryDataset } from "@/lib/data/in-memory";
import { createInMemoryRepos } from "@/lib/data/repos";
import { useFakeClock } from "@/tests/helpers/fake-clock";

// A person who is not an active member but has a course open (src/lib/course-only.ts) is "no member" to everything that has not said
// it serves them, so a new feature is closed to them until someone opens it on purpose. Sudo sees the same.

let cookieValue: string | undefined;
let repos = createInMemoryRepos();
let accessFails = false;
vi.mock("next/headers", () => ({ cookies: async () => ({ get: (name: string) => (name === "sudo_as" && cookieValue ? { value: cookieValue } : undefined) }) }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({}) }));
vi.mock("@/lib/supabase/service", () => ({ createServiceRoleClient: () => ({}) }));
vi.mock("@/lib/data/repos", async () => ({
  ...(await vi.importActual<typeof import("@/lib/data/repos")>("@/lib/data/repos")),
  createRepos: () => ({
    ...repos,
    courseProgress: accessFails ? { memberAccess: async () => { throw new Error("db down"); } } : repos.courseProgress,
    profiles: createInMemoryRepos(new InMemoryDataset({ userProfiles: [{ id: "admin-user", email: "admin@example.test", role: "admin" }] })).profiles,
  }),
}));

import { getEffectiveIdentity, signSudoCookie } from "@/lib/sudo";

const NOW = Date.parse("2026-12-28T15:00:00Z");

const ADMIN_USER = { id: "admin-user", email: "admin@example.test" };
const COURSE_USER = { id: "course-user", email: "ada@example.test" };
const ADA = { id: "mbr_AAAAAAAAAAA1", name: "Ada Example", email: "ada@example.test", userId: "course-user", status: "cancelled" };
const FERN = { id: "mbr_AAAAAAAAAAA2", name: "Fern Example", email: "fern@example.test", userId: "fern-user" };
const STAFF = { id: "mbr_AAAAAAAAAAA3", name: "Sam Example", email: "sam@example.test", userId: "sam-user", status: "cancelled", staffRole: "assistant" };
const access = (memberId: string, startsAt: string, endsAt: string | null) => ({ member_id: memberId, course_id: "crs_AAAAAAAAAAA1", starts_at: startsAt, ends_at: endsAt, origin: "purchase" });

const seed = (courseAccess: ReturnType<typeof access>[]) => {
  repos = createInMemoryRepos(new InMemoryDataset({ members: [ADA, FERN, STAFF], courseAccess }));
};

beforeEach(() => {
  process.env.SUDO_SECRET = "test-secret-that-is-32-chars-xxxx";
  cookieValue = undefined;
  accessFails = false;
  seed([access(ADA.id, "2026-06-01T00:00:00Z", "2027-06-01T00:00:00Z")]);
});

describe("getEffectiveIdentity for a course-only person", () => {
  useFakeClock(() => NOW);

  it("is null unless the caller serves course-only people", async () => {
    expect(await getEffectiveIdentity(COURSE_USER)).toBeNull();
    expect(await getEffectiveIdentity(COURSE_USER, {})).toBeNull();
    expect(await getEffectiveIdentity(COURSE_USER, { allowCourseOnly: false })).toBeNull();
  });

  it("is the member, marked course-only, when the caller serves them", async () => {
    expect(await getEffectiveIdentity(COURSE_USER, { allowCourseOnly: true })).toMatchObject({ memberId: ADA.id, isSudo: false, courseOnly: true });
  });

  it("is closed again once the last course ends, to the instant", async () => {
    seed([access(ADA.id, "2026-06-01T00:00:00Z", "2026-12-28T15:00:00Z")]);
    expect(await getEffectiveIdentity(COURSE_USER, { allowCourseOnly: true })).toMatchObject({ memberId: ADA.id });
    expect((await getEffectiveIdentity(COURSE_USER, { allowCourseOnly: true }))?.courseOnly).toBeUndefined();
  });

  it("is a plain member, not course-only, with no course open", async () => {
    seed([access(ADA.id, "2025-06-01T00:00:00Z", "2026-06-01T00:00:00Z")]);
    const identity = await getEffectiveIdentity(COURSE_USER);
    expect(identity).toMatchObject({ memberId: ADA.id });
    expect(identity?.courseOnly).toBeUndefined();
  });

  it("does not mark an active member who has a course, and never reads their access", async () => {
    seed([access(FERN.id, "2026-06-01T00:00:00Z", null)]);
    accessFails = true;
    const identity = await getEffectiveIdentity({ id: FERN.userId, email: FERN.email });
    expect(identity).toMatchObject({ memberId: FERN.id });
    expect(identity?.courseOnly).toBeUndefined();
  });

  it("does not mark staff, whatever their status", async () => {
    seed([access(STAFF.id, "2026-06-01T00:00:00Z", null)]);
    const identity = await getEffectiveIdentity({ id: STAFF.userId, email: STAFF.email });
    expect(identity).toMatchObject({ memberId: STAFF.id });
    expect(identity?.courseOnly).toBeUndefined();
  });

  it("falls back to not course-only when the access cannot be read, and says why in the log", async () => {
    accessFails = true;
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const identity = await getEffectiveIdentity(COURSE_USER);
    expect(identity).toMatchObject({ memberId: ADA.id });
    expect(identity?.courseOnly).toBeUndefined();
    expect(log).toHaveBeenCalledWith("Could not read course access for the identity:", "db down");
    log.mockRestore();
  });

  it("applies to an admin viewing as them (sudo shows what they see)", async () => {
    cookieValue = signSudoCookie(ADMIN_USER.id, ADA.id);
    expect(await getEffectiveIdentity(ADMIN_USER)).toBeNull();
    expect(await getEffectiveIdentity(ADMIN_USER, { allowCourseOnly: true })).toMatchObject({ memberId: ADA.id, isSudo: true, courseOnly: true });
  });
});
