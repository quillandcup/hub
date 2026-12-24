import { describe, expect, it } from "vitest";
import { buildOtherProductSchedules, dueDayOf, isOverdue, overdueReason, type OtherProductsInput } from "@/lib/billing-other-products";
import type { ReconInvoice, ReconSubscription } from "@/lib/billing-reconciliation";

const ADA = "mbr_AAAAAAAAAAA1";
const BEA = "mbr_AAAAAAAAAAA2";
const TODAY = "2026-11-30";

const invoice = (id: string, createdAt: string, extra: Partial<ReconInvoice> = {}): ReconInvoice => ({
  stripeInvoiceId: id,
  stripeCustomerId: "cus_ada",
  stripeSubscriptionId: "sub_plan",
  stripeProductId: "prod_retreat",
  status: "open",
  amountDueCents: 15400,
  amountPaidCents: 0,
  currency: "usd",
  createdAt,
  attemptCount: 0,
  stripeChargeId: null,
  dueAt: null,
  collectionMethod: "send_invoice",
  ...extra,
});

const plan: ReconSubscription = {
  stripeSubscriptionId: "sub_plan",
  stripeCustomerId: "cus_ada",
  status: "past_due",
  createdAt: "2026-08-20T15:00:00Z",
  canceledAt: null,
  billingAnchor: null,
  paused: false,
  collectionMethod: "send_invoice",
};

const input = (invoices: ReconInvoice[], extra: Partial<OtherProductsInput> = {}): OtherProductsInput => ({
  today: TODAY,
  members: [
    { id: ADA, status: "active", stripeCustomerIds: ["cus_ada"] },
    { id: BEA, status: "cancelled", stripeCustomerIds: ["cus_bea"] },
  ],
  invoices,
  charges: [],
  subscriptions: [plan],
  productNames: new Map([["prod_retreat", "Autumn Retreat Balance"]]),
  ...extra,
});

/** Four monthly $154 invoices, each due 30 days after it was sent: the payment plan nobody noticed. */
const fourUnpaid = () => [
  invoice("in_1", "2026-08-20T15:00:00Z", { dueAt: "2026-09-19T15:00:00Z" }),
  invoice("in_2", "2026-09-20T15:00:00Z", { dueAt: "2026-10-20T15:00:00Z" }),
  invoice("in_3", "2026-10-20T15:00:00Z", { dueAt: "2026-11-19T15:00:00Z" }),
  invoice("in_4", "2026-10-25T15:00:00Z", { dueAt: "2026-11-24T15:00:00Z" }),
];

describe("isOverdue", () => {
  it("is an open invoice whose due day (Eastern) is before today", () => {
    expect(isOverdue(invoice("in_1", "2026-10-01T15:00:00Z", { dueAt: "2026-11-29T15:00:00Z" }), TODAY)).toBe(true);
  });

  it("is not overdue on its due day or before it", () => {
    expect(isOverdue(invoice("in_1", "2026-11-01T15:00:00Z", { dueAt: "2026-11-30T15:00:00Z" }), TODAY)).toBe(false);
    expect(isOverdue(invoice("in_1", "2026-11-01T15:00:00Z", { dueAt: "2026-12-15T15:00:00Z" }), TODAY)).toBe(false);
  });

  it("is never overdue once paid, void, draft or written off", () => {
    for (const status of ["paid", "void", "draft", "uncollectible"]) expect(isOverdue(invoice("in_1", "2026-08-01T15:00:00Z", { status, dueAt: "2026-08-31T15:00:00Z" }), TODAY)).toBe(false);
  });

  it("reads the due day in Eastern time around midnight, not the server's zone", () => {
    // 03:30 UTC on the 30th is 22:30 Eastern on the 29th: due yesterday, so overdue today.
    expect(dueDayOf(invoice("in_1", "2026-11-01T15:00:00Z", { dueAt: "2026-11-30T03:30:00Z" }))).toBe("2026-11-29");
    expect(isOverdue(invoice("in_1", "2026-11-01T15:00:00Z", { dueAt: "2026-11-30T03:30:00Z" }), TODAY)).toBe(true);
    // 05:30 UTC on the 30th is 00:30 Eastern on the 30th: due today, not overdue yet.
    expect(isOverdue(invoice("in_1", "2026-11-01T15:00:00Z", { dueAt: "2026-11-30T05:30:00Z" }), TODAY)).toBe(false);
  });

  it("counts Eastern days across the daylight saving change in November", () => {
    // 2026-11-01 is the first Sunday of November: 04:30 UTC is 00:30 EDT on the 1st, a 25-hour day.
    expect(dueDayOf(invoice("in_1", "2026-10-01T15:00:00Z", { dueAt: "2026-11-01T04:30:00Z" }))).toBe("2026-11-01");
    expect(isOverdue(invoice("in_1", "2026-10-01T15:00:00Z", { dueAt: "2026-11-01T04:30:00Z" }), "2026-11-01")).toBe(false);
    expect(isOverdue(invoice("in_1", "2026-10-01T15:00:00Z", { dueAt: "2026-11-01T04:30:00Z" }), "2026-11-02")).toBe(true);
  });

  it("uses the day it was created when Stripe set no due date (it charges at once)", () => {
    expect(isOverdue(invoice("in_1", "2026-11-29T15:00:00Z", { dueAt: null, collectionMethod: "charge_automatically" }), TODAY)).toBe(true);
    expect(isOverdue(invoice("in_1", "2026-11-30T15:00:00Z", { dueAt: null, collectionMethod: "charge_automatically" }), TODAY)).toBe(false);
  });
});

