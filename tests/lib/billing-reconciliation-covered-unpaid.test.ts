import { describe, expect, it } from "vitest";
import { buildSchedules, type ReconInput, type ReconInvoice, type ReconSubscription, type ReconSupportedWindow, type ReconWindow, type ScheduleRow } from "@/lib/billing-reconciliation";

// An unpaid invoice (open or written off) on a billing day strictly inside a hiatus or a program that includes
// membership is not money owed: it is "Not expected", never "Unpaid, behind" or "Unpaid earlier"
// (docs/architecture/BILLING_RECONCILIATION.md, "Not expected"). The member is billed on the 8th; invoices are
// created at 10:00 Eastern (14:00 UTC in EDT, 15:00 UTC in EST). Fixed dates, no real clock.

const MEMBER = "mbr_AAAAAAAAAAA1";
const CUSTOMER = "cus_1";
const PRODUCT = "prod_member";
const TODAY = "2026-11-30";

const invoice = (id: string, createdAt: string, extra: Partial<ReconInvoice> = {}): ReconInvoice => ({
  stripeInvoiceId: id,
  stripeCustomerId: CUSTOMER,
  stripeSubscriptionId: "sub_1",
  stripeProductId: PRODUCT,
  status: "paid",
  amountDueCents: 4700,
  amountPaidCents: 4700,
  currency: "usd",
  createdAt,
  attemptCount: 1,
  stripeChargeId: null,
  ...extra,
});
const paid = (day: string) => invoice(`in_${day}`, `${day}T14:00:00Z`);
const unpaid = (day: string, status = "uncollectible") => invoice(`in_${day}`, `${day}T14:00:00Z`, { status, amountPaidCents: 0, attemptCount: 4 });
const sub: ReconSubscription = {
  stripeSubscriptionId: "sub_1",
  stripeCustomerId: CUSTOMER,
  status: "active",
  createdAt: "2026-01-08T15:00:00Z",
  canceledAt: null,
  billingAnchor: "2026-01-08T15:00:00Z",
  paused: false,
};
const window = (startDate: string, endDate: string | null): ReconWindow => ({ memberId: MEMBER, startDate, endDate });
const comped = (startDate: string, endDate: string): ReconSupportedWindow => ({ memberId: MEMBER, startDate, endDate, kind: "comped", phrase: `Comped through ${endDate}` });

/** Paid on the 8th from January to August. */
const paidJanToAug = ["01", "02", "03", "04", "05", "06", "07", "08"].map((m) => paid(`2026-${m}-08`));

const rowsOf = (over: Partial<ReconInput> = {}): ScheduleRow[] =>
  buildSchedules({
    today: TODAY,
    members: [{ id: MEMBER, status: "active", stripeCustomerIds: [CUSTOMER] }],
    membershipProductIds: new Set([PRODUCT]),
    invoices: paidJanToAug,
    charges: [],
    subscriptions: [sub],
    hiatuses: [],
    programWindows: [],
    ...over,
  })[0]?.rows ?? [];
const byDate = (rows: ScheduleRow[], date: string) => rows.find((r) => r.expectedDate === date);
const unpaidRows = (rows: ScheduleRow[]) => rows.filter((r) => r.status === "unpaid_behind" || r.status === "unpaid_earlier");
const attention = (rows: ScheduleRow[]) => rows.filter((r) => r.needsAttention).map((r) => r.status);

