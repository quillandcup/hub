import { describe, expect, it } from "vitest";
import {
  buildSchedules,
  confirmedCatchUps,
  suggestCatchUps,
  type ReconInput,
  type ReconInvoice,
  type ReconSettlement,
  type ReconSubscription,
  type ScheduleRow,
  type ScheduleTransaction,
} from "@/lib/billing-reconciliation";

// An invoice made by hand to collect earlier unpaid months (docs/architecture/BILLING_RECONCILIATION.md, "Catch-up
// invoices"). The member is billed on the 11th; May and June went unpaid, July was paid and then both were collected
// with one $94 invoice. The schedule only SUGGESTS the link (the exact total); a link staff confirmed (`settlements`) is
// what changes it. Fixed dates, no real clock.

const MEMBER = "mbr_AAAAAAAAAAA1";
const CUSTOMER = "cus_1";
const PRODUCT = "prod_member";

const invoice = (id: string, day: string, extra: Partial<ReconInvoice> = {}): ReconInvoice => ({
  stripeInvoiceId: id,
  stripeCustomerId: CUSTOMER,
  stripeSubscriptionId: "sub_1",
  stripeProductId: PRODUCT,
  status: "paid",
  amountDueCents: 4700,
  amountPaidCents: 4700,
  currency: "usd",
  createdAt: `${day}T14:00:00Z`,
  attemptCount: 1,
  stripeChargeId: null,
  collectionMethod: "send_invoice",
  ...extra,
});
const unpaid = (id: string, day: string, status = "open") => invoice(id, day, { status, amountPaidCents: 0 });
const byHand = (cents: number, id = "in_catch", day = "2026-07-16") => invoice(id, day, { stripeSubscriptionId: null, amountDueCents: cents, amountPaidCents: cents });
const sub: ReconSubscription = {
  stripeSubscriptionId: "sub_1",
  stripeCustomerId: CUSTOMER,
  status: "active",
  createdAt: "2026-04-11T14:00:00Z",
  canceledAt: null,
  billingAnchor: "2026-04-11T14:00:00Z",
  paused: false,
};
const april = invoice("in_apr", "2026-04-11");
const july = invoice("in_jul", "2026-07-11");
const mayJune = (status = "open") => [unpaid("in_may", "2026-05-11", status), unpaid("in_jun", "2026-06-11", status)];

const rowsOf = (invoices: ReconInvoice[], over: Partial<ReconInput> = {}): ScheduleRow[] =>
  buildSchedules({
    today: "2026-08-01",
    members: [{ id: MEMBER, status: "active", stripeCustomerIds: [CUSTOMER] }],
    membershipProductIds: new Set([PRODUCT]),
    invoices,
    charges: [],
    subscriptions: [sub],
    hiatuses: [],
    programWindows: [],
    ...over,
  })[0]?.rows ?? [];
const on = (rows: ScheduleRow[], date: string) => rows.find((r) => r.expectedDate === date);
const statuses = (rows: ScheduleRow[]) => rows.map((r) => r.status);
const attention = (rows: ScheduleRow[]) => rows.filter((r) => r.needsAttention).map((r) => r.status);
const ofInvoice = (rows: ScheduleRow[], id: string) => rows.find((r) => r.transactions.some((t) => t.invoiceId === id));

const link = (settling = "in_catch", settled: string[] = ["in_may", "in_jun"]): ReconSettlement[] => settled.map((settledInvoiceId) => ({ settlingInvoiceId: settling, settledInvoiceId }));
const confirmed = (invoices: ReconInvoice[], settlements: ReconSettlement[] = link(), over: Partial<ReconInput> = {}) => rowsOf(invoices, { settlements, ...over });

