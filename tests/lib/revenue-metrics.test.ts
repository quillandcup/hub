import { describe, it, expect } from "vitest";
import { computeRevenueNow, isCollectionPaused, monthlyAmountCents, productIdsOf, toRevenueSubscription, type RevenueSubscription } from "@/lib/revenue-metrics";

const NOW = Date.parse("2026-11-20T17:00:00Z");

const sub = (id: string, customerId: string, extra: Partial<RevenueSubscription> = {}): RevenueSubscription => ({
  id,
  customerId,
  status: "active",
  paused: false,
  monthlyCents: 4700,
  membership: true,
  ...extra,
});

const membershipRow = (extra: Record<string, unknown> = {}) => ({
  stripe_subscription_id: "sub_1",
  stripe_customer_id: "cus_1",
  status: "active",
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
    expect(monthlyAmountCents({ items: { data: [item(100, "day")] } }, NOW)).toBe(3042);
  });

  it("falls back to the older plan field when there are no items, and reads a decimal unit price", () => {
    expect(monthlyAmountCents({ plan: { amount: 4700, interval: "month", interval_count: 1 }, quantity: 1 }, NOW)).toBe(4700);
    expect(monthlyAmountCents({ items: { data: [{ price: { unit_amount_decimal: "4700", recurring: { interval: "month" } } }] } }, NOW)).toBe(4700);
  });

  it("takes off a lasting coupon, but not a one-time or ended one, nor an unexpanded id", () => {
    const base = { items: { data: [item(4700, "month")] } };
    expect(monthlyAmountCents({ ...base, discount: { coupon: { percent_off: 50, duration: "forever" } } }, NOW)).toBe(2350);
    expect(monthlyAmountCents({ ...base, discounts: [{ id: "di_1", coupon: { amount_off: 700, duration: "repeating" } }] }, NOW)).toBe(4000);
    expect(monthlyAmountCents({ ...base, discount: { id: "di_1", coupon: { amount_off: 700, duration: "forever" } }, discounts: [{ id: "di_1", coupon: { amount_off: 700, duration: "forever" } }] }, NOW)).toBe(4000);
    expect(monthlyAmountCents({ ...base, discounts: [{ coupon: { amount_off: 700, duration: "once" } }] }, NOW)).toBe(4700);
    expect(monthlyAmountCents({ ...base, discount: { coupon: { percent_off: 50, duration: "repeating" }, end: NOW / 1000 - 60 } }, NOW)).toBe(4700);
    expect(monthlyAmountCents({ ...base, discounts: ["di_unexpanded"] }, NOW)).toBe(4700);
    expect(monthlyAmountCents({ ...base, discount: { coupon: { amount_off: 9999, duration: "forever" } } }, NOW)).toBe(0);
  });

  it("is zero for no data or an unknown interval", () => {
    expect(monthlyAmountCents(null, NOW)).toBe(0);
    expect(monthlyAmountCents({ items: { data: [item(4700, "fortnight")] } }, NOW)).toBe(0);
    expect(monthlyAmountCents({ items: { data: [item(4700, "month", 0)] } }, NOW)).toBe(0);
  });
});

describe("reading a stored subscription", () => {
  const ids = new Set(["prod_m"]);

  it("treats a JSON null pause as not paused, and a pause object as paused", () => {
    expect(isCollectionPaused(null)).toBe(false);
    expect(isCollectionPaused("null" as never)).toBe(false);
    expect(isCollectionPaused({ behavior: "keep_as_draft" })).toBe(true);
    expect(toRevenueSubscription(membershipRow({ pause_collection: { behavior: "void" } }), ids, NOW).paused).toBe(true);
    expect(toRevenueSubscription(membershipRow(), ids, NOW)).toMatchObject({ paused: false, membership: true, monthlyCents: 4700 });
  });

  it("marks a payment plan as not membership", () => {
    expect(toRevenueSubscription(membershipRow(), new Set(["prod_other"]), NOW).membership).toBe(false);
  });

  it("reads the product id as a string or an expanded object", () => {
    expect(productIdsOf({ items: { data: [{ price: { product: { id: "prod_x" } } }] } })).toEqual(["prod_x"]);
    expect(productIdsOf({ plan: { product: "prod_y" } })).toEqual(["prod_y"]);
    expect(productIdsOf(null)).toEqual([]);
  });
});

describe("computeRevenueNow", () => {
  const none = { onHiatusNow: new Set<string>(), inProgramNow: new Set<string>() };

  it("is all zeros with no subscriptions", () => {
    expect(computeRevenueNow([], none)).toEqual({
      payingMembers: 0,
      payingMrrCents: 0,
      hiatusMembers: 0,
      hiatusMrrCents: 0,
      programPausedMembers: 0,
      programPausedMrrCents: 0,
      unexplainedPausedMembers: 0,
      unexplainedPausedMrrCents: 0,
      paymentPlans: 0,
      paymentPlanMrrCents: 0,
      stripeMrrCents: 0,
      stripeSubscriptions: 0,
    });
  });

  it("splits paused memberships into hiatus, program coverage and unexplained, keeps payment plans apart, and adds everything back for Stripe's figure", () => {
    const now = computeRevenueNow(
      [
        sub("s1", "c1"),
        sub("s2", "c2", { paused: true }),
        sub("s3", "c3", { paused: true }),
        sub("s3b", "c3b", { paused: true }),
        sub("s4", "c4", { status: "past_due" }),
        sub("s5", "c5", { membership: false, monthlyCents: 10500 }),
        sub("s6", "c6", { monthlyCents: 0 }),
        sub("s7", "c7", { status: "trialing" }),
        sub("s8", "c8", { status: "canceled" }),
        sub("s9", "c9", { paused: true }),
      ],
      // c3b is on hiatus during a cohort: the hiatus wins, as on the timeline.
      { onHiatusNow: new Set(["c2", "c3b"]), inProgramNow: new Set(["c3", "c3b"]) }
    );
    expect(now).toEqual({
      payingMembers: 2,
      payingMrrCents: 9400,
      hiatusMembers: 2,
      hiatusMrrCents: 9400,
      programPausedMembers: 1,
      programPausedMrrCents: 4700,
      unexplainedPausedMembers: 1,
      unexplainedPausedMrrCents: 4700,
      paymentPlans: 1,
      paymentPlanMrrCents: 10500,
      stripeMrrCents: 4700 * 6 + 10500, // the free plan adds nothing
      stripeSubscriptions: 8,
    });
  });

  it("counts a customer with a charged and a paused membership as paying only", () => {
    const now = computeRevenueNow([sub("a", "c1"), sub("b", "c1", { paused: true })], none);
    expect(now).toMatchObject({ payingMembers: 1, hiatusMembers: 0, programPausedMembers: 0, unexplainedPausedMembers: 0 });
  });
});
