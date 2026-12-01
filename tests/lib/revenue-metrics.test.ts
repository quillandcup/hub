import { describe, it, expect } from "vitest";
import {
  computeRevenueMetrics,
  easternMonth,
  isCollectionPaused,
  monthlyAmountCents,
  monthStartMs,
  productIdsOf,
  shiftMonth,
  toRevenueSubscription,
  type RevenueInvoice,
  type RevenueSubscription,
} from "@/lib/revenue-metrics";

const NOW = Date.parse("2026-11-20T17:00:00Z");

const sub = (id: string, customerId: string, createdAt: string, extra: Partial<RevenueSubscription> = {}): RevenueSubscription => ({
  id,
  customerId,
  status: extra.endedAt ? "canceled" : "active",
  createdAt,
  endedAt: null,
  paused: false,
  monthlyCents: 4700,
  membership: true,
  ...extra,
});

/** Monthly invoices on a subscription from `from` until `until` (exclusive), each with the given outcome. */
function invoices(subscriptionId: string, from: string, until: string, status = "paid", amountPaidCents = 4700): RevenueInvoice[] {
  const out: RevenueInvoice[] = [];
  const end = Date.parse(until);
  for (let d = new Date(from); d.getTime() < end; d = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate(), d.getUTCHours()))) {
    out.push({ subscriptionId, status, amountPaidCents, createdAt: d.toISOString() });
  }
  return out;
}

const monthOf = (metrics: ReturnType<typeof computeRevenueMetrics>, month: string) => {
  const found = metrics.months.find((m) => m.month === month);
  if (!found) throw new Error(`no ${month}`);
  return found;
};

const membershipRow = (extra: Record<string, unknown> = {}) => ({
  stripe_subscription_id: "sub_1",
  stripe_customer_id: "cus_1",
  status: "active",
  created_at_stripe: "2026-01-05T15:00:00Z",
  canceled_at: null,
  pause_collection: null,
  data: { items: { data: [{ quantity: 1, price: { product: "prod_m", unit_amount: 4700, recurring: { interval: "month", interval_count: 1 } } }] } },
  ...extra,
});

describe("monthlyAmountCents", () => {
  const item = (unit: number, interval: string, count = 1, quantity = 1) => ({ quantity, price: { unit_amount: unit, recurring: { interval, interval_count: count } } });

  it("is the monthly price times the quantity", () => {
    expect(monthlyAmountCents({ items: { data: [item(4700, "month", 1, 2)] } }, NOW)).toBe(9400);
  });

  it("normalizes a yearly plan to a twelfth, and an interval count", () => {
    expect(monthlyAmountCents({ items: { data: [item(48000, "year")] } }, NOW)).toBe(4000);
    expect(monthlyAmountCents({ items: { data: [item(12000, "month", 3)] } }, NOW)).toBe(4000);
    expect(monthlyAmountCents({ items: { data: [item(1000, "week")] } }, NOW)).toBe(4333);
  });

  it("falls back to the older plan field when there are no items", () => {
    expect(monthlyAmountCents({ plan: { amount: 4700, interval: "month", interval_count: 1 }, quantity: 1 }, NOW)).toBe(4700);
  });

  it("takes off a lasting coupon, but not a one-time or ended one, nor an unexpanded id", () => {
    const base = { items: { data: [item(4700, "month")] } };
    expect(monthlyAmountCents({ ...base, discount: { coupon: { percent_off: 50, duration: "forever" } } }, NOW)).toBe(2350);
    expect(monthlyAmountCents({ ...base, discounts: [{ id: "di_1", coupon: { amount_off: 700, duration: "repeating" } }] }, NOW)).toBe(4000);
    expect(monthlyAmountCents({ ...base, discounts: [{ coupon: { amount_off: 700, duration: "once" } }] }, NOW)).toBe(4700);
    expect(monthlyAmountCents({ ...base, discount: { coupon: { percent_off: 50, duration: "repeating" }, end: NOW / 1000 - 60 } }, NOW)).toBe(4700);
    expect(monthlyAmountCents({ ...base, discounts: ["di_unexpanded"] }, NOW)).toBe(4700);
    expect(monthlyAmountCents({ ...base, discount: { coupon: { amount_off: 9999, duration: "forever" } } }, NOW)).toBe(0);
  });

  it("is zero for no data or an unknown interval", () => {
    expect(monthlyAmountCents(null, NOW)).toBe(0);
    expect(monthlyAmountCents({ items: { data: [item(4700, "fortnight")] } }, NOW)).toBe(0);
  });
});

