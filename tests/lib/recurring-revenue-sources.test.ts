import { describe, it, expect } from "vitest";
import type { StripePayment } from "@/lib/data/billing";
import { buildRecurringSources as build, purchaseValueCents } from "@/lib/revenue-metrics-loader";
import { AVERAGE_MONTH_MS, computeDollarChurn, recurringValueAt } from "@/lib/recurring-revenue";
import type { TimelineSegment } from "@/lib/membership-timeline";

const NOW = Date.parse("2026-11-20T17:00:00Z");
const DAY = 24 * 60 * 60 * 1000;

const price = (product: string, unit: number, interval = "month") => ({ items: { data: [{ quantity: 1, price: { product, unit_amount: unit, recurring: { interval, interval_count: 1 } } }] } });
let n = 0;
const charge = (customer: string, at: string, amount: number, extra: Partial<StripePayment> = {}): StripePayment => ({
  stripe_charge_id: `ch_${++n}`,
  stripe_customer_id: customer,
  stripe_invoice_id: null,
  amount,
  amount_refunded: 0,
  created_at_stripe: at,
  metadata: null,
  ...extra,
});

const base = {
  memberByCustomer: new Map([
    ["cus_ada", "ada"],
    ["cus_bea", "bea"],
  ]),
  subscriptionByInvoice: new Map([
    ["in_m1", "sub_m"],
    ["in_m2", "sub_m"],
    ["in_y", "sub_year"],
    ["in_r1", "sub_retreat"],
    ["in_p1", "sub_180"],
    ["in_p2", "sub_180"],
  ]),
  subscriptions: [
    { stripe_subscription_id: "sub_m", data: price("prod_m", 4700) },
    { stripe_subscription_id: "sub_year", data: price("prod_m", 47000, "year") },
    { stripe_subscription_id: "sub_retreat", data: { ...price("prod_retreat", 10500), metadata: { kjb_offer_id: "off_retreat" } } },
    { stripe_subscription_id: "sub_180", data: { ...price("prod_180", 6700), metadata: { kjb_offer_id: "off_180" } } },
  ],
  membershipProductIds: new Set(["prod_m"]),
  windows: [
    { memberId: "bea", startsAt: "2026-02-01", expiresAt: "2026-08-01", programId: "prog_180", kajabiOfferNames: ["Example 180 Offer"] },
    { memberId: "bea", startsAt: "2026-09-01", expiresAt: "2027-03-01", programId: "prog_rw", kajabiOfferNames: ["Example Ready Writer Offer"] },
  ],
  offerIdsByName: new Map([
    ["Example 180 Offer", ["off_180"]],
    ["Example Ready Writer Offer", ["off_rw"]],
  ]),
  priceDescriptionByOffer: new Map<string, unknown>(),
  nowMs: NOW,
};
const buildRecurringSources = (input: Parameters<typeof build>[0]) => build(input).sources;

describe("buildRecurringSources", () => {
  it("turns each paid membership charge into a paid period of its billing interval, and skips refunded ones", () => {
    const sources = buildRecurringSources({
      ...base,
      payments: [
        charge("cus_ada", "2026-05-10T15:00:00Z", 4700, { stripe_invoice_id: "in_m1" }),
        charge("cus_ada", "2026-06-10T15:00:00Z", 4700, { stripe_invoice_id: "in_m2", amount_refunded: 4700 }),
        charge("cus_ada", "2026-01-10T15:00:00Z", 47000, { stripe_invoice_id: "in_y" }),
        // A customer the Hub doesn't know.
        charge("cus_stranger", "2026-05-10T15:00:00Z", 4700, { stripe_invoice_id: "in_m1" }),
      ],
    });
    const ada = sources.get("ada");
    expect(ada?.programs).toEqual([]);
    expect(ada?.paidPeriods).toEqual([
      { subscriptionId: "sub_m", start: Date.parse("2026-05-10T15:00:00Z"), end: Date.parse("2026-05-10T15:00:00Z") + AVERAGE_MONTH_MS + 14 * DAY, monthlyCents: 4700 },
      { subscriptionId: "sub_year", start: Date.parse("2026-01-10T15:00:00Z"), end: Date.parse("2026-01-10T15:00:00Z") + 12 * AVERAGE_MONTH_MS + 14 * DAY, monthlyCents: 3917 },
    ]);
    expect(sources.has("stranger")).toBe(false);
  });

  it("puts a program's payments (on the charge or on the plan it billed) on the person's cohort, and leaves retreat plans out; a plan of unknown length counts what was paid", () => {
    const sources = buildRecurringSources({
      ...base,
      payments: [
        // A 180 payment plan: two instalments, the first before the cohort starts, both on the 180 cohort.
        charge("cus_bea", "2026-01-20T15:00:00Z", 6700, { stripe_invoice_id: "in_p1" }),
        charge("cus_bea", "2026-02-20T15:00:00Z", 6700, { stripe_invoice_id: "in_p2" }),
        // The Ready Writer paid in full, the offer on the charge itself; part of it refunded.
        charge("cus_bea", "2026-08-20T15:00:00Z", 150000, { metadata: { kjb_offer_id: "off_rw" }, amount_refunded: 30000 }),
        // A retreat payment plan and a one-time course: not recurring revenue.
        charge("cus_bea", "2026-03-20T15:00:00Z", 10500, { stripe_invoice_id: "in_r1" }),
        charge("cus_bea", "2026-03-21T15:00:00Z", 9900, { metadata: { kjb_offer_id: "off_course" } }),
      ],
    });
    const bea = sources.get("bea");
    expect(bea?.paidPeriods).toEqual([]);
    // The 180 plan says neither its number of instalments (no offer description) nor its end: what was paid, $134.
    expect(bea?.programs).toEqual([
      { start: Date.parse("2026-02-01T05:00:00Z"), end: Date.parse("2026-08-01T04:00:00Z"), valueCents: 13400 },
      { start: Date.parse("2026-09-01T04:00:00Z"), end: Date.parse("2027-03-01T05:00:00Z"), valueCents: 120000 },
    ]);
  });

  it("gives a purchase made after every cohort of the program ended to the latest one, and a cohort with no payments nothing", () => {
    const sources = buildRecurringSources({
      ...base,
      windows: [
        { memberId: "bea", startsAt: "2025-02-01", expiresAt: "2025-08-01", programId: "prog_180", kajabiOfferNames: ["Example 180 Offer"] },
        { memberId: "bea", startsAt: "2025-09-01", expiresAt: "2026-03-01", programId: "prog_180", kajabiOfferNames: ["Example 180 Offer"] },
      ],
      payments: [charge("cus_bea", "2026-04-20T15:00:00Z", 6700, { metadata: { kjb_offer_id: "off_180" } })],
    });
    expect(sources.get("bea")?.programs.map((p) => p.valueCents)).toEqual([0, 6700]);
  });
});