describe("a possible catch-up invoice for earlier unpaid months (a suggestion)", () => {
  it("settles nothing by itself: the months stay unpaid and the payment unexpected, needing attention", () => {
    const rows = rowsOf([april, ...mayJune(), july, byHand(9400)]);
    expect(on(rows, "2026-05-11")?.status).not.toBe("paid");
    expect(on(rows, "2026-06-11")?.status).not.toBe("paid");
    const catchUp = ofInvoice(rows, "in_catch");
    expect(catchUp?.status).toBe("unexpected");
    expect(catchUp?.needsAttention).toBe(true);
    expect(catchUp?.catchUpLink).toBeUndefined();
  });

  it("attaches the suggestion to the catch-up's own row: the invoice and what it may collect (id, day, amount, status)", () => {
    const catchUp = ofInvoice(rowsOf([april, ...mayJune(), july, byHand(9400)]), "in_catch");
    expect(catchUp?.catchUpSuggestion).toEqual({
      settlingInvoiceId: "in_catch",
      settlingDay: "2026-07-16",
      settlingCents: 9400,
      invoices: [
        { invoiceId: "in_may", day: "2026-05-11", billedCents: 4700, status: "open" },
        { invoiceId: "in_jun", day: "2026-06-11", billedCents: 4700, status: "open" },
      ],
    });
  });

  it("still suggests once the originals are voided", () => {
    const catchUp = ofInvoice(rowsOf([april, ...mayJune("void"), july, byHand(9400)]), "in_catch");
    expect(catchUp?.catchUpSuggestion?.invoices.map((i) => [i.invoiceId, i.status])).toEqual([
      ["in_may", "void"],
      ["in_jun", "void"],
    ]);
  });

  it("leaves an unrelated void invoice out when the open ones already add up", () => {
    const catchUp = ofInvoice(rowsOf([unpaid("in_old", "2026-04-11", "void"), ...mayJune(), july, byHand(9400)]), "in_catch");
    expect(catchUp?.catchUpSuggestion?.invoices.map((i) => i.invoiceId)).toEqual(["in_may", "in_jun"]);
  });

  it.each([4700, 9000, 14100])("suggests nothing when the total does not fit (%i cents)", (cents) => {
    const rows = rowsOf([april, ...mayJune(), july, byHand(cents)]);
    expect(ofInvoice(rows, "in_catch")?.status).toBe("unexpected");
    expect(ofInvoice(rows, "in_catch")?.catchUpSuggestion).toBeUndefined();
  });

  it("reaches back a year, not further, even when the total fits", () => {
    const wide = { today: "2027-08-01", lookbackMonths: null };
    expect(ofInvoice(rowsOf([april, ...mayJune(), july, byHand(9400, "in_year", "2027-05-10")], wide), "in_year")?.catchUpSuggestion?.invoices).toHaveLength(2);
    // 366 days after the May invoice only June is in reach, so only its total fits.
    const late = rowsOf([april, ...mayJune(), july, byHand(9400, "in_late", "2027-05-12")], wide);
    expect(ofInvoice(late, "in_late")?.catchUpSuggestion).toBeUndefined();
    const edge = rowsOf([april, ...mayJune(), july, byHand(4700, "in_edge", "2027-05-12")], wide);
    expect(ofInvoice(edge, "in_edge")?.catchUpSuggestion?.invoices.map((i) => i.invoiceId)).toEqual(["in_jun"]);
  });

  it("suggests each unpaid invoice once", () => {
    const rows = rowsOf([april, ...mayJune(), july, byHand(9400), byHand(9400, "in_again", "2026-07-20")]);
    expect(ofInvoice(rows, "in_catch")?.catchUpSuggestion?.invoices).toHaveLength(2);
    expect(ofInvoice(rows, "in_again")?.status).toBe("unexpected");
    expect(ofInvoice(rows, "in_again")?.catchUpSuggestion).toBeUndefined();
  });

  it("only suggests invoices that came before it, and never for a subscription's own invoice", () => {
    expect(ofInvoice(rowsOf([april, ...mayJune(), byHand(9400, "in_early", "2026-06-01")]), "in_early")?.catchUpSuggestion).toBeUndefined();
    const own = invoice("in_extra", "2026-07-20", { amountDueCents: 9400, amountPaidCents: 9400 });
    expect(ofInvoice(rowsOf([april, ...mayJune(), own]), "in_extra")?.catchUpSuggestion).toBeUndefined();
  });

  it("does not suggest the unpaid invoice of a month nothing was due in", () => {
    const rows = rowsOf([april, ...mayJune(), july, byHand(9400)], { hiatuses: [{ memberId: MEMBER, startDate: "2026-06-01", endDate: "2026-06-30" }] });
    expect(ofInvoice(rows, "in_catch")?.catchUpSuggestion).toBeUndefined();
    expect(on(rows, "2026-06-11")?.status).toBe("not_expected");
  });

  it("is not read as the monthly price", () => {
    const [schedule] = buildSchedules({
      today: "2026-08-12",
      members: [{ id: MEMBER, status: "active", stripeCustomerIds: [CUSTOMER] }],
      membershipProductIds: new Set([PRODUCT]),
      invoices: [april, ...mayJune(), july, byHand(9400)],
      charges: [],
      subscriptions: [sub],
      hiatuses: [],
      programWindows: [],
    });
    expect(schedule.purchase?.amountCents).toBe(4700);
    expect(on(schedule.rows, "2026-08-11")?.expectedAmountCents).toBe(4700);
  });
});

