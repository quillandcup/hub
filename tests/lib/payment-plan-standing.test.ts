import { describe, it, expect } from "vitest";
import { billingDayAfter, byWhatIsOwed, planStanding, standingLabel, toPlanInvoice, type PlanInvoice, type PlanSchedule } from "@/lib/payment-plan-standing";
import type { StripeInvoiceRow } from "@/lib/data/billing";

let n = 0;
const invoice = (createdAt: string, extra: Partial<PlanInvoice> = {}): PlanInvoice => ({
  stripeInvoiceId: `in_${++n}`,
  stripeCustomerId: "cus_1",
  stripeSubscriptionId: "sub_1",
  stripeProductId: "prod_plan",
  status: "paid",
  amountDueCents: 6700,
  amountPaidCents: 6700,
  amountRemainingCents: 0,
  currency: "usd",
  createdAt,
  attemptCount: 1,
  stripeChargeId: null,
  dueAt: null,
  collectionMethod: "charge_automatically",
  nextPaymentAttemptAt: null,
  ...extra,
});
const open = (createdAt: string, extra: Partial<PlanInvoice> = {}) => invoice(createdAt, { status: "open", amountPaidCents: 0, amountRemainingCents: 6700, attemptCount: 0, ...extra });
const emailed = (createdAt: string, dueAt: string, extra: Partial<PlanInvoice> = {}) => open(createdAt, { collectionMethod: "send_invoice", dueAt, ...extra });

const schedule = (extra: Partial<PlanSchedule> = {}): PlanSchedule => ({
  anchorAt: "2026-06-18T15:56:29Z",
  trialEndsAt: null,
  intervalMonths: 1,
  paused: false,
  instalmentCents: 6700,
  instalments: 6,
  collectionMethod: "charge_automatically",
  ...extra,
});
/** Monthly invoices on the 18th, from June, `count` of them. */
const monthly = (count: number, make: (createdAt: string) => PlanInvoice = (at) => invoice(at)) =>
  Array.from({ length: count }, (_, i) => make(`2026-${String(6 + i).padStart(2, "0")}-18T16:56:29Z`));

