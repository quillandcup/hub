import { describe, it, expect } from "vitest";
import {
  computeRevenueNow,
  instalmentsOf,
  instalmentsUntil,
  isCollectionPaused,
  monthlyAmountCents,
  planStandingSummary,
  productIdsOf,
  runningPaymentPlans,
  summarizePaymentPlans,
  toRevenueSubscription,
  type PaymentPlan,
  type RevenueSubscription,
} from "@/lib/revenue-metrics";
import type { PlanInvoice, PlanStanding } from "@/lib/payment-plan-standing";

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

  it("explains a pause with a comp or sponsored access, and counts the rest as unexplained", () => {
    const now = computeRevenueNow(
      [sub("s1", "c_comp", { paused: true }), sub("s2", "c_open", { paused: true, monthlyCents: 3700 }), sub("s3", "c_supported", { paused: true }), sub("s4", "c_hiatus", { paused: true })],
      {
        onHiatusNow: new Set(["c_hiatus"]),
        inProgramNow: new Set(),
        // A hiatus explains the pause by itself: a comp on top of it changes nothing.
        coveredNow: new Map([
          ["c_comp", "comp"],
          ["c_supported", "sponsored"],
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

const paidInvoice = (id: string, subscription: string, createdAt: string): PlanInvoice => ({
  stripeInvoiceId: id,
  stripeCustomerId: `cus_${subscription}`,
  stripeSubscriptionId: subscription,
  stripeProductId: "prod_retreat",
  status: "paid",
  amountDueCents: 10500,
  amountPaidCents: 10500,
  amountRemainingCents: 0,
  currency: "usd",
  createdAt,
  attemptCount: 1,
  stripeChargeId: null,
  dueAt: null,
  collectionMethod: "charge_automatically",
  nextPaymentAttemptAt: null,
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
    invoicesBySubscription: new Map([["sub_kajabi", ["2026-06-18", "2026-07-18", "2026-08-18", "2026-09-18"].map((day, i) => paidInvoice(`in_k${i}`, "sub_kajabi", `${day}T12:00:00Z`))]]),
    today: "2026-11-20",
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
    expect(plans.map((p) => [p.subscriptionId, p.endsAt, p.paid, p.due, p.instalments, p.standing.kind])).toEqual([
      // Four invoices paid; the October and November billing days have no invoice: two due by the calendar.
      ["sub_kajabi", "2026-11-18T12:00:00.000Z", 4, 6, 6, "behind"],
      // No Kajabi offer: the count comes from cancel_at, one instalment a month from May 8 until before February 1 (May to January).
      // Nothing invoiced: May to November came due by the calendar.
      ["sub_cancel", "2027-02-01T12:00:00.000Z", 0, 7, 9, "none_paid"],
      ["sub_open", null, 0, 7, null, "none_paid"],
    ]);
    expect(plans[0].standing).toMatchObject({ owedCents: 2 * 10500, inferred: 2, oldestDueDay: "2026-10-18", collection: "no_invoice" });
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
      invoicesBySubscription: new Map([["sub_ronda", ["2026-08-12", "2026-09-12", "2026-10-12", "2026-11-12"].map((day, i) => paidInvoice(`in_r${i}`, "sub_ronda", `${day}T19:20:00Z`))]]),
    });
    expect(plans[0]).toMatchObject({ paid: 4, due: 4, instalments: 8, endsAt: "2027-04-12T19:16:43.000Z", startedAt: "2026-08-12T19:07:23.000Z" });
    expect(plans[0].standing.kind).toBe("paid_up");
  });

  it("leaves a paused plan's calendar alone and reads a trial's end as the first billing day", () => {
    const plans = runningPaymentPlans({
      ...base,
      subscriptions: [
        plan("sub_paused", {}, { pause_collection: { behavior: "void" } }),
        plan("sub_trial", { trial_end: Date.parse("2026-10-08T15:00:00Z") / 1000, metadata: { kjb_offer_id: "off_plan" } }),
      ],
      invoicesBySubscription: new Map([
        ["sub_trial", [{ ...paidInvoice("in_t0", "sub_trial", "2026-05-08T15:00:00Z"), amountDueCents: 0, amountPaidCents: 0 }, paidInvoice("in_t1", "sub_trial", "2026-10-08T15:05:00Z")]],
      ]),
    });
    const of = (id: string) => plans.find((p) => p.subscriptionId === id)!;
    // Paused: nothing inferred, nothing invoiced, nothing due.
    expect(of("sub_paused").standing).toMatchObject({ kind: "nothing_due", due: 0 });
    // The $0 trial invoice is not an instalment; October was paid, November has no invoice yet.
    expect(of("sub_trial")).toMatchObject({ paid: 1, due: 2, instalments: 6 });
    expect(of("sub_trial").standing).toMatchObject({ kind: "behind", owedCents: 10500, oldestDueDay: "2026-11-08" });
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

const standing = (extra: Partial<PlanStanding> = {}): PlanStanding => ({
  kind: "paid_up",
  paid: 6,
  due: 6,
  missed: 0,
  owedCents: 0,
  inferred: 0,
  oldestDueDay: null,
  collection: null,
  nextAttemptDay: null,
  waiting: null,
  extraOpen: { invoices: 0, cents: 0 },
  ...extra,
});

describe("summarizePaymentPlans", () => {
  const p = (id: string, extra: Partial<PaymentPlan> = {}): PaymentPlan => ({
    subscriptionId: id,
    customerId: `cus_${id}`,
    name: "Example Academy: Guided Path",
    monthlyCents: 10500,
    startedAt: "2026-05-08T19:18:00Z",
    endsAt: "2027-02-08T19:18:00Z",
    paid: 6,
    due: 6,
    instalments: 10,
    standing: standing(),
    ...extra,
  });
  const TZ = "America/New_York";

  it("adds up the plans, what is still to come, and groups them by the Eastern month they end", () => {
    const summary = summarizePaymentPlans(
      [
        p("a"),
        // Two people on the same plan count as two plans: the summary names nobody.
        p("b"),
        p("c", { monthlyCents: 6700, paid: 5, instalments: 6, standing: standing({ kind: "behind", paid: 5, due: 6, missed: 1, owedCents: 6700 }), endsAt: "2026-11-18T12:00:00Z" }),
        // Past due, nothing paid: all seven instalments are still to come.
        p("d", { monthlyCents: 15400, paid: 0, instalments: 7, standing: standing({ kind: "none_paid", paid: 0, due: 4, missed: 4, owedCents: 4 * 15400 }), endsAt: "2027-03-20T15:15:14Z" }),
        // The total is unknown: counted as running, not in what is still to come.
        p("e", { monthlyCents: 4000, paid: 3, instalments: null, endsAt: null }),
        // Paid more than its total (a retried charge): nothing still to come, never negative.
        p("f", { monthlyCents: 1000, paid: 4, instalments: 3, endsAt: "2027-02-01T03:00:00Z" }),
      ],
      TZ
    );
    expect(summary).toMatchObject({ running: 6, monthlyCents: 10500 * 2 + 6700 + 15400 + 4000 + 1000, unknownTotal: 1, behind: 2, missedPayments: 5, owedCents: 6700 + 4 * 15400, paidUp: 4 });
    expect(planStandingSummary(summary)).toBe("2 plans are behind: 5 payments, $683.00 owed. 4 are paid up.");
    expect(summary.stillToComeCents).toBe(4 * 10500 * 2 + 6700 + 7 * 15400);
    expect(summary.byEndMonth).toEqual([
      { month: "2026-11", plans: 1, monthlyCents: 6700, stillToComeCents: 6700 },
      // 03:00 UTC on February 1 is still January 31 in Eastern time.
      { month: "2027-01", plans: 1, monthlyCents: 1000, stillToComeCents: 0 },
      { month: "2027-02", plans: 2, monthlyCents: 21000, stillToComeCents: 84000 },
      { month: "2027-03", plans: 1, monthlyCents: 15400, stillToComeCents: 107800 },
      { month: null, plans: 1, monthlyCents: 4000, stillToComeCents: 0 },
    ]);
  });

  it("is all zeros with no plans", () => {
    expect(summarizePaymentPlans([], TZ)).toEqual({ running: 0, monthlyCents: 0, stillToComeCents: 0, unknownTotal: 0, behind: 0, missedPayments: 0, owedCents: 0, paidUp: 0, byEndMonth: [] });
  });
});

describe("planStandingSummary", () => {
  it("says who is behind and by how much, then how many are paid up", () => {
    expect(planStandingSummary({ behind: 1, missedPayments: 1, owedCents: 6700, paidUp: 1 })).toBe("1 plan is behind: 1 payment, $67.00 owed. 1 is paid up.");
    expect(planStandingSummary({ behind: 3, missedPayments: 4, owedCents: 82600, paidUp: 0 })).toBe("3 plans are behind: 4 payments, $826.00 owed.");
    expect(planStandingSummary({ behind: 0, missedPayments: 0, owedCents: 0, paidUp: 5 })).toBe("All 5 are paid up.");
    expect(planStandingSummary({ behind: 0, missedPayments: 0, owedCents: 0, paidUp: 1 })).toBe("It is paid up.");
  });
});