describe("a program's full price, spread over its cohort", () => {
  const plan = (id: string, unit: number, extra: Record<string, unknown> = {}) => ({ stripe_subscription_id: id, data: { ...price("prod_rw", unit), metadata: { kjb_offer_id: "off_rw" }, ...extra } });
  const rwWindow = (startsAt: string, expiresAt: string) => [{ memberId: "bea", startsAt, expiresAt, programId: "prog_rw", kajabiOfferNames: ["Example Ready Writer Offer"] }];
  const seg = (start: string, end: string | null): TimelineSegment => ({ state: "active", startDate: new Date(start), endDate: end ? new Date(end) : null, reasonTags: [] });
  const reconciles = (m: { startCents: number; newCents: number; expansionCents: number; reactivationCents: number; lostCents: number; contractionCents: number; endCents: number }) =>
    m.startCents + m.newCents + m.expansionCents + m.reactivationCents - m.lostCents - m.contractionCents === m.endCents;

  it("spreads a payment in full evenly over a 12-month cohort, from Eastern midnight on its first day", () => {
    const { sources, unknownPlanTotals } = build({
      ...base,
      windows: rwWindow("2026-01-01", "2027-01-01"),
      payments: [charge("cus_bea", "2025-12-20T15:00:00Z", 120000, { metadata: { kjb_offer_id: "off_rw" } })],
    });
    const bea = sources.get("bea");
    expect(bea?.programs).toEqual([{ start: Date.parse("2026-01-01T05:00:00Z"), end: Date.parse("2027-01-01T05:00:00Z"), valueCents: 120000 }]);
    expect(unknownPlanTotals).toBe(0);
    // 23:59 on December 31, Eastern, is before the cohort; midnight January 1 is in it.
    expect(recurringValueAt("active", bea, Date.parse("2026-01-01T04:59:00Z"))).toBe(0);
    expect(recurringValueAt("active", bea, Date.parse("2026-01-01T05:00:00Z"))).toBe(10000);
    expect(recurringValueAt("active", bea, Date.parse("2026-12-31T23:00:00Z"))).toBe(10000);
  });

  it("spreads a payment plan's full price even when instalments are missed, and the months still reconcile", () => {
    const input = {
      ...base,
      subscriptions: [plan("sub_rw", 20000)],
      subscriptionByInvoice: new Map([
        ["in_rw1", "sub_rw"],
        ["in_rw2", "sub_rw"],
      ]),
      priceDescriptionByOffer: new Map<string, unknown>([["off_rw", "6 monthly payments of $200.00 USD"]]),
      windows: rwWindow("2026-09-01", "2027-03-01"),
      // Two of six paid; October's and November's were missed: money owed, not less value.
      payments: [charge("cus_bea", "2026-08-20T15:00:00Z", 20000, { stripe_invoice_id: "in_rw1" }), charge("cus_bea", "2026-09-20T15:00:00Z", 20000, { stripe_invoice_id: "in_rw2" })],
    };
    const { sources, unknownPlanTotals } = build(input);
    expect(sources.get("bea")?.programs.map((p) => p.valueCents)).toEqual([120000]);
    expect(unknownPlanTotals).toBe(0);

    const churn = computeDollarChurn({ people: [{ memberId: "bea", staff: false, segments: [seg("2026-09-01T04:00:00Z", "2027-03-01T05:00:00Z")] }], sources, nowMs: NOW });
    const month = (m: string) => churn.months.find((x) => x.month === m);
    expect(month("2026-08")).toMatchObject({ startCents: 0, newCents: 20000, endCents: 20000 });
    expect(month("2026-09")).toMatchObject({ startCents: 20000, endCents: 20000 });
    expect(month("2026-10")).toMatchObject({ startCents: 20000, endCents: 20000, contractionCents: 0 });
    expect(month("2026-11")).toMatchObject({ startCents: 20000, endCents: 20000 });
    expect(churn.months.every(reconciles)).toBe(true);
    expect(reconciles(churn.trailing)).toBe(true);

    // A refund comes off the full price.
    const refunded = build({ ...input, payments: [input.payments[0], { ...input.payments[1], amount_refunded: 5000 }] });
    expect(refunded.sources.get("bea")?.programs.map((p) => p.valueCents)).toEqual([115000]);
  });

  it("counts a plan made in Stripe from its billing anchor to its cancellation, and falls back to what was paid when neither says", () => {
    const anchor = Date.parse("2026-08-20T15:00:00Z") / 1000;
    const cancelAt = Date.parse("2027-01-21T15:00:00Z") / 1000;
    const input = {
      ...base,
      subscriptions: [plan("sub_rw", 20000, { billing_cycle_anchor: anchor, cancel_at: cancelAt })],
      subscriptionByInvoice: new Map([["in_rw1", "sub_rw"]]),
      windows: rwWindow("2026-09-01", "2027-03-01"),
      payments: [charge("cus_bea", "2026-08-20T15:00:00Z", 20000, { stripe_invoice_id: "in_rw1" })],
    };
    // August to January: six instalments.
    expect(build(input).sources.get("bea")?.programs.map((p) => p.valueCents)).toEqual([120000]);

    const unknown = build({ ...input, subscriptions: [plan("sub_rw", 20000)] });
    expect(unknown.sources.get("bea")?.programs.map((p) => p.valueCents)).toEqual([20000]);
    expect(unknown.unknownPlanTotals).toBe(1);
    // A plan whose subscription isn't imported (the offer on the charge) is unknown too.
    expect(build({ ...input, subscriptions: [], payments: [{ ...input.payments[0], metadata: { kjb_offer_id: "off_rw" } }] }).unknownPlanTotals).toBe(1);
  });

  it("spreads a cohort that starts and ends mid-month over its whole months, an equal share each", () => {
    const { sources } = build({ ...base, windows: rwWindow("2026-01-15", "2026-07-15"), payments: [charge("cus_bea", "2026-01-10T15:00:00Z", 60000, { metadata: { kjb_offer_id: "off_rw" } })] });
    // 181 days is 6 months: $100 a month, from January 15 (so it shows on February 1) to July 15 (gone on August 1).
    const churn = computeDollarChurn({ people: [{ memberId: "bea", staff: false, segments: [seg("2026-01-15T05:00:00Z", "2026-07-15T04:00:00Z")] }], sources, nowMs: NOW });
    const month = (m: string) => churn.months.find((x) => x.month === m);
    expect(month("2026-01")).toMatchObject({ startCents: 0, newCents: 10000, endCents: 10000 });
    expect(month("2026-07")).toMatchObject({ startCents: 10000, lostCents: 10000, endCents: 0 });
    expect(churn.months.every(reconciles)).toBe(true);
  });

  it("values a purchase: paid in full at what was charged, a plan at its price times instalments less refunds, never below what was paid, a comp at nothing", () => {
    const desc = "6 monthly payments of $200.00 USD";
    expect(purchaseValueCents({ at: 0, netCents: 90000, refundedCents: 30000, subscriptionId: null }, undefined, NOW)).toEqual({ cents: 90000, known: true });
    expect(purchaseValueCents({ at: 0, netCents: 20000, refundedCents: 0, subscriptionId: "sub_rw" }, { data: plan("sub_rw", 20000).data, priceDescription: desc }, NOW)).toEqual({ cents: 120000, known: true });
    // Paid more than the plan reads (a price raised since): what was paid.
    expect(purchaseValueCents({ at: 0, netCents: 150000, refundedCents: 0, subscriptionId: "sub_rw" }, { data: plan("sub_rw", 20000).data, priceDescription: desc }, NOW)).toEqual({ cents: 150000, known: true });
    expect(purchaseValueCents({ at: 0, netCents: 0, refundedCents: 0, subscriptionId: "sub_rw" }, { data: plan("sub_rw", 0).data, priceDescription: desc }, NOW)).toEqual({ cents: 0, known: true });
  });
});