describe("reading a stored subscription", () => {
  const ids = new Set(["prod_m"]);

  it("treats a JSON null pause as not paused, and a pause object as paused", () => {
    expect(isCollectionPaused(null)).toBe(false);
    expect(isCollectionPaused("null" as never)).toBe(false);
    expect(isCollectionPaused({ behavior: "keep_as_draft" })).toBe(true);
    expect(toRevenueSubscription(membershipRow({ pause_collection: { behavior: "void" } }), ids, NOW)?.paused).toBe(true);
    expect(toRevenueSubscription(membershipRow(), ids, NOW)).toMatchObject({ paused: false, membership: true, monthlyCents: 4700, endedAt: null });
  });

  it("ends at ended_at rather than when the cancellation was asked for", () => {
    const row = membershipRow({ status: "canceled", canceled_at: "2026-03-01T00:00:00Z", data: { ...membershipRow().data, ended_at: Date.parse("2026-03-20T00:00:00Z") / 1000 } });
    expect(toRevenueSubscription(row, ids, NOW)?.endedAt).toBe("2026-03-20T00:00:00.000Z");
    expect(toRevenueSubscription(membershipRow({ status: "canceled", canceled_at: "2026-03-01T00:00:00Z" }), ids, NOW)?.endedAt).toBe("2026-03-01T00:00:00Z");
  });

  it("drops a subscription that never started, and marks a payment plan as not membership", () => {
    expect(toRevenueSubscription(membershipRow({ status: "incomplete_expired" }), ids, NOW)).toBeNull();
    expect(toRevenueSubscription(membershipRow({ created_at_stripe: null }), ids, NOW)).toBeNull();
    expect(toRevenueSubscription(membershipRow(), new Set(["prod_other"]), NOW)?.membership).toBe(false);
  });

  it("reads the product id as a string or an expanded object", () => {
    expect(productIdsOf({ items: { data: [{ price: { product: { id: "prod_x" } } }] } })).toEqual(["prod_x"]);
    expect(productIdsOf({ plan: { product: "prod_y" } })).toEqual(["prod_y"]);
    expect(productIdsOf(null)).toEqual([]);
  });
});

describe("Eastern months", () => {
  it("puts 23:30 and 00:30 Eastern on either side of a month boundary", () => {
    // 2026-10-31 23:30 EDT is 2026-11-01 03:30 UTC; 00:30 EDT on Nov 1 is 04:30 UTC.
    expect(easternMonth("2026-11-01T03:30:00Z")).toBe("2026-10");
    expect(easternMonth("2026-11-01T04:30:00Z")).toBe("2026-11");
    expect(new Date(monthStartMs("2026-11")).toISOString()).toBe("2026-11-01T04:00:00.000Z");
    expect(new Date(monthStartMs("2026-12")).toISOString()).toBe("2026-12-01T05:00:00.000Z");
  });

  it("steps back across a year", () => {
    expect(shiftMonth("2026-01", 1)).toBe("2025-12");
    expect(shiftMonth("2026-11", 12)).toBe("2025-11");
  });
});