describe("buildOtherProductSchedules", () => {
  it("rolls a payment plan's overdue invoices into one row that needs a look, named after the Stripe product", () => {
    const [schedule, ...rest] = buildOtherProductSchedules(input(fourUnpaid()));
    expect(rest).toEqual([]);
    expect(schedule).toMatchObject({ purchaseType: "other", label: "Autumn Retreat Balance", memberId: ADA, key: `${ADA}:other:sub_plan`, start: "2026-08-20", end: null });
    expect(schedule.purchase).toMatchObject({ offerName: "Autumn Retreat Balance", status: "past due", priceText: "$154.00 per invoice, invoices emailed" });
    expect(schedule.rows).toHaveLength(1);
    const [row] = schedule.rows;
    expect(row).toMatchObject({ key: `${ADA}:other:sub_plan:2026-09`, status: "invoice_overdue", needsAttention: true, expectedDate: "2026-09-19", expectedAmountCents: 61600, currency: "usd" });
    expect(row.transactions.map((t) => t.invoiceId)).toEqual(["in_1", "in_2", "in_3", "in_4"]);
    expect(row.reason).toBe(
      "4 invoices are overdue, $616.00 owed in all. The oldest was invoiced on 2026-08-20, due 2026-09-19, and has been unpaid for 102 days. Stripe emails these invoices and never charges a card, so nothing collects them unless the member pays."
    );
  });

  it("leaves out invoices not yet due, and a plan with nothing overdue", () => {
    const notDue = [invoice("in_5", "2026-11-20T15:00:00Z", { dueAt: "2026-12-20T15:00:00Z" })];
    expect(buildOtherProductSchedules(input(notDue))).toEqual([]);
    const [schedule] = buildOtherProductSchedules(input([...fourUnpaid().slice(0, 1), ...notDue]));
    expect(schedule.rows[0].transactions.map((t) => t.invoiceId)).toEqual(["in_1"]);
  });

  it("leaves out paid and void invoices", () => {
    const settled = [invoice("in_p", "2026-08-20T15:00:00Z", { status: "paid", amountPaidCents: 15400, dueAt: "2026-09-19T15:00:00Z" }), invoice("in_v", "2026-09-20T15:00:00Z", { status: "void", dueAt: "2026-10-20T15:00:00Z" })];
    expect(buildOtherProductSchedules(input(settled))).toEqual([]);
  });

  it("flags a cancelled member too: the money is still owed", () => {
    const [schedule] = buildOtherProductSchedules(input([invoice("in_b", "2026-09-01T15:00:00Z", { stripeCustomerId: "cus_bea", stripeSubscriptionId: null, dueAt: "2026-10-01T15:00:00Z" })]));
    expect(schedule).toMatchObject({ memberId: BEA, key: `${BEA}:other:product:prod_retreat` });
    expect(schedule.rows[0].needsAttention).toBe(true);
    expect(schedule.purchase?.status).toBe("open");
    expect(schedule.rows[0].reason).toBe(
      "$154.00 invoiced on 2026-09-01, due 2026-10-01, is still unpaid after 90 days. Stripe emails this invoice and never charges a card, so nothing collects it unless the member pays."
    );
  });

  it("names a product it does not know, and ignores customers that are no member", () => {
    const schedules = buildOtherProductSchedules(
      input([invoice("in_x", "2026-09-01T15:00:00Z", { stripeProductId: "prod_unknown", stripeSubscriptionId: null, dueAt: "2026-10-01T15:00:00Z" }), invoice("in_y", "2026-09-01T15:00:00Z", { stripeCustomerId: "cus_nobody" })])
    );
    expect(schedules.map((s) => s.label)).toEqual(["Other Stripe product"]);
  });

  it("keeps one block per subscription", () => {
    const other = invoice("in_o", "2026-09-01T15:00:00Z", { stripeSubscriptionId: "sub_two", dueAt: "2026-10-01T15:00:00Z" });
    const schedules = buildOtherProductSchedules(input([...fourUnpaid(), other]));
    expect(schedules.map((s) => s.key)).toEqual([`${ADA}:other:sub_plan`, `${ADA}:other:sub_two`]);
  });
});

describe("overdueReason", () => {
  it("counts card tries when Stripe charges automatically, and says nothing of emails", () => {
    const tried = [invoice("in_1", "2026-11-01T15:00:00Z", { collectionMethod: "charge_automatically", attemptCount: 3 })];
    expect(overdueReason(tried, TODAY, "charge_automatically")).toBe("$154.00 invoiced on 2026-11-01, due 2026-11-01, is still unpaid after 29 days. Stripe tried the card 3 times.");
    expect(overdueReason([{ ...tried[0], attemptCount: 0 }], TODAY, null)).toBe("$154.00 invoiced on 2026-11-01, due 2026-11-01, is still unpaid after 29 days.");
  });
});
