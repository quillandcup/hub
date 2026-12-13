import { describe, it, expect } from "vitest";
import { SettlementConflict, type BillingSettlementRepository, type NewSettlement } from "@/lib/data/billing-settlements";

export type BillingSettlementContractContext = {
  repo: () => BillingSettlementRepository;
  /** Two members that exist. */
  members: [string, string];
  /** A person who can be recorded as having confirmed or undone a link (an auth user id). */
  staff: string;
  /** Invoice ids are unique to this run, so rows left behind by an earlier run (nothing deletes a link) never meet these. */
  keyPrefix: string;
};

/** Behavior every `BillingSettlementRepository` must have; run against the in-memory twin (unit) and Supabase (db). */
export function defineBillingSettlementContract(name: string, setup: () => BillingSettlementContractContext) {
  describe(`${name} (BillingSettlementRepository contract)`, () => {
    const link = (ctx: BillingSettlementContractContext, catchUp: string, settled: string, extra: Partial<NewSettlement> = {}): NewSettlement => ({
      memberId: ctx.members[0],
      settlingInvoiceId: `${ctx.keyPrefix}_${catchUp}`,
      settledInvoiceId: `${ctx.keyPrefix}_${settled}`,
      settlingAmountCents: 9400,
      settledAmountCents: 4700,
      confirmedBy: ctx.staff,
      ...extra,
    });
    const mine = async (ctx: BillingSettlementContractContext) => (await ctx.repo().active()).filter((r) => r.settlingInvoiceId.startsWith(`${ctx.keyPrefix}_`));

    it("returns a confirmed link as it was recorded, for the member", async () => {
      const ctx = setup();
      await ctx.repo().addAll([link(ctx, "catch1", "may"), link(ctx, "catch1", "jun")]);
      const rows = await mine(ctx);
      expect(rows.map((r) => r.settledInvoiceId)).toEqual([`${ctx.keyPrefix}_jun`, `${ctx.keyPrefix}_may`]);
      expect(rows[0]).toMatchObject({ memberId: ctx.members[0], settlingInvoiceId: `${ctx.keyPrefix}_catch1`, settlingAmountCents: 9400, settledAmountCents: 4700, confirmedBy: ctx.staff });
      expect(rows[0].confirmedAt).toBeTruthy();
      expect((await ctx.repo().activeOfMember(ctx.members[0])).filter((r) => r.settlingInvoiceId.startsWith(`${ctx.keyPrefix}_`))).toHaveLength(2);
      expect((await ctx.repo().activeOfMember(ctx.members[1])).filter((r) => r.settlingInvoiceId.startsWith(`${ctx.keyPrefix}_`))).toEqual([]);
    });

    it("adding nothing is fine", async () => {
      await expect(setup().repo().addAll([])).resolves.toBeUndefined();
    });

    it("refuses a second active link for a settled invoice, and writes none of the batch", async () => {
      const ctx = setup();
      await ctx.repo().addAll([link(ctx, "catch2", "aug")]);
      await expect(ctx.repo().addAll([link(ctx, "catch3", "sep"), link(ctx, "catch3", "aug")])).rejects.toBeInstanceOf(SettlementConflict);
      const rows = await mine(ctx);
      expect(rows.filter((r) => r.settlingInvoiceId.endsWith("catch3"))).toEqual([]);
    });

    it("refuses a link of an invoice to itself", async () => {
      const ctx = setup();
      await expect(ctx.repo().addAll([link(ctx, "same", "same")])).rejects.toThrow();
    });

    it("undoes the links of one catch-up invoice, counts them, and lets the invoices be linked again", async () => {
      const ctx = setup();
      await ctx.repo().addAll([link(ctx, "catch4", "oct"), link(ctx, "catch4", "nov")]);
      expect(await ctx.repo().revokeCatchUp(`${ctx.keyPrefix}_catch4`, ctx.staff)).toBe(2);
      expect((await mine(ctx)).filter((r) => r.settlingInvoiceId.endsWith("catch4"))).toEqual([]);
      expect(await ctx.repo().revokeCatchUp(`${ctx.keyPrefix}_catch4`, ctx.staff)).toBe(0);
      await ctx.repo().addAll([link(ctx, "catch5", "oct")]);
      expect((await mine(ctx)).filter((r) => r.settledInvoiceId.endsWith("oct")).map((r) => r.settlingInvoiceId)).toEqual([`${ctx.keyPrefix}_catch5`]);
    });
  });
}