describe("a catch-up link staff confirmed", () => {
  it("marks the months paid, names the catch-up invoice and is not an unexpected payment", () => {
    const rows = confirmed([april, ...mayJune(), july, byHand(9400)]);
    expect(statuses(rows)).toEqual(["paid", "paid", "paid", "paid", "paid"]);
    expect(attention(rows)).toEqual([]);
    expect(on(rows, "2026-05-11")?.reason).toBe("$47.00 invoiced on 2026-05-11 was collected by the $94.00 invoice made by hand and paid (in_catch, 2026-07-16). It is still open in Stripe: void it so it cannot be paid again.");
    const catchUp = ofInvoice(rows, "in_catch");
    expect(catchUp?.reason).toBe("$94.00 paid on 2026-07-16: an invoice made by hand that collects what was invoiced on 2026-05-11 and 2026-06-11.");
    expect(catchUp?.catchUpSuggestion).toBeUndefined();
    expect(catchUp?.catchUpLink).toEqual({
      settlingInvoiceId: "in_catch",
      invoices: [
        { invoiceId: "in_may", day: "2026-05-11", billedCents: 4700, status: "open" },
        { invoiceId: "in_jun", day: "2026-06-11", billedCents: 4700, status: "open" },
      ],
    });
  });

  it("still holds once the originals are voided, with no missed month or billing gap, and they keep their billing day", () => {
    const rows = confirmed([april, ...mayJune("void"), july, byHand(9400)]);
    expect(statuses(rows)).toEqual(["paid", "paid", "paid", "paid", "paid"]);
    expect(on(rows, "2026-06-11")?.reason).toBe("$47.00 invoiced on 2026-06-11 was collected by the $94.00 invoice made by hand and paid (in_catch, 2026-07-16).");
    expect(on(rows, "2026-05-11")?.transactions.map((t) => t.invoiceId)).toEqual(["in_may"]);
  });

  it("says a written-off original should be voided too", () => {
    const rows = confirmed([april, ...mayJune("uncollectible"), july, byHand(9400)]);
    expect(on(rows, "2026-05-11")?.reason).toContain("It is written off in Stripe: void it");
  });

  it("settles what staff chose even when the total does not fit (a person decided)", () => {
    const rows = confirmed([april, ...mayJune(), july, byHand(7000)], link("in_catch", ["in_may"]));
    expect(on(rows, "2026-05-11")?.status).toBe("paid");
    expect(ofInvoice(rows, "in_catch")?.status).toBe("paid");
    expect(on(rows, "2026-06-11")?.status).not.toBe("paid");
  });

  it("is not read as the monthly price", () => {
    const [schedule] = buildSchedules({
      today: "2026-08-12",
      members: [{ id: MEMBER, status: "active", stripeCustomerIds: [CUSTOMER] }],
      membershipProductIds: new Set([PRODUCT]),
      invoices: [april, ...mayJune(), july, byHand(9400)],
      charges: [],
      subscriptions: [sub],
      hiatuses: [],
      programWindows: [],
      settlements: link(),
    });
    expect(schedule.purchase?.amountCents).toBe(4700);
    expect(on(schedule.rows, "2026-08-11")?.expectedAmountCents).toBe(4700);
  });

  it("lists months from before the view without losing the payment", () => {
    expect(ofInvoice(confirmed([april, ...mayJune(), july, byHand(9400)], link(), { today: "2027-07-05" }), "in_catch")?.status).toBe("paid");
  });

  it("leaves other invoices to be suggested on their own", () => {
    const more = [unpaid("in_aug", "2026-08-11"), unpaid("in_sep", "2026-09-11")];
    const rows = rowsOf([april, ...mayJune(), july, ...more, byHand(9400), byHand(9400, "in_catch2", "2026-10-02")], { today: "2026-10-20", settlements: link() });
    expect(on(rows, "2026-05-11")?.status).toBe("paid");
    expect(ofInvoice(rows, "in_catch2")?.catchUpSuggestion?.invoices.map((i) => i.invoiceId)).toEqual(["in_aug", "in_sep"]);
  });
});

