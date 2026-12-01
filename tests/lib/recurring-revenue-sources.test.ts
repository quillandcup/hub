import { describe, it, expect } from "vitest";
import type { StripePayment } from "@/lib/data/billing";
import { buildRecurringSources } from "@/lib/revenue-metrics-loader";
import { AVERAGE_MONTH_MS } from "@/lib/recurring-revenue";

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
  nowMs: NOW,
};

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

  it("puts a program's payments (on the charge or on the plan it billed) on the person's cohort, and leaves retreat plans out", () => {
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
    expect(bea?.programs).toEqual([
      { start: Date.parse("2026-02-01T05:00:00Z"), end: Date.parse("2026-08-01T04:00:00Z"), paidCents: 13400 },
      { start: Date.parse("2026-09-01T04:00:00Z"), end: Date.parse("2027-03-01T05:00:00Z"), paidCents: 120000 },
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
    expect(sources.get("bea")?.programs.map((p) => p.paidCents)).toEqual([0, 6700]);
  });
});
