import { beforeEach, describe, expect, it, vi } from "vitest";
import { InMemoryDataset } from "@/lib/data/in-memory";
import { createInMemoryRepos } from "@/lib/data/repos";
import { useFakeClock } from "@/tests/helpers/fake-clock";

const ADA = "mbr_AAAAAAAAAAA1";
const BEA = "mbr_AAAAAAAAAAA2";
const STAFF = "00000000-0000-4000-a000-000000000001";

const admin = vi.hoisted(() => ({ result: null as unknown, permissions: [] as string[] }));
vi.mock("@/lib/admin-auth", () => ({
  requireActionPermission: async (permission: string) => {
    admin.permissions.push(permission);
    return admin.result;
  },
}));
const cache = vi.hoisted(() => ({ revalidatePath: vi.fn() }));
vi.mock("next/cache", () => cache);
vi.mock("@/lib/analytics/server", () => ({ withAction: async (_action: string, run: () => Promise<unknown>) => run() }));
// A membership period makes its member active: the cached status is recomputed after every write.
const status = vi.hoisted(() => ({ recompute: vi.fn(async (_repos: unknown, _memberId: string) => "active" as string | null) }));
vi.mock("@/lib/member-status", () => ({ recomputeMemberStatus: status.recompute }));

// The signed-in person's own repositories: the writes go through them so the audit log names the person.
let own: InMemoryDataset;
vi.mock("@/lib/data/server", () => ({
  getRepos: async () => createInMemoryRepos(own),
  getServiceRepos: () => createInMemoryRepos(own),
}));

const { addSponsoredAccess, updateSponsoredAccess, endSponsoredAccess, deleteSponsoredAccess } = await import("@/app/(admin)/admin/members/[id]/sponsored-access-actions");

const period = { covers: "membership" as const, startsOn: "2026-03-01", endsOn: null, kind: "comped" as const, inExchangeFor: "hosting the spring retreat" };
const rows = () => own.sponsoredAccess;

beforeEach(() => {
  own = new InMemoryDataset({ members: [{ id: ADA, name: "Ada Example" }, { id: BEA, name: "Bea Example", displayName: "Bea E." }] } as never);
  admin.result = { ok: true, user: { id: STAFF } };
  admin.permissions = [];
  cache.revalidatePath.mockClear();
  status.recompute.mockReset();
  status.recompute.mockResolvedValue("active");
});

// 2026-05-20 12:00 Eastern (EDT).
const NOW = () => Date.parse("2026-05-20T16:00:00Z");

