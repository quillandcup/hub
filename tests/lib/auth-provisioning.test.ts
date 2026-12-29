import { describe, expect, it, vi } from "vitest";
import type { AuthUser } from "@/lib/data/auth-users";
import { InMemoryDataset } from "@/lib/data/in-memory";
import { createInMemoryRepos } from "@/lib/data/repos";
import { ACTIVE_HOLD_BAN, HIATUS_BAN, provisionAuthUsers, releaseAuthUsers, syncAuthAccess } from "@/lib/auth-provisioning";

const authUser = (id: string, email: string): AuthUser => ({ id, email, confirmed: true, createdAt: "2026-10-01T00:00:00Z", bannedUntil: null, lastSignInAt: null, appMetadata: {} });

/** The repositories over the members below and these auth accounts, with spies on what a run asks of Auth. */
const setup = (authUsers: AuthUser[] = []) => {
  const data = new InMemoryDataset({
    authUsers,
    members: [
      { id: "mbr_AAAAAAAAAAA1", name: "Ada Example", email: "Ada@Example.test" },
      { id: "mbr_AAAAAAAAAAA2", name: "Bo Example", email: "bo@example.test", status: "on_hiatus" },
      { id: "mbr_AAAAAAAAAAA3", name: "Cy Example", email: "cy@example.test", status: "cancelled" },
      { id: "mbr_AAAAAAAAAAA4", name: "Di Example", email: "di@example.test", staffRole: "assistant" },
    ],
  });
  const repos = createInMemoryRepos(data);
  const create = vi.spyOn(repos.authUsers, "create");
  const setBan = vi.spyOn(repos.authUsers, "setBan");
  const created = () => create.mock.calls.map(([input]) => ({ email: input.email, banDuration: input.banDuration }));
  return { data, repos, create, setBan, created };
};

describe("provisionAuthUsers", () => {
  it("creates banned users for active and hiatus members, staff unbanned, and links them", async () => {
    const { repos, created } = setup();
    const report = await provisionAuthUsers(repos, { apply: true });
    expect(created()).toEqual([
      { email: "ada@example.test", banDuration: ACTIVE_HOLD_BAN },
      { email: "di@example.test", banDuration: undefined },
      { email: "bo@example.test", banDuration: HIATUS_BAN },
    ]);
    expect(report).toMatchObject({ considered: 3, created: 3, createdBanned: 2, unbannedStaff: 1, linked: 3, failed: 0 });
    const members = await repos.members.list();
    expect(members.find((m) => m.id === "mbr_AAAAAAAAAAA1")?.userId).toBeTruthy();
    expect(members.find((m) => m.id === "mbr_AAAAAAAAAAA3")?.userId).toBeNull();
  });

  it("creates at most `limit` users and counts the rest as deferred; a second run finishes them", async () => {
    const { repos, created } = setup();
    const first = await provisionAuthUsers(repos, { apply: true, limit: 1 });
    expect(first).toMatchObject({ created: 1, deferred: 2 });
    expect(created()).toHaveLength(1);

    const second = await provisionAuthUsers(repos, { apply: true });
    expect(second).toMatchObject({ created: 2, deferred: 0 });
    expect(created()).toHaveLength(3);
  });

  it("never bans a member whose auth user is an admin", async () => {
    const { data, repos, created } = setup();
    data.members[0].userId = "admin-1";
    data.userProfiles.push({ id: "admin-1", email: "x@example.test", role: "admin" });
    await provisionAuthUsers(repos, { apply: true });
    expect(created()[0]).toEqual({ email: "ada@example.test", banDuration: undefined });
  });

  it("skips existing users (any email case) and links unlinked members", async () => {
    const { repos, created } = setup([authUser("u-old", "ADA@example.test")]);
    const report = await provisionAuthUsers(repos, { apply: true });
    expect(report.alreadyExisted).toBe(1);
    expect(report.created).toBe(2);
    expect((await repos.members.list()).find((m) => m.id === "mbr_AAAAAAAAAAA1")?.userId).toBe("u-old");
    expect(created().map((c) => c.email)).not.toContain("ada@example.test");
  });

  it("is idempotent", async () => {
    const { repos, create } = setup();
    await provisionAuthUsers(repos, { apply: true });
    create.mockClear();
    const second = await provisionAuthUsers(repos, { apply: true });
    expect(create).not.toHaveBeenCalled();
    expect(second).toMatchObject({ created: 0, alreadyExisted: 3, linked: 0 });
  });

  it("dry run writes nothing", async () => {
    const { repos, create } = setup();
    const report = await provisionAuthUsers(repos, { apply: false });
    expect(report.created).toBe(3);
    expect(create).not.toHaveBeenCalled();
    expect((await repos.members.list()).every((m) => m.userId === null)).toBe(true);
  });

  it("sees every existing user, however many there are", async () => {
    const many = Array.from({ length: 1500 }, (_, i) => authUser(`u${i}`, `n${i}@example.test`));
    many.push(authUser("u-bo", "bo@example.test"));
    const { repos } = setup(many);
    const report = await provisionAuthUsers(repos, { apply: true });
    expect(report.alreadyExisted).toBe(1);
  });

  it("reports a failed create by member id only", async () => {
    const { repos, create } = setup();
    create.mockRejectedValue(new Error("boom"));
    const report = await provisionAuthUsers(repos, { apply: true });
    expect(report.failed).toBe(3);
    expect(JSON.stringify(report)).not.toContain("@");
  });

  it("reports a member it could not link by id, and does not count them as linked", async () => {
    const { repos } = setup([authUser("u-old", "ada@example.test")]);
    vi.spyOn(repos.members, "linkAuthUser").mockRejectedValue(new Error("boom"));
    const report = await provisionAuthUsers(repos, { apply: true });
    expect(report.failedMemberIds).toContain("mbr_AAAAAAAAAAA1");
    expect(report.linked).toBe(0);
  });
});