describe("an unpaid invoice inside a program or a hiatus", () => {
  it("is not owed when supported access covers one month and a program the next (the case seen in production)", () => {
    const rows = rowsOf({
      invoices: [...paidJanToAug, unpaid("2026-09-08"), unpaid("2026-10-08")],
      supportedPeriods: [comped("2026-09-08", "2026-11-07")],
      programWindows: [window("2026-10-01", "2027-10-26")],
    });
    expect(byDate(rows, "2026-09-08")).toMatchObject({ status: "comped", needsAttention: false, cause: "supported" });
    // The program is strictly over 2026-10-08, so it wins the label; the supported period covers it too. Either way nothing is owed.
    expect(byDate(rows, "2026-10-08")).toMatchObject({ status: "not_expected", needsAttention: false, cause: "program" });
    expect(byDate(rows, "2026-10-08")?.reason).toBe("$47.00 invoiced on 2026-10-08 was written off as uncollectible, and nothing is owed: the member was in a program that includes membership.");
    expect(byDate(rows, "2026-10-08")?.transactions.map((t) => t.invoiceId)).toEqual(["in_2026-10-08"]);
    expect(unpaidRows(rows)).toEqual([]);
    expect(attention(rows)).toEqual([]);
  });

  it("is not owed inside a program alone, open or written off", () => {
    const rows = rowsOf({ invoices: [...paidJanToAug, unpaid("2026-09-08", "open"), unpaid("2026-10-08")], programWindows: [window("2026-09-01", "2027-08-31")] });
    expect(byDate(rows, "2026-09-08")).toMatchObject({ status: "not_expected", needsAttention: false, cause: "program" });
    expect(byDate(rows, "2026-09-08")?.reason).toBe("$47.00 invoiced on 2026-09-08 is unpaid in Stripe, and nothing is owed: the member was in a program that includes membership.");
    expect(byDate(rows, "2026-10-08")?.status).toBe("not_expected");
    expect(unpaidRows(rows)).toEqual([]);
  });

  it("is not owed inside a hiatus", () => {
    const rows = rowsOf({ invoices: [...paidJanToAug, unpaid("2026-09-08"), unpaid("2026-10-08")], hiatuses: [window("2026-09-01", null)] });
    expect(byDate(rows, "2026-09-08")).toMatchObject({ status: "not_expected", needsAttention: false, cause: "hiatus" });
    expect(byDate(rows, "2026-09-08")?.reason).toBe("$47.00 invoiced on 2026-09-08 was written off as uncollectible, and nothing is owed: the member was on hiatus.");
    expect(unpaidRows(rows)).toEqual([]);
  });

  it("is still owed without the program (the control)", () => {
    const rows = rowsOf({ invoices: [...paidJanToAug, unpaid("2026-09-08"), unpaid("2026-10-08")] });
    expect(unpaidRows(rows).map((r) => r.status)).toEqual(["unpaid_behind"]);
  });

  it("keeps an unpaid invoice before the program owed, and does not roll the program's invoices into its run", () => {
    const rows = rowsOf({ invoices: [...paidJanToAug, unpaid("2026-09-08"), unpaid("2026-10-08")], programWindows: [window("2026-09-20", null)] });
    const owed = unpaidRows(rows);
    expect(owed).toHaveLength(1);
    expect(owed[0].transactions.map((t) => t.invoiceId)).toEqual(["in_2026-09-08"]);
    expect(byDate(rows, "2026-10-08")?.status).toBe("not_expected");
  });

  describe("the boundary: only strictly inside", () => {
    it("is still owed on the program's first day and on its last day (the cycle that started it, the one that resumes billing)", () => {
      const first = rowsOf({ invoices: [...paidJanToAug, unpaid("2026-09-08")], programWindows: [window("2026-09-08", "2027-09-08")] });
      expect(byDate(first, "2026-09-08")?.status).toBe("unpaid_behind");
      const last = rowsOf({ invoices: [...paidJanToAug, unpaid("2026-09-08")], programWindows: [window("2026-03-01", "2026-09-08")] });
      expect(byDate(last, "2026-09-08")?.status).toBe("unpaid_behind");
    });

    it("is not owed the day after the program starts or the day before it ends", () => {
      const afterStart = rowsOf({ invoices: [...paidJanToAug, unpaid("2026-09-08")], programWindows: [window("2026-09-07", "2027-09-07")] });
      expect(byDate(afterStart, "2026-09-08")?.status).toBe("not_expected");
      const beforeEnd = rowsOf({ invoices: [...paidJanToAug, unpaid("2026-09-08")], programWindows: [window("2026-03-01", "2026-09-09")] });
      expect(byDate(beforeEnd, "2026-09-08")?.status).toBe("not_expected");
    });

    it("is still owed on a hiatus's edge day, unless supported access covers it", () => {
      const edge = rowsOf({ invoices: [...paidJanToAug, unpaid("2026-09-08")], hiatuses: [window("2026-09-08", "2026-12-08")] });
      expect(byDate(edge, "2026-09-08")?.status).toBe("unpaid_behind");
      const covered = rowsOf({ invoices: [...paidJanToAug, unpaid("2026-09-08")], hiatuses: [window("2026-09-08", "2026-12-08")], supportedPeriods: [comped("2026-09-01", "2026-09-30")] });
      expect(byDate(covered, "2026-09-08")?.status).toBe("comped");
    });
  });

  it("is not owed when it matches no billing day and its own day is inside the program", () => {
    const rows = rowsOf({ subscriptions: [], invoices: [invoice("in_x", "2026-10-20T14:00:00Z", { status: "open", amountPaidCents: 0, stripeSubscriptionId: null })], programWindows: [window("2026-10-01", null)] });
    expect(rows.map((r) => [r.status, r.cause, r.needsAttention])).toEqual([["not_expected", "program", false]]);
    expect(rows[0].reason).toBe("$47.00 invoiced on 2026-10-20 is unpaid in Stripe, and nothing is owed: the member was in a program that includes membership.");
  });

  it("is not owed when it matches no billing day and its own day is inside a hiatus", () => {
    const rows = rowsOf({ subscriptions: [], invoices: [invoice("in_x", "2026-10-20T14:00:00Z", { status: "uncollectible", amountPaidCents: 0, stripeSubscriptionId: null })], hiatuses: [window("2026-10-01", "2026-12-01")] });
    expect(rows.map((r) => [r.status, r.cause])).toEqual([["not_expected", "hiatus"]]);
    expect(rows[0].reason).toContain("nothing is owed: the member was on hiatus (2026-10-01 to 2026-12-01).");
  });

  it("still flags a payment inside the program or the hiatus", () => {
    const program = rowsOf({ invoices: [...paidJanToAug, paid("2026-10-08")], programWindows: [window("2026-10-01", null)] });
    expect(byDate(program, "2026-10-08")).toMatchObject({ status: "charged_when_not_expected", needsAttention: true, cause: "program" });
    const hiatus = rowsOf({ invoices: [...paidJanToAug, paid("2026-10-08")], hiatuses: [window("2026-10-01", null)] });
    expect(byDate(hiatus, "2026-10-08")).toMatchObject({ status: "charged_when_not_expected", needsAttention: true, cause: "hiatus" });
  });

  it("never reports a billing day with no invoice inside the program as Missed", () => {
    const rows = rowsOf({ programWindows: [window("2026-09-01", null)] });
    expect(byDate(rows, "2026-09-08")).toMatchObject({ status: "not_expected", cause: "program", needsAttention: false });
    expect(rows.some((r) => r.status === "missed")).toBe(false);
  });
});
