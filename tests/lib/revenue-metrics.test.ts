import { describe, it, expect } from "vitest";
import {
  computeRevenueNow,
  groupPaymentPlans,
  instalmentsOf,
  instalmentsUntil,
  isCollectionPaused,
  monthlyAmountCents,
  paidLabel,
  productIdsOf,
  runningPaymentPlans,
  toRevenueSubscription,
  type PaymentPlan,
  type RevenueSubscription,
} from "@/lib/revenue-metrics";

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
      coveredPausedMembers: 0,
      coveredPausedMrrCents: 0,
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
      coveredPausedMembers: 0,
      coveredPausedMrrCents: 0,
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

  it("explains a pause with a comp, supported access or a gift, and counts the rest as unexplained", () => {
    const now = computeRevenueNow(
      [sub("s1", "c_comp", { paused: true }), sub("s2", "c_open", { paused: true, monthlyCents: 3700 }), sub("s3", "c_gift", { paused: true }), sub("s4", "c_hiatus", { paused: true })],
      {
        onHiatusNow: new Set(["c_hiatus"]),
        inProgramNow: new Set(),
        // A hiatus explains the pause by itself: a comp on top of it changes nothing.
        coveredNow: new Map([
          ["c_comp", "comp"],
          ["c_gift", "gift"],
          ["c_hiatus", "comp"],
        ]),
      }
    );
    expect(now).toMatchObject({ hiatusMembers: 1, coveredPausedMembers: 2, coveredPausedMrrCents: 9400, unexplainedPausedMembers: 1, unexplainedPausedMrrCents: 3700 });
    // Who they are is the billing reconciliation's to list, not this figure's.
    expect(Object.keys(now)).not.toContain("pausedWithoutHiatusOrProgram");
  });
});

describe("instalmentsOf", () => {
  it("reads the number of payments from a Kajabi price description", () => {
    expect(instalmentsOf("6 monthly payments of $67.00 USD")).toBe(6);
    expect(instalmentsOf("2 payments of $100.00 USD")).toBe(2);
    expect(instalmentsOf("$47.00 USD per month")).toBeNull();
    expect(instalmentsOf(null)).toBeNull();
  });
});