describe("releaseAuthUsers", () => {
  const bannedUntil = (data: ReturnType<typeof setup>["data"], email: string) => data.authUsers.find((u) => u.email === email)?.bannedUntil;

  it("clears bans of active members only, idempotently", async () => {
    const { data, repos, setBan } = setup();
    await provisionAuthUsers(repos, { apply: true });
    const first = await releaseAuthUsers(repos, { apply: true });
    expect(first).toMatchObject({ considered: 2, released: 1, alreadyOpen: 1 });
    expect(bannedUntil(data, "ada@example.test")).toBeNull();
    expect(bannedUntil(data, "bo@example.test")).toBeTruthy();
    const second = await releaseAuthUsers(repos, { apply: true });
    expect(second.released).toBe(0);
    expect(setBan).toHaveBeenCalledTimes(1);
  });

  it("releases at most `limit` and counts the rest as deferred; a second run finishes them", async () => {
    const { data, repos, setBan } = setup();
    data.members.push({ id: "mbr_AAAAAAAAAAA5", name: "Ed Example", email: "ed@example.test" } as (typeof data.members)[number]);
    await provisionAuthUsers(repos, { apply: true });

    const first = await releaseAuthUsers(repos, { apply: true, limit: 1 });
    expect(first).toMatchObject({ released: 1, deferred: 1 });
    expect(setBan).toHaveBeenCalledTimes(1);

    const second = await releaseAuthUsers(repos, { apply: true });
    expect(second).toMatchObject({ released: 1, deferred: 0 });
  });

  it("dry run changes nothing and counts members without an auth user", async () => {
    const { repos } = setup();
    expect(await releaseAuthUsers(repos, { apply: false })).toMatchObject({ noAuthUser: 2, released: 0 });
  });

  it("reports a member whose ban could not be lifted by id", async () => {
    const { repos, setBan } = setup();
    await provisionAuthUsers(repos, { apply: true });
    setBan.mockRejectedValue(new Error("boom"));
    const report = await releaseAuthUsers(repos, { apply: true });
    expect(report).toMatchObject({ released: 0, failed: 1, failedMemberIds: ["mbr_AAAAAAAAAAA1"] });
  });
});

