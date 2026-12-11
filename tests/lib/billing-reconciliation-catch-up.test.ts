import { describe, expect, it } from "vitest";
import { buildSchedules, type ReconInput, type ReconInvoice, type ReconSubscription, type ScheduleRow } from "@/lib/billing-reconciliation";

// An invoice made by hand to collect earlier unpaid months (docs/architecture/BILLING_RECONCILIATION.md, "Catch-up
// invoices"). The member is billed on the 11th; May and June went unpaid, July was paid and then both were collected
// with one $94 invoice. Fixed dates, no real clock.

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

describe("a catch-up invoice for earlier unpaid months", () => {
  it("marks the months paid and is not an unexpected payment", () => {
    const rows = rowsOf([april, ...mayJune(), july, byHand(9400)]);
    expect(statuses(rows)).toEqual(["paid", "paid", "paid", "paid", "paid"]);
    expect(attention(rows)).toEqual([]);
    expect(on(rows, "2026-05-11")?.reason).toBe("$47.00 invoiced on 2026-05-11 was collected by the $94.00 invoice made by hand and paid (in_catch, 2026-07-16). It is still open in Stripe: void it so it cannot be paid again.");
    expect(ofInvoice(rows, "in_catch")?.reason).toBe("$94.00 paid on 2026-07-16: an invoice made by hand that collects what was invoiced on 2026-05-11 and 2026-06-11.");
  });

  it("still does once the originals are voided, with no missed month or billing gap", () => {
    const rows = rowsOf([april, ...mayJune("void"), july, byHand(9400)]);
    expect(statuses(rows)).toEqual(["paid", "paid", "paid", "paid", "paid"]);
    expect(on(rows, "2026-06-11")?.reason).toBe("$47.00 invoiced on 2026-06-11 was collected by the $94.00 invoice made by hand and paid (in_catch, 2026-07-16).");
  });

  it("says a written-off original should be voided too", () => {
    const rows = rowsOf([april, ...mayJune("uncollectible"), july, byHand(9400)]);
    expect(on(rows, "2026-05-11")?.reason).toContain("It is written off in Stripe: void it");
  });

  it("leaves an unrelated void invoice alone when the open ones already add up", () => {
    const rows = rowsOf([unpaid("in_old", "2026-04-11", "void"), ...mayJune(), july, byHand(9400)]);
    expect(on(rows, "2026-04-11")?.status).toBe("missed");
    expect(on(rows, "2026-05-11")?.status).toBe("paid");
  });

  it.each([4700, 9000, 14100])("settles nothing when the total does not fit (%i cents)", (cents) => {
    const rows = rowsOf([april, ...mayJune(), july, byHand(cents)]);
    expect(ofInvoice(rows, "in_catch")?.status).toBe("unexpected");
    expect(on(rows, "2026-05-11")?.status).toBe("unpaid_earlier");
  });

  it("does not reach back more than 180 days, even when the total fits", () => {
    const rows = rowsOf([april, ...mayJune(), july, byHand(9400, "in_late", "2026-11-22")], { today: "2026-12-01" });
    expect(ofInvoice(rows, "in_late")?.status).not.toBe("paid");
    // 180 days after the June invoice only June is in reach, so only its total fits.
    const edge = rowsOf([april, ...mayJune(), july, byHand(4700, "in_edge", "2026-12-08")], { today: "2026-12-20" });
    expect(ofInvoice(edge, "in_edge")?.status).toBe("paid");
    expect(on(edge, "2026-06-11")?.status).toBe("paid");
    expect(on(edge, "2026-05-11")?.status).toBe("unpaid_earlier");
  });

  it("settles each month once", () => {
    const rows = rowsOf([april, ...mayJune(), july, byHand(9400), byHand(9400, "in_again", "2026-07-20")]);
    expect(ofInvoice(rows, "in_catch")?.status).toBe("paid");
    expect(ofInvoice(rows, "in_again")?.status).toBe("unexpected");
  });

  it("only collects invoices that came before it, and not a subscription's own invoice", () => {
    const early = rowsOf([april, ...mayJune(), byHand(9400, "in_early", "2026-06-01")]);
    expect(ofInvoice(early, "in_early")?.status).toBe("unexpected");
    const subscription = rowsOf([april, ...mayJune(), invoice("in_extra", "2026-07-20", { amountDueCents: 9400, amountPaidCents: 9400 })]);
    expect(ofInvoice(subscription, "in_extra")?.status).toBe("unexpected");
  });

  it("does not count an unpaid invoice of a month nothing was due in", () => {
    const rows = rowsOf([april, ...mayJune(), july, byHand(9400)], { hiatuses: [{ memberId: MEMBER, startDate: "2026-06-01", endDate: "2026-06-30" }] });
    expect(ofInvoice(rows, "in_catch")?.status).not.toBe("paid");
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

  it("lists months from before the view without losing the payment", () => {
    const rows = rowsOf([april, ...mayJune(), july, byHand(9400)], { today: "2027-07-05" });
    expect(ofInvoice(rows, "in_catch")?.status).toBe("paid");
  });
});
