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
  sponsor: "quill_and_cup",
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
        sponsor: "quill_and_cup",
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
      const course = await ctx.repo().add(ada, period({ covers: "course", startsOn: null, endsOn: null, kajabiPurchaseId: "kp_contract_1", sponsor: "member", giverMemberId: bea }), ctx.staff);
      const newer = await ctx.repo().add(ada, period({ startsOn: "2026-01-01", endsOn: null }), ctx.staff);
      const event = await ctx.repo().add(ada, period({ covers: "event", startsOn: null, endsOn: null, eventId: ctx.eventId }), null);
      const rows = await ctx.repo().ofMember(ada);
      expect(rows.map((r) => r.id).slice(0, 2)).toEqual([newer, older]);
      expect(new Set(rows.slice(2).map((r) => r.id))).toEqual(new Set([course, event]));
      expect(rows.find((r) => r.id === course)).toMatchObject({ sponsor: "member", giverMemberId: bea, kajabiPurchaseId: "kp_contract_1" });
      expect(rows.find((r) => r.id === event)).toMatchObject({ eventId: ctx.eventId, createdBy: null });
    });

    it("lists every member's rows, by member", async () => {
      const ctx = setup();
      const [ada, , cy] = ctx.members;
      const a = await ctx.repo().add(ada, period(), ctx.staff);
      const c = await ctx.repo().add(cy, period(), ctx.staff);
      const mine = (await ctx.repo().all()).filter((r) => r.id === a || r.id === c);
      expect(mine.map((r) => r.memberId)).toEqual([ada, cy].sort());
    });

    it("changes, ends and removes a row, and says when there was none", async () => {
      const ctx = setup();
      const [ada, bea] = ctx.members;
      const id = await ctx.repo().add(ada, period({ endsOn: null }), ctx.staff);
      expect(await ctx.repo().update(id, period({ sponsor: "member", giverMemberId: bea, endsOn: null, inExchangeFor: null, note: null }))).toBe(true);
      expect(await ctx.repo().byId(id)).toMatchObject({ sponsor: "member", giverMemberId: bea, endsOn: null, inExchangeFor: null, note: null });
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
      await expect(ctx.repo().add(ada, period({ sponsor: "member", giverMemberId: ada }), ctx.staff)).rejects.toThrow();
      await expect(ctx.repo().add("mbr_ZZZZZZZZZZZZ", period(), ctx.staff)).rejects.toThrow();
      expect(await ctx.repo().ofMember(ada)).toEqual([]);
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