describe("syncAuthAccess", () => {
  const ADA = "mbr_AAAAAAAAAAA1";
  const BO = "mbr_AAAAAAAAAAA2";
  const user = (data: ReturnType<typeof setup>["data"], email: string) => data.authUsers.find((u) => u.email === email);

  it("bans a hiatus login for good, opens an active one, and creates the hiatus member's missing login", async () => {
    const { data, repos } = setup([authUser("u-ada", "ada@example.test")]);
    data.authUsers[0].bannedUntil = "2099-01-01T00:00:00Z";
    data.members[0].userId = "u-ada";
    const report = await syncAuthAccess(repos, { apply: true });
    expect(report).toMatchObject({ considered: 3, released: 1, created: 1, staff: 1, banned: 0, failed: 0 });
    expect(user(data, "ada@example.test")?.bannedUntil).toBeNull();
    const bo = user(data, "bo@example.test");
    expect(new Date(bo!.bannedUntil!).getFullYear()).toBeGreaterThan(2100);
    expect((await repos.members.list()).find((m) => m.id === BO)?.userId).toBe(bo!.id);
  });

  it("re-bans a returning-then-lapsed member whose ban is only the launch hold, and is idempotent", async () => {
    const { data, repos, setBan, create } = setup([authUser("u-bo", "bo@example.test")]);
    data.authUsers[0].bannedUntil = new Date(Date.now() + 365 * 86_400_000).toISOString();
    expect(await syncAuthAccess(repos, { apply: true, memberId: BO })).toMatchObject({ banned: 1, considered: 1 });
    expect(setBan).toHaveBeenCalledWith("u-bo", HIATUS_BAN);
    expect((await repos.members.list()).find((m) => m.id === BO)?.userId).toBe("u-bo");
    setBan.mockClear();
    expect(await syncAuthAccess(repos, { apply: true, memberId: BO })).toMatchObject({ banned: 0, alreadyRight: 1 });
    expect(setBan).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
  });

  it("lifts the ban of a member who comes back from hiatus", async () => {
    const { data, repos } = setup();
    await provisionAuthUsers(repos, { apply: true });
    data.members.find((m) => m.id === BO)!.status = "active";
    const report = await syncAuthAccess(repos, { apply: true, memberId: BO });
    expect(report.released).toBe(1);
    expect(user(data, "bo@example.test")?.bannedUntil).toBeNull();
  });

  it("creates an open login for a returning member only when asked, and leaves an active member without one alone in a sweep", async () => {
    const { data, repos, create } = setup();
    data.members.find((m) => m.id === BO)!.status = "active";
    expect(await syncAuthAccess(repos, { apply: true, memberId: BO })).toMatchObject({ noAuthUser: 1, created: 0 });
    expect(create).not.toHaveBeenCalled();
    expect(await syncAuthAccess(repos, { apply: true, memberId: BO, createForActive: true })).toMatchObject({ created: 1 });
    expect(create).toHaveBeenCalledWith({ email: "bo@example.test" });
    expect(user(data, "bo@example.test")?.bannedUntil).toBeNull();
  });

  it("never touches staff or admins", async () => {
    const { data, repos, setBan } = setup([authUser("u-di", "di@example.test"), authUser("u-ada", "ada@example.test")]);
    data.authUsers[0].bannedUntil = "2099-01-01T00:00:00Z";
    data.members[3].userId = "u-di";
    data.members[0].userId = "u-ada";
    data.userProfiles.push({ id: "u-ada", email: "ada@example.test", role: "admin" });
    const report = await syncAuthAccess(repos, { apply: true });
    expect(report.staff).toBe(2);
    expect(setBan).not.toHaveBeenCalled();
  });

  it("dry run writes nothing, a missing member id does nothing, and failures are reported by id", async () => {
    const { data, repos, create, setBan } = setup([authUser("u-ada", "ada@example.test")]);
    data.authUsers[0].bannedUntil = "2099-01-01T00:00:00Z";
    expect(await syncAuthAccess(repos, { apply: false })).toMatchObject({ released: 1, created: 1 });
    expect(create).not.toHaveBeenCalled();
    expect(setBan).not.toHaveBeenCalled();
    expect(await syncAuthAccess(repos, { apply: true, memberId: "mbr_ZZZZZZZZZZZZ" })).toMatchObject({ considered: 0 });
    setBan.mockRejectedValue(new Error("boom"));
    create.mockRejectedValue(new Error("boom"));
    const report = await syncAuthAccess(repos, { apply: true });
    expect(report.failedMemberIds.sort()).toEqual([ADA, BO]);
    expect(JSON.stringify(report)).not.toContain("@");
  });
});