describe("runningPaymentPlans", () => {
  const plan = (id: string, extra: Record<string, unknown> = {}, row: Record<string, unknown> = {}) => ({
    stripe_subscription_id: id,
    stripe_customer_id: `cus_${id}`,
    status: "active",
    pause_collection: null,
    created_at_stripe: "2026-05-08T15:00:00Z",
    data: { items: { data: [{ quantity: 1, price: { product: "prod_retreat", unit_amount: 10500, recurring: { interval: "month", interval_count: 1 } } }] }, ...extra },
    ...row,
  });
  const base = {
    membershipProductIds: new Set(["prod_m"]),
    productNames: new Map([["prod_retreat", "Example Retreat Payment Plan"]]),
    offers: new Map([["off_plan", { name: "Example Retreat Offer", priceDescription: "6 monthly payments of $105.00 USD" }]]),
    paidCounts: new Map([["sub_kajabi", 4]]),
    nowMs: NOW,
  };

  it("lists live plans that are not the membership, with the expected end from cancel_at or the Kajabi offer's instalments", () => {
    const plans = runningPaymentPlans({
      ...base,
      subscriptions: [
        // Stripe knows when it ends.
        plan("sub_cancel", { cancel_at: Date.parse("2027-02-01T12:00:00Z") / 1000 }),
        // Kajabi's offer says 6 payments: the last is 5 months after the start.
        plan("sub_kajabi", { start_date: Date.parse("2026-06-18T12:00:00Z") / 1000, metadata: { kjb_offer_id: "off_plan" } }),
        // Neither says.
        plan("sub_open", {}, { status: "past_due" }),
        plan("sub_done", {}, { status: "canceled" }),
        membershipRow({ stripe_subscription_id: "sub_m", created_at_stripe: null }),
      ],
    });
    expect(plans.map((p) => [p.subscriptionId, p.endsAt, p.paid, p.instalments, p.pastDue])).toEqual([
      ["sub_kajabi", "2026-11-18T12:00:00.000Z", 4, 6, false],
      // No Kajabi offer: the count comes from cancel_at, one instalment a month from May 8 until before February 1 (May to January).
      ["sub_cancel", "2027-02-01T12:00:00.000Z", 0, 9, false],
      ["sub_open", null, 0, null, true],
    ]);
    expect(plans[0]).toMatchObject({ name: "Example Retreat Payment Plan", monthlyCents: 10500, startedAt: "2026-06-18T12:00:00.000Z", customerId: "cus_sub_kajabi" });
  });

  it("counts a Stripe plan's instalments from its billing anchor up to cancel_at, as a retreat balance made in Stripe is", () => {
    // Started a few minutes before its billing anchor; cancels on the anchor's day eight months on: eight instalments.
    const plans = runningPaymentPlans({
      ...base,
      subscriptions: [
        plan("sub_ronda", {
          start_date: Date.parse("2026-08-12T19:07:23Z") / 1000,
          billing_cycle_anchor: Date.parse("2026-08-12T19:16:43Z") / 1000,
          cancel_at: Date.parse("2027-04-12T19:16:43Z") / 1000,
        }),
      ],
      paidCounts: new Map([["sub_ronda", 4]]),
    });
    expect(plans[0]).toMatchObject({ paid: 4, instalments: 8, endsAt: "2027-04-12T19:16:43.000Z", startedAt: "2026-08-12T19:07:23.000Z" });
  });

  it("names a plan by its Kajabi offer when the product has no name, and is empty with no plans", () => {
    const plans = runningPaymentPlans({ ...base, productNames: new Map(), subscriptions: [plan("sub_kajabi", { metadata: { platform_product_ID: "off_plan" } })] });
    expect(plans[0]).toMatchObject({ name: "Example Retreat Offer", startedAt: "2026-05-08T15:00:00.000Z", endsAt: "2026-10-08T15:00:00.000Z" });
    expect(runningPaymentPlans({ ...base, subscriptions: [] })).toEqual([]);
  });
});

describe("instalmentsUntil", () => {
  const at = (iso: string) => Date.parse(iso);
  it("counts one on the anchor and one each interval before the cancellation", () => {
    expect(instalmentsUntil(at("2026-08-20T15:15:14Z"), at("2027-03-20T15:15:14Z"), 1)).toBe(7);
    // A cancellation a day after a billing day still gets that instalment.
    expect(instalmentsUntil(at("2026-08-20T15:15:14Z"), at("2027-03-21T15:15:14Z"), 1)).toBe(8);
    // Every two months.
    expect(instalmentsUntil(at("2026-01-10T00:00:00Z"), at("2026-07-10T00:00:00Z"), 2)).toBe(3);
  });
  it("is one when the plan cancels before its second billing day, and null when it cancels before it starts", () => {
    expect(instalmentsUntil(at("2026-08-20T15:00:00Z"), at("2026-08-20T16:00:00Z"), 1)).toBe(1);
    expect(instalmentsUntil(at("2026-08-20T15:00:00Z"), at("2026-08-20T15:00:00Z"), 1)).toBeNull();
    expect(instalmentsUntil(at("2026-08-20T15:00:00Z"), at("2027-08-20T15:00:00Z"), 0)).toBeNull();
  });
});