describe("computeRevenueMetrics", () => {
  it("is empty but complete with no data: the current month and the 12 before it", () => {
    const metrics = computeRevenueMetrics({ subscriptions: [], invoices: [], nowMs: NOW });
    expect(metrics.now).toEqual({ payingMembers: 0, payingMrrCents: 0, hiatusMembers: 0, hiatusMrrCents: 0, otherSubscriptions: 0, otherMrrCents: 0, stripeMrrCents: 0, stripeSubscriptions: 0 });
    expect(metrics.months).toHaveLength(13);
    expect(metrics.months[0]).toMatchObject({ month: "2026-11", partial: true, payingAtStart: 0, churnRate: null, departures: [] });
    expect(metrics.months[12]).toMatchObject({ month: "2025-11", partial: false });
  });

  it("keeps paused subscriptions and payment plans out of paying revenue, and adds them back for Stripe's figure", () => {
    const metrics = computeRevenueMetrics({
      subscriptions: [
        sub("s1", "c1", "2026-01-01T15:00:00Z"),
        sub("s2", "c2", "2026-01-01T15:00:00Z", { paused: true }),
        sub("s3", "c3", "2026-01-01T15:00:00Z", { status: "past_due" }),
        sub("s4", "c4", "2026-01-01T15:00:00Z", { membership: false, monthlyCents: 10500 }),
        sub("s5", "c5", "2026-01-01T15:00:00Z", { monthlyCents: 0 }),
        sub("s6", "c6", "2026-01-01T15:00:00Z", { status: "trialing" }),
      ],
      invoices: [],
      nowMs: NOW,
    });
    expect(metrics.now).toEqual({
      payingMembers: 2,
      payingMrrCents: 9400,
      hiatusMembers: 1,
      hiatusMrrCents: 4700,
      otherSubscriptions: 1,
      otherMrrCents: 10500,
      stripeMrrCents: 4700 * 3 + 10500, // the free plan adds nothing
      stripeSubscriptions: 5,
    });
  });

  it("counts a customer with a paying and a paused subscription as paying, not on hiatus", () => {
    const metrics = computeRevenueMetrics({ subscriptions: [sub("a", "c1", "2026-01-01T15:00:00Z"), sub("b", "c1", "2026-02-01T15:00:00Z", { paused: true })], invoices: [], nowMs: NOW });
    expect(metrics.now).toMatchObject({ payingMembers: 1, hiatusMembers: 0, hiatusMrrCents: 4700 });
  });

  it("counts a member who left while paying, and the churn rate over who paid on the first", () => {
    const subs = [
      sub("s1", "c1", "2026-01-10T15:00:00Z", { endedAt: "2026-06-15T15:00:00Z" }),
      sub("s2", "c2", "2026-01-10T15:00:00Z"),
      sub("s3", "c3", "2026-01-10T15:00:00Z"),
      sub("s4", "c4", "2026-01-10T15:00:00Z"),
    ];
    const inv = subs.flatMap((s) => invoices(s.id, s.createdAt, s.endedAt ?? "2026-11-20T00:00:00Z"));
    const metrics = computeRevenueMetrics({ subscriptions: subs, invoices: inv, nowMs: NOW });
    const june = monthOf(metrics, "2026-06");
    expect(june).toMatchObject({ payingAtStart: 4, leftPaying: 1, leftHiatus: 0, planSwitches: 0, churnRate: 0.25 });
    expect(june.departures).toEqual([{ customerId: "c1", endedAt: "2026-06-15T15:00:00.000Z", from: "paying" }]);
    expect(monthOf(metrics, "2026-07").payingAtStart).toBe(3);
    expect(monthOf(metrics, "2026-01").joined).toBe(4);
  });

  it("does not count a plan switch as churn or as a new member, and counts it on its own", () => {
    const subs = [
      sub("old", "c1", "2026-01-10T15:00:00Z", { endedAt: "2026-05-10T15:00:00Z" }),
      sub("new", "c1", "2026-05-20T15:00:00Z"),
      // Switched by starting the new one a few days before the old one ended.
      sub("old2", "c2", "2026-01-10T15:00:00Z", { endedAt: "2026-05-12T15:00:00Z" }),
      sub("new2", "c2", "2026-05-08T15:00:00Z"),
    ];
    const inv = subs.flatMap((s) => invoices(s.id, s.createdAt, s.endedAt ?? "2026-11-20T00:00:00Z"));
    const metrics = computeRevenueMetrics({ subscriptions: subs, invoices: inv, nowMs: NOW });
    expect(monthOf(metrics, "2026-05")).toMatchObject({ leftPaying: 0, joined: 0, planSwitches: 2, departures: [] });
    expect(monthOf(metrics, "2026-06").payingAtStart).toBe(2);
  });

  it("counts a return after more than two weeks as a departure and a new member", () => {
    const subs = [sub("old", "c1", "2026-01-10T15:00:00Z", { endedAt: "2026-05-10T15:00:00Z" }), sub("new", "c1", "2026-06-10T15:00:00Z")];
    const inv = subs.flatMap((s) => invoices(s.id, s.createdAt, s.endedAt ?? "2026-11-20T00:00:00Z"));
    const metrics = computeRevenueMetrics({ subscriptions: subs, invoices: inv, nowMs: NOW });
    expect(monthOf(metrics, "2026-05")).toMatchObject({ leftPaying: 1, planSwitches: 0 });
    expect(monthOf(metrics, "2026-06")).toMatchObject({ joined: 1, payingAtStart: 0 });
  });

  it("only lets a customer with two subscriptions go when both have ended", () => {
    const subs = [sub("a", "c1", "2025-12-01T15:00:00Z", { endedAt: "2026-03-05T15:00:00Z" }), sub("b", "c1", "2026-01-15T15:00:00Z", { endedAt: "2026-08-05T15:00:00Z" })];
    const inv = subs.flatMap((s) => invoices(s.id, s.createdAt, s.endedAt as string));
    const metrics = computeRevenueMetrics({ subscriptions: subs, invoices: inv, nowMs: NOW });
    expect(monthOf(metrics, "2026-03")).toMatchObject({ leftPaying: 0, planSwitches: 0, departures: [] });
    expect(monthOf(metrics, "2026-04").payingAtStart).toBe(1);
    expect(monthOf(metrics, "2026-08").departures).toEqual([{ customerId: "c1", endedAt: "2026-08-05T15:00:00.000Z", from: "paying" }]);
  });

  it("counts leaving from a hiatus separately, read from the paused invoices, and leaves them out of the churn rate", () => {
    const subs = [sub("h", "c1", "2026-01-10T15:00:00Z", { endedAt: "2026-09-12T15:00:00Z" }), sub("p", "c2", "2026-01-10T15:00:00Z")];
    const inv = [
      ...invoices("h", "2026-01-10T15:00:00Z", "2026-05-01T00:00:00Z"),
      // Paused from May: Stripe kept the invoices as drafts.
      ...invoices("h", "2026-05-10T15:00:00Z", "2026-09-12T15:00:00Z", "draft", 0),
      ...invoices("p", "2026-01-10T15:00:00Z", "2026-11-20T00:00:00Z"),
    ];
    const metrics = computeRevenueMetrics({ subscriptions: subs, invoices: inv, nowMs: NOW });
    expect(monthOf(metrics, "2026-05").payingAtStart).toBe(2);
    expect(monthOf(metrics, "2026-06").payingAtStart).toBe(1);
    expect(monthOf(metrics, "2026-09")).toMatchObject({ payingAtStart: 1, leftPaying: 0, leftHiatus: 1, churnRate: 0 });
  });

  it("counts leaving after a free trial apart from paying and hiatus, and an open invoice as still paying", () => {
    const subs = [sub("t", "c1", "2026-07-03T15:00:00Z", { endedAt: "2026-07-20T15:00:00Z" }), sub("f", "c2", "2026-01-10T15:00:00Z", { endedAt: "2026-07-25T15:00:00Z" })];
    const inv = [
      { subscriptionId: "t", status: "paid", amountPaidCents: 0, createdAt: "2026-07-03T15:00:00Z" },
      ...invoices("f", "2026-01-10T15:00:00Z", "2026-07-01T00:00:00Z"),
      { subscriptionId: "f", status: "open", amountPaidCents: 0, createdAt: "2026-07-10T15:00:00Z" },
    ];
    const metrics = computeRevenueMetrics({ subscriptions: subs, invoices: inv, nowMs: NOW });
    expect(monthOf(metrics, "2026-07")).toMatchObject({ joined: 1, leftFree: 1, leftPaying: 1, payingAtStart: 1, churnRate: 1 });
  });

  it("puts a departure at 23:30 Eastern on the last day in that month, and one at 00:30 in the next", () => {
    const subs = [
      sub("late", "c1", "2026-01-10T15:00:00Z", { endedAt: "2026-11-01T03:30:00Z" }), // Oct 31, 23:30 EDT
      sub("early", "c2", "2026-01-10T15:00:00Z", { endedAt: "2026-11-01T04:30:00Z" }), // Nov 1, 00:30 EDT
    ];
    const inv = subs.flatMap((s) => invoices(s.id, s.createdAt, s.endedAt as string));
    const metrics = computeRevenueMetrics({ subscriptions: subs, invoices: inv, nowMs: NOW });
    expect(monthOf(metrics, "2026-10").departures.map((d) => d.customerId)).toEqual(["c1"]);
    expect(monthOf(metrics, "2026-11")).toMatchObject({ payingAtStart: 1, leftPaying: 1 });
    expect(monthOf(metrics, "2026-11").departures.map((d) => d.customerId)).toEqual(["c2"]);
  });

  it("ignores payment plans, invoices of other subscriptions, and anything not started yet in the history", () => {
    const subs = [sub("plan", "c1", "2026-02-01T15:00:00Z", { membership: false, endedAt: "2026-05-01T15:00:00Z" }), sub("future", "c2", "2026-12-01T15:00:00Z")];
    const metrics = computeRevenueMetrics({ subscriptions: subs, invoices: invoices("plan", "2026-02-01T15:00:00Z", "2026-05-01T15:00:00Z"), nowMs: NOW });
    expect(metrics.months.every((m) => m.joined === 0 && m.departures.length === 0)).toBe(true);
  });

  it("treats a subscription with no invoices as free", () => {
    const metrics = computeRevenueMetrics({ subscriptions: [sub("s", "c1", "2026-01-10T15:00:00Z", { endedAt: "2026-04-10T15:00:00Z" })], invoices: [], nowMs: NOW });
    expect(monthOf(metrics, "2026-04")).toMatchObject({ leftFree: 1, payingAtStart: 0 });
  });
});