describe("syncAuthAccess for course-only members (a course open, no membership)", () => {
  const BO = "mbr_AAAAAAAAAAA2"; // on hiatus
  const CY = "mbr_AAAAAAAAAAA3"; // cancelled
  const NOW = new Date("2026-12-28T15:00:00Z");
  const access = (memberId: string, startsAt: string, endsAt: string | null, course = "crs_AAAAAAAAAAA1") => ({ member_id: memberId, course_id: course, starts_at: startsAt, ends_at: endsAt, origin: "purchase" });
  const banned = (u: AuthUser | undefined) => !!u?.bannedUntil && new Date(u.bannedUntil).getTime() > NOW.getTime() + 1000 * 86_400_000;
  const find = (data: ReturnType<typeof setup>["data"], email: string) => data.authUsers.find((u) => u.email === email);
  const withLogins = () => {
    const ctx = setup([authUser("u-bo", "bo@example.test"), authUser("u-cy", "cy@example.test")]);
    ctx.data.members[1].userId = "u-bo";
    ctx.data.members[2].userId = "u-cy";
    ctx.data.authUsers[0].bannedUntil = new Date(NOW.getTime() + 876_000 * 3_600_000).toISOString();
    ctx.data.authUsers[1].bannedUntil = new Date(NOW.getTime() + 876_000 * 3_600_000).toISOString();
    return ctx;
  };

  it("opens the login of a member on hiatus and of a cancelled member while a course is open", async () => {
    const { data, repos } = withLogins();
    data.courseAccess.push(access(BO, "2026-06-01T00:00:00Z", "2027-06-01T00:00:00Z"), access(CY, "2026-06-01T00:00:00Z", null));
    const report = await syncAuthAccess(repos, { apply: true, now: NOW });
    expect(report).toMatchObject({ courseOnly: 2, released: 2, banned: 0, failed: 0 });
    expect(find(data, "bo@example.test")?.bannedUntil).toBeNull();
    expect(find(data, "cy@example.test")?.bannedUntil).toBeNull();
    // Their status is not touched: they are still not members.
    expect(data.members.map((m) => m.status)).toEqual([undefined, "on_hiatus", "cancelled", undefined]);
  });

  it("is idempotent: a second run changes nothing", async () => {
    const { data, repos, setBan } = withLogins();
    data.courseAccess.push(access(BO, "2026-06-01T00:00:00Z", null));
    await syncAuthAccess(repos, { apply: true, now: NOW });
    setBan.mockClear();
    expect(await syncAuthAccess(repos, { apply: true, now: NOW })).toMatchObject({ courseOnly: 1, released: 0, banned: 0 });
    expect(setBan).not.toHaveBeenCalled();
  });

  it("bans a hiatus member again when their last course ends, and a cancelled member whose login a course opened", async () => {
    const { data, repos } = withLogins();
    data.courseAccess.push(access(BO, "2026-06-01T00:00:00Z", "2027-01-15T00:00:00Z"), access(CY, "2026-06-01T00:00:00Z", "2027-01-15T00:00:00Z"));
    await syncAuthAccess(repos, { apply: true, now: NOW });
    expect(banned(find(data, "bo@example.test"))).toBe(false);
    const later = new Date("2027-01-15T00:00:00Z");
    const report = await syncAuthAccess(repos, { apply: true, now: later });
    expect(report).toMatchObject({ courseOnly: 0, banned: 2 });
    expect(new Date(find(data, "bo@example.test")!.bannedUntil!).getFullYear()).toBeGreaterThan(2100);
    expect(new Date(find(data, "cy@example.test")!.bannedUntil!).getFullYear()).toBeGreaterThan(2100);
  });

  it("keeps the login open while a second course is still open after the first ends", async () => {
    const { data, repos, setBan } = withLogins();
    data.courseAccess.push(access(BO, "2026-01-01T00:00:00Z", "2026-12-01T00:00:00Z"), access(BO, "2026-11-01T00:00:00Z", null, "crs_AAAAAAAAAAA2"));
    await syncAuthAccess(repos, { apply: true, now: NOW });
    expect(find(data, "bo@example.test")?.bannedUntil).toBeNull();
    expect(setBan).toHaveBeenCalledTimes(1);
  });

  it("leaves a cancelled member who never had a course alone, and an expired course on a hiatus member does not open the login", async () => {
    const { data, repos, setBan } = withLogins();
    data.authUsers[1].bannedUntil = null;
    data.courseAccess.push(access(BO, "2025-01-01T00:00:00Z", "2025-12-01T00:00:00Z"));
    const report = await syncAuthAccess(repos, { apply: true, now: NOW });
    expect(report.courseOnly).toBe(0);
    expect(find(data, "cy@example.test")?.bannedUntil).toBeNull();
    expect(banned(find(data, "bo@example.test"))).toBe(true);
    expect(setBan).not.toHaveBeenCalledWith("u-cy", expect.anything());
  });

  it("does not create a login for a cancelled member whose course ended, but creates an open one for a course-only member when asked", async () => {
    const { data, repos, create } = setup();
    data.courseAccess.push(access(CY, "2025-01-01T00:00:00Z", "2025-12-01T00:00:00Z"));
    expect(await syncAuthAccess(repos, { apply: true, memberId: CY, createForActive: true, now: NOW })).toMatchObject({ noAuthUser: 1, created: 0 });
    expect(create).not.toHaveBeenCalled();
    data.courseAccess.push(access(CY, "2026-06-01T00:00:00Z", null, "crs_AAAAAAAAAAA2"));
    expect(await syncAuthAccess(repos, { apply: true, memberId: CY, now: NOW })).toMatchObject({ noAuthUser: 1, created: 0 });
    expect(await syncAuthAccess(repos, { apply: true, memberId: CY, createForActive: true, now: NOW })).toMatchObject({ created: 1, courseOnly: 1 });
    expect(create).toHaveBeenCalledWith({ email: "cy@example.test" });
    expect(find(data, "cy@example.test")?.bannedUntil).toBeNull();
  });

  it("opens a lead's login when a course is open to them", async () => {
    const { data, repos } = setup([authUser("u-lead", "lead@example.test")]);
    data.authUsers[0].bannedUntil = new Date(NOW.getTime() + 876_000 * 3_600_000).toISOString();
    data.members.push({ id: "mbr_AAAAAAAAAAA5", name: "Eve Example", email: "lead@example.test", status: "lead", userId: "u-lead" });
    data.courseAccess.push(access("mbr_AAAAAAAAAAA5", "2026-06-01T00:00:00Z", null));
    expect(await syncAuthAccess(repos, { apply: true, now: NOW })).toMatchObject({ courseOnly: 1, released: 1 });
    expect(find(data, "lead@example.test")?.bannedUntil).toBeNull();
  });

  it("never touches staff, even with a course open", async () => {
    const { data, repos, setBan } = setup([authUser("u-di", "di@example.test")]);
    data.authUsers[0].bannedUntil = "2099-01-01T00:00:00Z";
    data.members[3].userId = "u-di";
    data.members[3].status = "cancelled";
    data.courseAccess.push(access("mbr_AAAAAAAAAAA4", "2026-06-01T00:00:00Z", null));
    const report = await syncAuthAccess(repos, { apply: true, now: NOW });
    expect(report.staff).toBe(1);
    expect(report.courseOnly).toBe(0);
    expect(setBan).not.toHaveBeenCalled();
  });

  it("reports a login that could not be opened by member id only", async () => {
    const { data, repos, setBan } = withLogins();
    data.courseAccess.push(access(BO, "2026-06-01T00:00:00Z", null));
    setBan.mockRejectedValue(new Error("boom"));
    const report = await syncAuthAccess(repos, { apply: true, now: NOW });
    expect(report.failedMemberIds).toContain(BO);
    expect(JSON.stringify(report)).not.toContain("@");
  });

  it("dry run writes nothing", async () => {
    const { data, repos, setBan } = withLogins();
    data.courseAccess.push(access(BO, "2026-06-01T00:00:00Z", null));
    expect(await syncAuthAccess(repos, { apply: false, now: NOW })).toMatchObject({ released: 1 });
    expect(setBan).not.toHaveBeenCalled();
    expect(CY).toBeTruthy();
  });
});