describe("a catch-up link that no longer holds is ignored", () => {
  it.each([
    ["an original was paid since", () => [april, unpaid("in_may", "2026-05-11"), invoice("in_jun", "2026-06-11"), july, byHand(9400)]],
    ["an original is gone", () => [april, unpaid("in_may", "2026-05-11"), july, byHand(9400)]],
    ["the catch-up invoice is gone", () => [april, ...mayJune(), july]],
    ["the catch-up is no longer paid", () => [april, ...mayJune(), july, invoice("in_catch", "2026-07-16", { stripeSubscriptionId: null, status: "open", amountPaidCents: 0, amountDueCents: 9400 })]],
    ["the catch-up belongs to a subscription now", () => [april, ...mayJune(), july, invoice("in_catch", "2026-07-16", { amountDueCents: 9400, amountPaidCents: 9400 })]],
  ])("%s", (_why, invoices) => {
    const rows = confirmed(invoices());
    expect(rows.some((r) => r.catchUpLink)).toBe(false);
    expect(rows.some((r) => r.status === "paid" && r.reason.includes("collected by"))).toBe(false);
  });

  it("brings the suggestion and the unexpected payment back", () => {
    const rows = confirmed([april, ...mayJune(), july, byHand(9400)], link("in_catch", ["in_may", "in_gone"]));
    const catchUp = ofInvoice(rows, "in_catch");
    expect(catchUp?.status).toBe("unexpected");
    expect(catchUp?.needsAttention).toBe(true);
    expect(catchUp?.catchUpSuggestion?.invoices).toHaveLength(2);
  });
});

describe("confirmedCatchUps and suggestCatchUps", () => {
  const tx = (invoiceId: string, day: string, extra: Partial<ScheduleTransaction> = {}): ScheduleTransaction => ({
    invoiceId,
    chargeIds: [],
    day,
    billedCents: 4700,
    keptCents: 0,
    refundedCents: 0,
    invoiceStatus: "open",
    failureCodes: [],
    attempts: 0,
    subscriptionId: "sub_1",
    ...extra,
  });
  const catchUp = (id = "in_catch", extra: Partial<ScheduleTransaction> = {}) => tx(id, "2026-07-16", { billedCents: 9400, keptCents: 9400, invoiceStatus: "paid", subscriptionId: null, ...extra });

  it("settles an invoice by one catch-up at most", () => {
    const txs = [tx("in_may", "2026-05-11"), catchUp("in_a"), catchUp("in_b")];
    const found = confirmedCatchUps(txs, [
      { settlingInvoiceId: "in_a", settledInvoiceId: "in_may" },
      { settlingInvoiceId: "in_b", settledInvoiceId: "in_may" },
    ]);
    expect([...found.keys()]).toEqual(["in_a"]);
  });

  it("ignores a link of an invoice to itself, a bare charge as the catch-up, and a refunded one", () => {
    const txs = [tx("in_may", "2026-05-11"), catchUp("in_a"), catchUp("ch_b", { kind: "charge" }), catchUp("in_c", { keptCents: 0 })];
    const found = confirmedCatchUps(txs, [
      { settlingInvoiceId: "in_a", settledInvoiceId: "in_a" },
      { settlingInvoiceId: "ch_b", settledInvoiceId: "in_may" },
      { settlingInvoiceId: "in_c", settledInvoiceId: "in_may" },
    ]);
    expect(found.size).toBe(0);
  });

  it("does not suggest what is excluded (already linked)", () => {
    const txs = [tx("in_may", "2026-05-11", { billedCents: 9400 }), catchUp()];
    expect([...suggestCatchUps(txs).keys()]).toEqual(["in_catch"]);
    expect(suggestCatchUps(txs, () => false, new Set(["in_may"])).size).toBe(0);
    expect(suggestCatchUps(txs, () => false, new Set(["in_catch"])).size).toBe(0);
  });
});
