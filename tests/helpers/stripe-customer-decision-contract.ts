import { describe, it, expect } from "vitest";
import { StripeCustomerDecisionConflict, type NewStripeCustomerDecision, type StripeCustomerDecisionRepository } from "@/lib/data/stripe-customer-decisions";

export type StripeCustomerDecisionContractContext = {
  repo: () => StripeCustomerDecisionRepository;
  /** Two members that exist. */
  members: [string, string];
  /** A person who can be recorded as having decided (an auth user id). */
  staff: string;
  /** Stripe customer ids are unique to this run, so rows left behind by an earlier run never meet these. */
  prefix: string;
};

/** Behavior every `StripeCustomerDecisionRepository` must have; run against the in-memory twin (unit) and Supabase (db). */
export function defineStripeCustomerDecisionContract(name: string, setup: () => StripeCustomerDecisionContractContext) {
  describe(`${name} (StripeCustomerDecisionRepository contract)`, () => {
    const memberDecision = (ctx: StripeCustomerDecisionContractContext, suffix: string, memberId = ctx.members[0]): NewStripeCustomerDecision => ({
      stripeCustomerId: `cus_TEST${ctx.prefix}${suffix}`,
      kind: "member",
      memberId,
      note: null,
      decidedBy: ctx.staff,
    });
    const notMember = (
      ctx: StripeCustomerDecisionContractContext,
      suffix: string,
      extra: { reason?: "test" | "deleted_no_activity" | "one_off_buyer" | "other"; note?: string | null } = {}
    ): NewStripeCustomerDecision => ({
      stripeCustomerId: `cus_TEST${ctx.prefix}${suffix}`,
      kind: "not_member",
      reason: extra.reason ?? "test",
      note: extra.note === undefined ? "Checkout trial" : extra.note,
      decidedBy: ctx.staff,
    });
    const mine = async (ctx: StripeCustomerDecisionContractContext) => (await ctx.repo().all()).filter((d) => d.stripeCustomerId.startsWith(`cus_TEST${ctx.prefix}`));

    it("returns a member decision as it was recorded", async () => {
      const ctx = setup();
      await ctx.repo().add(memberDecision(ctx, "m1"));
      expect(await mine(ctx)).toEqual([
        expect.objectContaining({ stripeCustomerId: `cus_TEST${ctx.prefix}m1`, kind: "member", memberId: ctx.members[0], reason: null, note: null, decidedBy: ctx.staff }),
      ]);
    });

    it("returns a not-a-member decision with its reason and note, and no member", async () => {
      const ctx = setup();
      await ctx.repo().add(notMember(ctx, "n1"));
      expect(await mine(ctx)).toEqual([expect.objectContaining({ kind: "not_member", memberId: null, reason: "test", note: "Checkout trial" })]);
    });

    it("lists decisions in customer id order", async () => {
      const ctx = setup();
      await ctx.repo().add(notMember(ctx, "l-b"));
      await ctx.repo().add(memberDecision(ctx, "l-a"));
      expect((await mine(ctx)).map((d) => d.stripeCustomerId)).toEqual([`cus_TEST${ctx.prefix}l-a`, `cus_TEST${ctx.prefix}l-b`]);
    });

    it("allows one decision per customer, either kind, and keeps the first", async () => {
      const ctx = setup();
      await ctx.repo().add(memberDecision(ctx, "once"));
      await expect(ctx.repo().add(memberDecision(ctx, "once", ctx.members[1]))).rejects.toBeInstanceOf(StripeCustomerDecisionConflict);
      await expect(ctx.repo().add(notMember(ctx, "once"))).rejects.toBeInstanceOf(StripeCustomerDecisionConflict);
      expect(await mine(ctx)).toEqual([expect.objectContaining({ kind: "member", memberId: ctx.members[0] })]);
    });

    it("undoes a decision once, and the customer can be decided about again", async () => {
      const ctx = setup();
      await ctx.repo().add(notMember(ctx, "undo"));
      expect(await ctx.repo().remove(`cus_TEST${ctx.prefix}undo`)).toBe(true);
      expect(await mine(ctx)).toEqual([]);
      expect(await ctx.repo().remove(`cus_TEST${ctx.prefix}undo`)).toBe(false);
      await ctx.repo().add(memberDecision(ctx, "undo"));
      expect(await mine(ctx)).toEqual([expect.objectContaining({ kind: "member" })]);
    });

    it("refuses reason other without a note, a member that does not exist, and a blank customer id", async () => {
      const ctx = setup();
      await expect(ctx.repo().add(notMember(ctx, "other", { reason: "other", note: null }))).rejects.toThrow();
      await expect(ctx.repo().add(memberDecision(ctx, "ghost", "mbr_ZZZZZZZZZZZZ"))).rejects.toThrow();
      await expect(ctx.repo().add({ ...notMember(ctx, "blank"), stripeCustomerId: "  " })).rejects.toThrow();
      expect(await mine(ctx)).toEqual([]);
    });

    it("moves a member's decisions to another member in a merge, and leaves the others alone", async () => {
      const ctx = setup();
      await ctx.repo().add(memberDecision(ctx, "mv1", ctx.members[0]));
      await ctx.repo().add(memberDecision(ctx, "mv2", ctx.members[1]));
      await ctx.repo().add(notMember(ctx, "mv3"));
      // At least the one just added: the members are shared with the other tests of a run, whose decisions move too.
      expect(await ctx.repo().moveMember(ctx.members[0], ctx.members[1])).toBeGreaterThanOrEqual(1);
      expect((await mine(ctx)).map((d) => [d.stripeCustomerId.slice(-3), d.memberId])).toEqual([
        ["mv1", ctx.members[1]],
        ["mv2", ctx.members[1]],
        ["mv3", null],
      ]);
      expect(await ctx.repo().moveMember(ctx.members[0], ctx.members[1])).toBe(0);
    });
  });
}