describe("the sponsored access actions", () => {
  useFakeClock(NOW);

  it("refuse without members.sponsored_access.write, and write nothing", async () => {
    admin.result = { ok: false, error: "Not authorized" };
    expect(await addSponsoredAccess(ADA, period)).toEqual({ ok: false, error: "Not authorized" });
    expect(await updateSponsoredAccess("spon_AAAAAAAAAAA1", period)).toEqual({ ok: false, error: "Not authorized" });
    expect(await endSponsoredAccess("spon_AAAAAAAAAAA1")).toEqual({ ok: false, error: "Not authorized" });
    expect(await deleteSponsoredAccess("spon_AAAAAAAAAAA1")).toEqual({ ok: false, error: "Not authorized" });
    expect(admin.permissions).toEqual(Array(4).fill("members.sponsored_access.write"));
    expect(rows()).toEqual([]);
  });

  it("add a period as the signed-in person, and refresh the member page and the reconciliation", async () => {
    const result = await addSponsoredAccess(ADA, period);
    expect(result).toMatchObject({ ok: true, id: expect.stringMatching(/^spon_/) });
    expect(rows()).toEqual([expect.objectContaining({ member_id: ADA, covers: "membership", starts_on: "2026-03-01", ends_on: null, kind: "comped", in_exchange_for: "hosting the spring retreat", created_by: STAFF })]);
    expect(cache.revalidatePath).toHaveBeenCalledWith(`/admin/members/${ADA}`, "layout");
    expect(cache.revalidatePath).toHaveBeenCalledWith("/admin/hygiene/reconciliation", "layout");
  });

  it("recompute the member's cached status after each write, and still save when that fails", async () => {
    const { id } = (await addSponsoredAccess(ADA, period)) as { id: string };
    expect(status.recompute).toHaveBeenLastCalledWith(expect.anything(), ADA);
    await updateSponsoredAccess(id, { ...period, inExchangeFor: null });
    await endSponsoredAccess(id);
    expect(status.recompute).toHaveBeenCalledTimes(3);

    status.recompute.mockRejectedValue(new Error("status read failed"));
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await deleteSponsoredAccess(id)).toEqual({ ok: true });
    expect(rows()).toEqual([]);
    expect(errors).toHaveBeenCalledWith("[sponsored-access] status recompute failed:", "status read failed");
    expect(cache.revalidatePath).toHaveBeenCalledWith(`/admin/members/${ADA}`, "layout");
    errors.mockRestore();
  });

  it("refuse a gift with no giver, a giver who is not a member, and an unknown member", async () => {
    expect(await addSponsoredAccess(ADA, { ...period, kind: "gifted" })).toEqual({ ok: false, error: "Choose the member who gave it." });
    expect(await addSponsoredAccess(ADA, { ...period, kind: "gifted", giverMemberId: "not-an-id" })).toEqual({ ok: false, error: "Choose the member who gave it." });
    expect(await addSponsoredAccess(ADA, { ...period, kind: "gifted", giverMemberId: "mbr_ZZZZZZZZZZZZ" })).toEqual({ ok: false, error: "The giver is not a member any more. Choose them again." });
    expect(await addSponsoredAccess("mbr_ZZZZZZZZZZZZ", period)).toEqual({ ok: false, error: "Member not found." });
    expect(await addSponsoredAccess("../etc", period)).toEqual({ ok: false, error: "Member not found." });
    expect(rows()).toEqual([]);
  });

  it("add a gift with a giver", async () => {
    expect(await addSponsoredAccess(ADA, { ...period, kind: "gifted", giverMemberId: BEA })).toMatchObject({ ok: true });
    expect(rows()[0]).toMatchObject({ kind: "gifted", giver_member_id: BEA });
  });

  it("change a row, checking it the same way", async () => {
    const { id } = (await addSponsoredAccess(ADA, period)) as { id: string };
    expect(await updateSponsoredAccess(id, { ...period, endsOn: "2026-02-01" })).toEqual({ ok: false, error: "The last day can't be before the first." });
    expect(await updateSponsoredAccess(id, { ...period, endsOn: "2026-04-30", note: "Agreed by phone" })).toEqual({ ok: true, id });
    expect(rows()[0]).toMatchObject({ ends_on: "2026-04-30", note: "Agreed by phone" });
    expect(await updateSponsoredAccess("spon_ZZZZZZZZZZZZ", period)).toEqual({ ok: false, error: "Not found. Reload the page." });
    expect(await updateSponsoredAccess("brak_AAAAAAAAAAA1", period)).toEqual({ ok: false, error: "Not found. Reload the page." });
  });

  it("end a current period today, as an Eastern day", async () => {
    const { id } = (await addSponsoredAccess(ADA, period)) as { id: string };
    expect(await endSponsoredAccess(id)).toEqual({ ok: true, id });
    expect(rows()[0].ends_on).toBe("2026-05-20");
    expect(await endSponsoredAccess(id)).toEqual({ ok: false, error: "It already ended on 2026-05-20." });
  });

  it("refuse to end a period that has not started, a purchase, or a row that is gone", async () => {
    const future = (await addSponsoredAccess(ADA, { ...period, startsOn: "2026-06-01" })) as { id: string };
    expect(await endSponsoredAccess(future.id)).toEqual({ ok: false, error: "It hasn't started yet. Delete it instead." });
    const course = (await addSponsoredAccess(ADA, { covers: "course", kajabiPurchaseId: "kp_1", kind: "comped" })) as { id: string };
    expect(await endSponsoredAccess(course.id)).toEqual({ ok: false, error: "Only a membership period can be ended." });
    expect(await endSponsoredAccess("spon_ZZZZZZZZZZZZ")).toEqual({ ok: false, error: "Not found. Reload the page." });
    expect(await endSponsoredAccess("nope")).toEqual({ ok: false, error: "Not found. Reload the page." });
  });

  it("delete a row; deleting one that is gone is not an error", async () => {
    const { id } = (await addSponsoredAccess(ADA, period)) as { id: string };
    expect(await deleteSponsoredAccess(id)).toEqual({ ok: true });
    expect(rows()).toEqual([]);
    expect(await deleteSponsoredAccess(id)).toEqual({ ok: true });
    expect(await deleteSponsoredAccess("nope")).toEqual({ ok: false, error: "Not found. Reload the page." });
  });

  it("delete an event ticket row without leaving the old comped source on the attendee row to read as a fallback, and keep a transferred one", async () => {
    const EVENT = "evt_AAAAAAAAAAA1";
    own.eventAttendees.push(
      { id: "a1", event_id: EVENT, member_id: ADA, created_at: "2026-01-01T00:00:00Z", created_by: null, ticket_source: "comped", ticket_giver_id: null } as never,
      { id: "a2", event_id: EVENT, member_id: BEA, created_at: "2026-01-01T00:00:00Z", created_by: null, ticket_source: "transferred", ticket_from_event_id: "evt_AAAAAAAAAAA2" } as never
    );
    const ticket = { covers: "event" as const, eventId: EVENT, kind: "comped" as const };
    const adas = (await addSponsoredAccess(ADA, ticket)) as { id: string };
    const beas = (await addSponsoredAccess(BEA, ticket)) as { id: string };
    expect(await deleteSponsoredAccess(adas.id)).toEqual({ ok: true });
    expect(await deleteSponsoredAccess(beas.id)).toEqual({ ok: true });
    expect(own.eventAttendees.map((a) => a.ticket_source)).toEqual([null, "transferred"]);
  });

  it("accept only spon_ ids: the earlier supa_ prefix is not an id any more", async () => {
    const { id } = (await addSponsoredAccess(ADA, period)) as { id: string };
    expect(id).toMatch(/^spon_/);
    const old = "supa_" + id.slice(5);
    const notFound = { ok: false, error: "Not found. Reload the page." };
    expect(await updateSponsoredAccess(old, { ...period, note: "Agreed by phone" })).toEqual(notFound);
    expect(await endSponsoredAccess(old)).toEqual(notFound);
    expect(await deleteSponsoredAccess(old)).toEqual(notFound);
    expect(rows()).toHaveLength(1);
  });

  it("say they couldn't save when the database fails, without its message", async () => {
    const { id } = (await addSponsoredAccess(ADA, period)) as { id: string };
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const broken = new Proxy(own, {
      get(target, key) {
        if (key === "sponsoredAccess" || key === "members") throw new Error("connection lost");
        return Reflect.get(target, key);
      },
    });
    own = broken;
    expect(await addSponsoredAccess(ADA, period)).toEqual({ ok: false, error: "Couldn't save. Try again." });
    expect(await updateSponsoredAccess(id, period)).toEqual({ ok: false, error: "Couldn't save. Try again." });
    expect(await endSponsoredAccess(id)).toEqual({ ok: false, error: "Couldn't end it. Try again." });
    expect(await deleteSponsoredAccess(id)).toEqual({ ok: false, error: "Couldn't delete it. Try again." });
    spy.mockRestore();
  });
});

describe("ending a period late in the evening", () => {
  // 23:30 Eastern on 2026-05-20 is already the 21st in UTC: the period ends on the Eastern day.
  useFakeClock(() => Date.parse("2026-05-21T03:30:00Z"));

  it("ends it on the Eastern day, not the server's", async () => {
    const { id } = (await addSponsoredAccess(ADA, period)) as { id: string };
    expect(await endSponsoredAccess(id)).toEqual({ ok: true, id });
    expect(rows()[0].ends_on).toBe("2026-05-20");
  });
});

describe("ending a period just after midnight", () => {
  // 00:30 Eastern on 2026-05-21.
  useFakeClock(() => Date.parse("2026-05-21T04:30:00Z"));

  it("ends it on the new Eastern day", async () => {
    const { id } = (await addSponsoredAccess(ADA, period)) as { id: string };
    expect(await endSponsoredAccess(id)).toEqual({ ok: true, id });
    expect(rows()[0].ends_on).toBe("2026-05-21");
  });
});
