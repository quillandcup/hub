import { describe, it, expect } from "vitest";
import type { SponsoredAccessRepository } from "@/lib/data/sponsored-access";
import type { SponsoredAccessInput } from "@/lib/sponsored-access";

export type SponsoredAccessContractContext = {
  repo: () => SponsoredAccessRepository;
  /** Three members that exist and have no sponsored access yet: the member, a giver and another member. */
  members: [string, string, string];
  /** An auth user id to record as who added a row. */
  staff: string;
  /** An event that exists. */
  eventId: string;
};

const period = (extra: Partial<SponsoredAccessInput> = {}): SponsoredAccessInput => ({
  covers: "membership",
  startsOn: "2026-06-01",
  endsOn: "2026-08-31",
  kajabiPurchaseId: null,
  eventId: null,
  kind: "comped",
  giverMemberId: null,
  inExchangeFor: "hosting the spring retreat",
  note: "Agreed by phone",
  ...extra,
});

/** Behavior every `SponsoredAccessRepository` must have; run against the in-memory twin (unit) and Supabase (db). */
export function defineSponsoredAccessContract(name: string, setup: () => SponsoredAccessContractContext) {
  describe(`${name} (SponsoredAccessRepository contract)`, () => {
    it("adds a membership period and reads it back as recorded", async () => {
      const ctx = setup();
      const [ada] = ctx.members;
      const id = await ctx.repo().add(ada, period(), ctx.staff);
      expect(id).toMatch(/^spon_/);
      expect(await ctx.repo().byId(id)).toMatchObject({
        id,
        memberId: ada,
        covers: "membership",
        startsOn: "2026-06-01",
        endsOn: "2026-08-31",
        kajabiPurchaseId: null,
        eventId: null,
        kind: "comped",
        giverMemberId: null,
        inExchangeFor: "hosting the spring retreat",
        note: "Agreed by phone",
        createdBy: ctx.staff,
      });
    });

    it("adds a gift of a purchase and an event, and lists one member's rows newest period first, purchases after", async () => {
      const ctx = setup();
      const [ada, bea] = ctx.members;
      const older = await ctx.repo().add(ada, period({ startsOn: "2025-01-01", endsOn: "2025-03-31" }), ctx.staff);
      const course = await ctx.repo().add(ada, period({ covers: "course", startsOn: null, endsOn: null, kajabiPurchaseId: "kp_contract_1", kind: "gifted", giverMemberId: bea }), ctx.staff);
      const newer = await ctx.repo().add(ada, period({ startsOn: "2026-01-01", endsOn: null }), ctx.staff);
      const event = await ctx.repo().add(ada, period({ covers: "event", startsOn: null, endsOn: null, eventId: ctx.eventId }), null);
      const rows = await ctx.repo().ofMember(ada);
      expect(rows.map((r) => r.id).slice(0, 2)).toEqual([newer, older]);
      expect(new Set(rows.slice(2).map((r) => r.id))).toEqual(new Set([course, event]));
      expect(rows.find((r) => r.id === course)).toMatchObject({ kind: "gifted", giverMemberId: bea, kajabiPurchaseId: "kp_contract_1" });
      expect(rows.find((r) => r.id === event)).toMatchObject({ eventId: ctx.eventId, createdBy: null });
    });

    it("lists every member's rows, by member", async () => {
      const ctx = setup();
      const [ada, , cy] = ctx.members;
      const a = await ctx.repo().add(ada, period(), ctx.staff);
      const c = await ctx.repo().add(cy, period(), ctx.staff);
      const all = await ctx.repo().all();
      expect(new Set(all.filter((r) => r.id === a || r.id === c).map((r) => r.memberId))).toEqual(new Set([ada, cy]));
      // Grouped by member: a member's rows are next to each other. Not which member comes first, since that follows the
      // database's collation (en_US on the local stack, where mixed-case ids do not sort by code unit as in memory).
      const runs = all.map((r) => r.memberId).filter((m, i, list) => i === 0 || list[i - 1] !== m);
      expect(runs.length).toBe(new Set(runs).size);
    });

    it("changes, ends and removes a row, and says when there was none", async () => {
      const ctx = setup();
      const [ada, bea] = ctx.members;
      const id = await ctx.repo().add(ada, period({ endsOn: null }), ctx.staff);
      expect(await ctx.repo().update(id, period({ kind: "gifted", giverMemberId: bea, endsOn: null, inExchangeFor: null, note: null }))).toBe(true);
      expect(await ctx.repo().byId(id)).toMatchObject({ kind: "gifted", giverMemberId: bea, endsOn: null, inExchangeFor: null, note: null });
      expect(await ctx.repo().end(id, "2026-07-15")).toBe(true);
      expect((await ctx.repo().byId(id))?.endsOn).toBe("2026-07-15");
      expect(await ctx.repo().remove(id)).toBe(true);
      expect(await ctx.repo().byId(id)).toBeNull();
      expect(await ctx.repo().remove(id)).toBe(false);
      expect(await ctx.repo().update(id, period())).toBe(false);
      expect(await ctx.repo().end(id, "2026-07-15")).toBe(false);
    });

    it("refuses what the database refuses: dates out of order, a period with a purchase, a purchase with no reference, an event id on a course, the member as their own giver, an unknown member", async () => {
      const ctx = setup();
      const [ada] = ctx.members;
      await expect(ctx.repo().add(ada, period({ startsOn: "2026-06-01", endsOn: "2026-05-31" }), ctx.staff)).rejects.toThrow();
      await expect(ctx.repo().add(ada, period({ kajabiPurchaseId: "kp_1" }), ctx.staff)).rejects.toThrow();
      await expect(ctx.repo().add(ada, period({ startsOn: null }), ctx.staff)).rejects.toThrow();
      await expect(ctx.repo().add(ada, period({ covers: "program", startsOn: null, endsOn: null }), ctx.staff)).rejects.toThrow();
      await expect(ctx.repo().add(ada, period({ covers: "course", startsOn: null, endsOn: null, kajabiPurchaseId: "kp_1", eventId: ctx.eventId }), ctx.staff)).rejects.toThrow();
      await expect(ctx.repo().add(ada, period({ kind: "gifted", giverMemberId: ada }), ctx.staff)).rejects.toThrow();
      await expect(ctx.repo().add("mbr_ZZZZZZZZZZZZ", period(), ctx.staff)).rejects.toThrow();
      expect(await ctx.repo().ofMember(ada)).toEqual([]);
    });

    it("moves a merged member's rows and gifts to the kept member, and clears the giver of a gift between the two", async () => {
      const ctx = setup();
      const [keep, dup, cy] = ctx.members;
      const purchase = (kajabiPurchaseId: string, giverMemberId: string | null) =>
        period({ covers: "course", startsOn: null, endsOn: null, kajabiPurchaseId, kind: giverMemberId ? "gifted" : "comped", giverMemberId });
      const dupsPeriod = await ctx.repo().add(dup, period(), ctx.staff);
      const dupGaveCy = await ctx.repo().add(cy, purchase("kp_merge_1", dup), ctx.staff);
      const dupGaveKeep = await ctx.repo().add(keep, purchase("kp_merge_2", dup), ctx.staff);
      const keepGaveDup = await ctx.repo().add(dup, purchase("kp_merge_3", keep), ctx.staff);
      const cysOwn = await ctx.repo().add(cy, period(), ctx.staff);

      expect(await ctx.repo().moveMember(dup, keep)).toBe(4);

      expect(await ctx.repo().ofMember(dup)).toEqual([]);
      expect(await ctx.repo().byId(dupsPeriod)).toMatchObject({ memberId: keep, kind: "comped", giverMemberId: null, note: "Agreed by phone" });
      expect(await ctx.repo().byId(dupGaveCy)).toMatchObject({ memberId: cy, kind: "gifted", giverMemberId: keep });
      // One of the two gave the other: after the merge they are one person, so the row keeps its kind and loses the link.
      expect(await ctx.repo().byId(dupGaveKeep)).toMatchObject({ memberId: keep, kind: "gifted", giverMemberId: null });
      expect(await ctx.repo().byId(keepGaveDup)).toMatchObject({ memberId: keep, kind: "gifted", giverMemberId: null });
      expect(await ctx.repo().byId(cysOwn)).toMatchObject({ memberId: cy, giverMemberId: null });
      expect(new Set((await ctx.repo().ofMember(keep)).map((r) => r.id))).toEqual(new Set([dupsPeriod, dupGaveKeep, keepGaveDup]));

      expect(await ctx.repo().moveMember(dup, keep)).toBe(0);
    });

    it("lists the rows that cover an event, every member's, and only those", async () => {
      const ctx = setup();
      const [ada, bea, cy] = ctx.members;
      const ticket = (extra: Partial<SponsoredAccessInput> = {}) => period({ covers: "event", startsOn: null, endsOn: null, eventId: ctx.eventId, inExchangeFor: null, note: "Moved from the ticket list", ...extra });
      const adas = await ctx.repo().add(ada, ticket(), ctx.staff);
      const beas = await ctx.repo().add(bea, ticket({ kind: "gifted", giverMemberId: cy }), ctx.staff);
      const course = await ctx.repo().add(cy, period({ covers: "course", startsOn: null, endsOn: null, kajabiPurchaseId: "kp_event_contract" }), ctx.staff);
      const onlyPurchase = await ctx.repo().add(cy, period({ covers: "event", startsOn: null, endsOn: null, kajabiPurchaseId: "kp_event_contract_2" }), ctx.staff);
      await ctx.repo().add(cy, period(), ctx.staff);

      const ofEvent = await ctx.repo().ofEvent(ctx.eventId);
      // The event is shared with the other tests, so look at these rows, not the whole list.
      const ids = ofEvent.map((r) => r.id);
      expect(ids).toEqual(expect.arrayContaining([adas, beas]));
      expect(ids).not.toContain(course);
      expect(ids).not.toContain(onlyPurchase);
      expect(ofEvent.every((r) => r.covers === "event" && r.eventId === ctx.eventId)).toBe(true);
      expect(ofEvent.find((r) => r.id === beas)).toMatchObject({ covers: "event", eventId: ctx.eventId, kind: "gifted", giverMemberId: cy, memberId: bea });

      const all = (await ctx.repo().allEventRows()).map((r) => r.id);
      expect(all).toEqual(expect.arrayContaining([adas, beas]));
      expect(all).not.toContain(course);
      expect(all).not.toContain(onlyPurchase);
      expect(await ctx.repo().ofEvent("evt_ZZZZZZZZZZZZ")).toEqual([]);
    });

    it("refuses a change that breaks a rule, and keeps the row as it was", async () => {
      const ctx = setup();
      const [ada] = ctx.members;
      const id = await ctx.repo().add(ada, period(), ctx.staff);
      await expect(ctx.repo().end(id, "2026-05-01")).rejects.toThrow();
      await expect(ctx.repo().update(id, period({ endsOn: "2026-01-01" }))).rejects.toThrow();
      expect((await ctx.repo().byId(id))?.endsOn).toBe("2026-08-31");
    });
  });
}