describe("planStanding", () => {
  it("is paid up when every instalment that came due is paid, counting a first instalment a coupon made free", () => {
    // A 10-instalment plan from May 8: the first invoice was $0 (a member coupon), then six charges. On December 1, seven came due.
    const invoices = [invoice("2026-05-08T22:27:08Z", { amountDueCents: 0, amountPaidCents: 0, attemptCount: 0 })];
    for (let m = 6; m <= 11; m++) invoices.push(invoice(`2026-${String(m).padStart(2, "0")}-08T23:27:08Z`, { amountDueCents: 10500, amountPaidCents: 10500 }));
    const s = planStanding(invoices, schedule({ anchorAt: "2026-05-08T22:27:08Z", instalments: 10, instalmentCents: 10500 }), "2026-12-01");
    expect(s).toMatchObject({ kind: "paid_up", paid: 7, due: 7, missed: 0, owedCents: 0, inferred: 0, collection: null });
    expect(standingLabel(s)).toEqual({ headline: "Paid up", details: [] });
  });

  it("is behind by one when an emailed invoice is still open after its due date", () => {
    const invoices = [...monthly(5), emailed("2026-11-18T16:56:29Z", "2026-11-21T16:56:29Z")];
    const s = planStanding(invoices, schedule({ collectionMethod: "send_invoice" }), "2026-12-01");
    expect(s).toMatchObject({ kind: "behind", paid: 5, due: 6, missed: 1, owedCents: 6700, oldestDueDay: "2026-11-21", collection: "invoice_emailed" });
    expect(standingLabel(s)).toEqual({ headline: "Behind: 1 payment, $67.00", details: ["due since 11/21/2026", "invoice emailed, not paid"] });
  });

  it("is not behind while an emailed invoice is before its due date: it is waiting, not owed", () => {
    const invoices = [...monthly(5), emailed("2026-11-18T16:56:29Z", "2026-12-03T16:56:29Z")];
    const s = planStanding(invoices, schedule({ collectionMethod: "send_invoice" }), "2026-12-01");
    expect(s).toMatchObject({ kind: "paid_up", paid: 5, due: 5, missed: 0, waiting: { amountCents: 6700, dueDay: "2026-12-03" } });
    expect(standingLabel(s).details).toEqual(["next invoice sent, $67.00 due 12/3/2026"]);
  });

  it("says a card charge failed, and whether Stripe is still trying", () => {
    const retrying = planStanding([...monthly(5), open("2026-11-18T16:56:29Z", { attemptCount: 2, nextPaymentAttemptAt: "2026-12-03T17:00:00Z" })], schedule(), "2026-12-01");
    expect(retrying).toMatchObject({ kind: "behind", collection: "card_retrying", nextAttemptDay: "2026-12-03", oldestDueDay: "2026-11-18" });
    expect(standingLabel(retrying).details).toEqual(["due since 11/18/2026", "card charge failed, Stripe tries again on 12/3/2026"]);

    const stopped = planStanding([...monthly(5), open("2026-11-18T16:56:29Z", { attemptCount: 4 })], schedule(), "2026-12-01");
    expect(standingLabel(stopped).details).toContain("card charge failed, Stripe stopped trying");

    // Written off as uncollectible: still owed, and the Billing tab shows it as failed too.
    const writtenOff = planStanding([...monthly(5), open("2026-11-18T16:56:29Z", { status: "uncollectible", attemptCount: 4 })], schedule(), "2026-12-01");
    expect(writtenOff).toMatchObject({ kind: "behind", missed: 1, owedCents: 6700, collection: "card_stopped" });

    const untried = planStanding([...monthly(5), open("2026-11-18T16:56:29Z")], schedule(), "2026-12-01");
    expect(standingLabel(untried).details).toContain("not attempted yet");
  });

  it("counts a billing day with no invoice from Stripe as due, at the plan's price", () => {
    // Four invoices (June to September); October and November should have had one.
    const s = planStanding(monthly(4), schedule(), "2026-12-01");
    expect(s).toMatchObject({ kind: "behind", paid: 4, due: 6, missed: 2, inferred: 2, owedCents: 2 * 6700, oldestDueDay: "2026-10-18", collection: "no_invoice" });
    expect(standingLabel(s)).toEqual({ headline: "Behind: 2 payments, $134.00", details: ["due since 10/18/2026", "no invoice in Stripe yet"] });
  });

  it("says no payment yet when nothing was paid, with the oldest due date", () => {
    const invoices = ["08", "09", "10", "11"].map((m) => emailed(`2026-${m}-20T15:15:14Z`, `2026-${m}-23T15:15:14Z`, { amountDueCents: 15400, amountRemainingCents: 15400 }));
    const s = planStanding(invoices, schedule({ anchorAt: "2026-08-20T15:15:14Z", instalments: 7, instalmentCents: 15400, collectionMethod: "send_invoice" }), "2026-12-01");
    expect(s).toMatchObject({ kind: "none_paid", paid: 0, due: 4, missed: 4, owedCents: 61600, oldestDueDay: "2026-08-23" });
    expect(standingLabel(s)).toEqual({ headline: "No payment yet: 4 payments, $616.00", details: ["due since 8/23/2026", "invoice emailed, not paid"] });
  });

  it("keeps a partly refunded instalment paid, and owes only what is left on a partly paid invoice", () => {
    // Stripe keeps a refunded invoice `paid`; the refund is on the charge, not a missed payment.
    const refunded = planStanding(monthly(6, (at) => invoice(at)), schedule(), "2026-12-01");
    expect(refunded).toMatchObject({ kind: "finished", missed: 0, owedCents: 0 });
    const partly = planStanding([...monthly(5), open("2026-11-18T16:56:29Z", { amountPaidCents: 2000, amountRemainingCents: 4700, attemptCount: 1 })], schedule(), "2026-12-01");
    expect(partly).toMatchObject({ missed: 1, owedCents: 4700 });
    // Without amount_remaining, what is due less what was paid.
    const noRemaining = planStanding([...monthly(5), open("2026-11-18T16:56:29Z", { amountPaidCents: 2000, amountRemainingCents: 0 })], schedule(), "2026-12-01");
    expect(noRemaining.owedCents).toBe(4700);
  });

  it("reads due days in Eastern time: 23:30 is still the day before, 00:30 is the day itself", () => {
    // A card charge created at 23:30 Eastern on November 17 (04:30 UTC on the 18th) was due on the 17th: owed from the 18th.
    const lateEvening = [...monthly(5).slice(0, 5), open("2026-11-18T04:30:00Z")];
    expect(planStanding(lateEvening, schedule({ instalments: null, anchorAt: null }), "2026-11-18").missed).toBe(1);
    expect(planStanding(lateEvening, schedule({ instalments: null, anchorAt: null }), "2026-11-17").missed).toBe(0);
    // Created at 00:30 Eastern on the 18th (05:30 UTC): due on the 18th, not owed until the 19th.
    const justAfterMidnight = [...monthly(5).slice(0, 5), open("2026-11-18T05:30:00Z")];
    expect(planStanding(justAfterMidnight, schedule({ instalments: null, anchorAt: null }), "2026-11-18").missed).toBe(0);
    expect(planStanding(justAfterMidnight, schedule({ instalments: null, anchorAt: null }), "2026-11-19").missed).toBe(1);
    // The calendar bills on the anchor's Eastern day. 00:30 EDT on June 18 (04:30 UTC) bills on the 18th: on November 18
    // only October's billing day has passed without an invoice; 23:30 EDT on June 17 (03:30 UTC on the 18th) bills on the
    // 17th, so November's has passed too.
    expect(planStanding(monthly(4), schedule({ anchorAt: "2026-06-18T04:30:00Z" }), "2026-11-18").inferred).toBe(1);
    expect(planStanding(monthly(4), schedule({ anchorAt: "2026-06-18T03:30:00Z" }), "2026-11-18").inferred).toBe(2);
  });

  it("is finished when every instalment is paid", () => {
    const s = planStanding(monthly(6), schedule(), "2026-12-20");
    expect(s).toMatchObject({ kind: "finished", paid: 6, due: 6 });
    expect(standingLabel(s).headline).toBe("Finished");
  });

  it("does not owe a second open invoice for a billing day that was paid, and says to void it", () => {
    // A plan re-created the same day: the first (emailed) invoice stayed open, the second was charged.
    const invoices = [emailed("2026-08-12T19:16:43Z", "2026-08-17T19:16:43Z", { amountDueCents: 10000, amountRemainingCents: 10000 }), invoice("2026-08-12T19:20:00Z", { amountDueCents: 10000, amountPaidCents: 10000 })];
    for (const m of ["09", "10", "11"]) invoices.push(invoice(`2026-${m}-12T19:20:00Z`, { amountDueCents: 10000, amountPaidCents: 10000 }));
    const s = planStanding(invoices, schedule({ anchorAt: "2026-08-12T19:16:43Z", instalments: 8, instalmentCents: 10000 }), "2026-12-01");
    expect(s).toMatchObject({ kind: "paid_up", paid: 4, due: 4, owedCents: 0, extraOpen: { invoices: 1, cents: 10000 } });
    expect(standingLabel(s).details).toEqual(["1 extra open invoice ($100.00) for a billing day already paid: void in Stripe"]);
  });

  it("leaves out draft and void invoices, and says nothing is due yet on a plan that has not billed", () => {
    const s = planStanding([invoice("2026-11-30T15:00:00Z", { status: "void" }), invoice("2026-11-30T15:00:00Z", { status: "draft" })], schedule({ anchorAt: "2026-12-01T15:00:00Z" }), "2026-12-01");
    expect(s).toMatchObject({ kind: "nothing_due", paid: 0, due: 0 });
    expect(standingLabel(s).headline).toBe("Nothing due yet");
  });

  it("does not infer from a calendar in weeks", () => {
    expect(planStanding([], schedule({ intervalMonths: 12 / 52 }), "2026-12-01")).toMatchObject({ kind: "nothing_due", inferred: 0 });
  });
});

