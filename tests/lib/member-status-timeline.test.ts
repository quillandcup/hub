import { describe, expect, it, vi } from "vitest";
import { InMemoryDataset } from "@/lib/data/in-memory";
import { createInMemoryRepos } from "@/lib/data/repos";
import { memberStatusTimeline, recomputeMemberStatus } from "@/lib/member-status";
import { parseDateOnly } from "@/lib/member-tenure";

const ADA = "mbr_AAAAAAAAAAA1";
const hiatus = (start: string, end: string | null) =>
  ({ id: "hia_AAAAAAAAAAA1", member_id: ADA, start_date: start, end_date: end, reason: null, notes: null, created_at: null, created_by: null, updated_at: "2026-01-01T00:00:00Z" }) as never;

function repos(setup: (data: InMemoryDataset) => void = () => {}) {
  const data = new InMemoryDataset({ members: [{ id: ADA, name: "Ada Example", email: "ada@example.test" }] });
  setup(data);
  return { data, repos: createInMemoryRepos(data) };
}

describe("memberStatusTimeline", () => {
  it("answers null for a member who does not exist", async () => {
    expect(await memberStatusTimeline(repos().repos, "mbr_ZZZZZZZZZZZZ")).toBeNull();
  });

  it("reads a member with no history as a lead at any time", async () => {
    const timeline = await memberStatusTimeline(repos().repos, ADA);
    expect(timeline?.statusAt(new Date("2026-03-01T00:00:00Z"))).toBe("lead");
  });

  it("reads a program as active while it runs and cancelled after, and a hiatus as on hiatus with its own start and end", async () => {
    const { repos: r } = repos((data) => {
      data.programs = [{ id: "prog_AAAAAAAAAAA1", name: "Example Program", includes_membership: false }] as never;
      data.programCohorts = [{ id: "coh_AAAAAAAAAAA1", program_id: "prog_AAAAAAAAAAA1", starts_at: "2026-01-01", expires_at: "2026-06-30" }] as never;
      data.programEnrollments = [{ id: "enr_AAAAAAAAAAA1", member_id: ADA, cohort_id: "coh_AAAAAAAAAAA1", created_at: "2026-01-01T00:00:00Z" }] as never;
      data.memberHiatuses = [hiatus("2026-03-01", "2026-03-31")];
    });
    const timeline = await memberStatusTimeline(r, ADA);

    expect(timeline?.statusAt(new Date("2026-02-15T12:00:00Z"))).toBe("active");
    expect(timeline?.statusAt(new Date("2026-03-15T12:00:00Z"))).toBe("on_hiatus");
    expect(timeline?.statusAt(new Date("2026-05-15T12:00:00Z"))).toBe("active");
    expect(timeline?.statusAt(new Date("2026-08-15T12:00:00Z"))).toBe("cancelled");
  });

  describe("firstLapse", () => {
    const withProgram = (data: InMemoryDataset, hiatuses: ReturnType<typeof hiatus>[] = []) => {
      data.programs = [{ id: "prog_AAAAAAAAAAA1", name: "Example Program", includes_membership: false }] as never;
      data.programCohorts = [{ id: "coh_AAAAAAAAAAA1", program_id: "prog_AAAAAAAAAAA1", starts_at: "2026-01-01", expires_at: "2026-06-30" }] as never;
      data.programEnrollments = [{ id: "enr_AAAAAAAAAAA1", member_id: ADA, cohort_id: "coh_AAAAAAAAAAA1", created_at: "2026-01-01T00:00:00Z" }] as never;
      data.memberHiatuses = hiatuses;
    };
    const at = (day: string) => new Date(`${day}T12:00:00Z`);

    it("finds the first hiatus after a moment, even though they came back, and then the end of the membership", async () => {
      const { repos: r } = repos((data) => withProgram(data, [hiatus("2026-03-01", "2026-03-31")]));
      const timeline = await memberStatusTimeline(r, ADA);

      expect(timeline?.firstLapse(at("2026-02-01"), at("2027-01-01"))).toMatchObject({ status: "on_hiatus" });
      // Date-only history starts at the local midnight of its day (parseDateOnly), as the Membership Timeline reads it.
      expect(timeline?.firstLapse(at("2026-02-01"), at("2027-01-01"))?.at.getTime()).toBe(parseDateOnly("2026-03-01").getTime());
      const later = timeline?.firstLapse(at("2026-03-05"), at("2027-01-01"));
      expect(later).toMatchObject({ status: "cancelled" }); // the program ran out on Jun 30 with nothing after it
      expect(later?.at.getTime()).toBe(parseDateOnly("2026-06-30").getTime());
    });

    it("answers null before anything happened, after it all, or for a member with no history", async () => {
      const { repos: r } = repos((data) => withProgram(data, [hiatus("2026-03-01", "2026-03-31")]));
      const timeline = await memberStatusTimeline(r, ADA);

      expect(timeline?.firstLapse(at("2026-02-01"), at("2026-02-20"))).toBeNull(); // until is before it
      expect(timeline?.firstLapse(at("2026-07-15"), at("2027-01-01"))).toBeNull(); // after the last one
      expect(await (await memberStatusTimeline(repos().repos, ADA))?.firstLapse(at("2026-01-01"), at("2027-01-01"))).toBeNull();
    });

    it("counts only what has happened by `until`, and a lapse exactly at `until`", async () => {
      const { repos: r } = repos((data) => withProgram(data));
      const timeline = await memberStatusTimeline(r, ADA);
      const end = parseDateOnly("2026-06-30");
      expect(timeline?.firstLapse(at("2026-02-01"), new Date(end.getTime() - 1))).toBeNull();
      expect(timeline?.firstLapse(at("2026-02-01"), end)).toMatchObject({ status: "cancelled" });
    });

    it("never reports staff as lapsing", async () => {
      const data = new InMemoryDataset({ members: [{ id: ADA, name: "Ada Example", email: "ada@example.test", staffRole: "staff" }] });
      data.memberHiatuses = [hiatus("2026-03-01", null)];
      const timeline = await memberStatusTimeline(createInMemoryRepos(data), ADA);
      expect(timeline?.firstLapse(at("2026-01-01"), at("2027-01-01"))).toBeNull();
    });
  });

  describe("a membership granted in Kajabi (no purchase)", () => {
    const holder = (extra: Record<string, unknown> = {}) => ({
      offer_kajabi_id: "off_member",
      contact_kajabi_id: "con_ada",
      first_seen_at: "2026-02-10T15:00:00Z",
      fetched_at: "2026-02-10T15:00:00Z",
      granted_on: "2026-02-01",
      deleted_at: null,
      ...extra,
    });
    const granted = (holderExtra: Record<string, unknown> = {}, hiatuses: ReturnType<typeof hiatus>[] = []) =>
      repos((data) => {
        data.kajabiOffers = [{ kajabi_offer_id: "off_member", name: "Yes, girl! I see you!", data: { attributes: { subscription: true } } }] as never;
        data.kajabiContacts = [{ kajabi_contact_id: "con_ada", email: "ada@example.test", name: "Ada Example" }] as never;
        data.kajabiOfferHolders = [holder(holderExtra)] as never;
        data.memberHiatuses = hiatuses;
      });
    const at = (day: string) => new Date(`${day}T12:00:00Z`);

    it("is not active before the grant day and active from it on, as the cached status says", async () => {
      const { repos: r } = granted();
      const timeline = await memberStatusTimeline(r, ADA);
      expect(timeline?.statusAt(at("2026-01-15"))).not.toBe("active");
      expect(timeline?.statusAt(at("2026-03-15"))).toBe("active");
      expect(await recomputeMemberStatus(r, ADA)).toBe("active");
      expect((await r.members.byId(ADA))?.status).toBe("active");
    });

    it("lets a hiatus win over the grant", async () => {
      const { repos: r } = granted({}, [hiatus("2026-03-01", null)]);
      expect((await memberStatusTimeline(r, ADA))?.statusAt(at("2026-03-15"))).toBe("on_hiatus");
    });

    it("bans the login when the member goes on hiatus and lifts it when they are active again, and a failing sync never fails the status", async () => {
      const { repos: r, data } = granted({}, [hiatus("2026-03-01", null)]);
      expect(await recomputeMemberStatus(r, ADA, r)).toBe("on_hiatus");
      const login = data.authUsers.find((u) => u.email === "ada@example.test");
      expect(login?.bannedUntil).toBeTruthy();
      data.memberHiatuses = [];
      expect(await recomputeMemberStatus(r, ADA, r)).toBe("active");
      expect(data.authUsers.find((u) => u.id === login!.id)?.bannedUntil).toBeNull();

      vi.spyOn(console, "error").mockImplementation(() => {});
      vi.spyOn(r.authUsers, "all").mockRejectedValue(new Error("boom"));
      vi.spyOn(r.authUsers, "byId").mockRejectedValue(new Error("boom"));
      expect(await recomputeMemberStatus(r, ADA, r)).toBe("active");
    });

    it("reads a revoked grant as cancelled after it ended, not as a lead", async () => {
      const { repos: r } = granted({ deleted_at: "2026-03-01T15:00:00Z" });
      const timeline = await memberStatusTimeline(r, ADA);
      expect(timeline?.statusAt(at("2026-02-15"))).toBe("active");
      expect(timeline?.statusAt(at("2026-04-15"))).toBe("cancelled");
    });
  });

  it("reads staff as active whatever their history says", async () => {
    const data = new InMemoryDataset({ members: [{ id: ADA, name: "Ada Example", email: "ada@example.test", staffRole: "staff" }] });
    data.memberHiatuses = [hiatus("2000-01-01", null)];
    const timeline = await memberStatusTimeline(createInMemoryRepos(data), ADA);
    expect(timeline?.statusAt(new Date("2026-03-15T12:00:00Z"))).toBe("active");
  });

  it("is the same answer recomputeMemberStatus caches for now", async () => {
    const { repos: r, data } = repos((d) => {
      d.memberHiatuses = [hiatus("2000-01-01", null)];
    });
    expect(await recomputeMemberStatus(r, ADA)).toBe("on_hiatus");
    expect(data.members[0].status).toBe("on_hiatus");
    expect(await recomputeMemberStatus(r, "mbr_ZZZZZZZZZZZZ")).toBeNull();
  });
});