describe("groupPaymentPlans", () => {
  const p = (id: string, extra: Partial<PaymentPlan> = {}): PaymentPlan => ({
    subscriptionId: id,
    customerId: `cus_${id}`,
    name: "Example Academy: Guided Path",
    monthlyCents: 10500,
    startedAt: "2026-05-08T19:18:00Z",
    endsAt: "2027-02-08T19:18:00Z",
    paid: 6,
    instalments: 10,
    pastDue: false,
    ...extra,
  });
  const TZ = "America/New_York";

  it("makes two people on the same plan one row, with the total a month", () => {
    const groups = groupPaymentPlans([p("a"), p("b", { startedAt: "2026-05-08T22:27:00Z", endsAt: "2027-02-08T22:27:00Z" }), p("c", { name: "Example Retreat Balance", monthlyCents: 10000, instalments: null, paid: 4 })], TZ);
    expect(groups).toHaveLength(2);
    expect(groups[0]).toMatchObject({ name: "Example Academy: Guided Path", people: 2, plans: 2, monthlyCents: 10500, totalMonthlyCents: 21000, startedAt: "2026-05-08T19:18:00Z", sameStartDay: true, endsAt: "2027-02-08T22:27:00Z", sameEndDay: true, paidMin: 6, paidMax: 6, instalments: 10, pastDue: 0 });
    expect(groups[1]).toMatchObject({ name: "Example Retreat Balance", people: 1, totalMonthlyCents: 10000, instalments: null });
  });

  it("keeps apart plans that differ in price or start month, and spans the days and payments of one that started on different days", () => {
    const groups = groupPaymentPlans(
      [
        p("a", { startedAt: "2026-05-02T15:00:00Z", endsAt: "2027-02-02T15:00:00Z", paid: 5, pastDue: true }),
        p("b", { startedAt: "2026-05-20T15:00:00Z", endsAt: "2027-02-20T15:00:00Z" }),
        p("c", { monthlyCents: 9900 }),
        p("d", { startedAt: "2026-06-08T15:00:00Z", endsAt: "2027-03-08T15:00:00Z" }),
        // One person holding two of the same plan: one person, two plans, both counted in the total.
        p("e", { customerId: "cus_a", startedAt: "2026-05-03T15:00:00Z", endsAt: "2027-02-03T15:00:00Z" }),
      ],
      TZ
    );
    expect(groups.map((g) => [g.monthlyCents, g.people, g.plans, g.totalMonthlyCents])).toEqual([
      [10500, 2, 3, 31500],
      [9900, 1, 1, 9900],
      [10500, 1, 1, 10500],
    ]);
    expect(groups[0]).toMatchObject({ startedAt: "2026-05-02T15:00:00Z", sameStartDay: false, endsAt: "2027-02-20T15:00:00Z", sameEndDay: false, paidMin: 5, paidMax: 6, pastDue: 1 });
  });

  it("groups by the Eastern month: a plan started late on April 30 Eastern is April's, not May's", () => {
    const groups = groupPaymentPlans([p("a", { startedAt: "2026-05-01T03:30:00Z", endsAt: null, instalments: null }), p("b", { startedAt: "2026-05-01T04:30:00Z", endsAt: null, instalments: null })], TZ);
    expect(groups).toHaveLength(2);
    expect(groupPaymentPlans([], TZ)).toEqual([]);
  });
});

describe("paidLabel", () => {
  const g = { paidMin: 6, paidMax: 6, instalments: 10 as number | null, pastDue: 0, plans: 1 };
  it("says how many of how many, or how many so far when the total is unknown", () => {
    expect(paidLabel(g)).toBe("6 of 10");
    expect(paidLabel({ ...g, paidMin: 4, paidMax: 4, instalments: null })).toBe("4 so far");
    expect(paidLabel({ ...g, paidMin: 0, paidMax: 0, instalments: null })).toBe("0 so far");
    expect(paidLabel({ ...g, paidMin: 5, plans: 2 })).toBe("5–6 of 10");
  });
  it("says when Stripe has a plan past due", () => {
    expect(paidLabel({ ...g, paidMin: 0, paidMax: 0, instalments: 7, pastDue: 1 })).toBe("0 of 7, past due");
    expect(paidLabel({ ...g, paidMin: 5, plans: 2, pastDue: 1 })).toBe("5–6 of 10, 1 past due");
  });
});