describe("billingDayAfter", () => {
  it("steps whole months and bills the 31st on the last day of a shorter month", () => {
    expect(billingDayAfter("2026-01-31", 1, 1)).toBe("2026-02-28");
    expect(billingDayAfter("2026-11-18", 2, 1)).toBe("2027-01-18");
    expect(billingDayAfter("2026-05-08", 1, 3)).toBe("2026-08-08");
  });
});

describe("byWhatIsOwed", () => {
  it("puts plans that owe first, the most owed first, and keeps the others in order", () => {
    const at = (id: string, kind: "behind" | "none_paid" | "paid_up", owedCents: number) => ({ id, standing: { ...planStanding([], schedule({ anchorAt: null }), "2026-12-01"), kind, owedCents } });
    const sorted = byWhatIsOwed([at("a", "paid_up", 0), at("b", "behind", 6700), at("c", "paid_up", 0), at("d", "none_paid", 61600)]);
    expect(sorted.map((p) => p.id)).toEqual(["d", "b", "a", "c"]);
  });
});

describe("toPlanInvoice", () => {
  it("reads a stored invoice", () => {
    const row = {
      stripe_invoice_id: "in_x", stripe_customer_id: "cus_x", stripe_subscription_id: "sub_x", stripe_product_id: "prod_x", status: "open", amount_due: 100, amount_paid: 0, amount_remaining: 100,
      currency: "usd", created_at_stripe: "2026-11-18T00:00:00Z", attempt_count: 2, stripe_charge_id: null, due_date: null, collection_method: "charge_automatically", next_payment_attempt: "2026-11-20T00:00:00Z",
    } as StripeInvoiceRow;
    expect(toPlanInvoice(row)).toMatchObject({ stripeInvoiceId: "in_x", amountRemainingCents: 100, attemptCount: 2, nextPaymentAttemptAt: "2026-11-20T00:00:00Z", collectionMethod: "charge_automatically" });
  });
});
