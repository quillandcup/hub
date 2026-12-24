import { describe, expect, it } from "vitest";
import { buildPurchaseSchedules, type PurchaseReconInput, type ReconAttendee, type ReconKajabiPurchase } from "@/lib/billing-purchases";
import type { PurchaseSchedule, ReconCharge, ReconInvoice, ReconSubscription } from "@/lib/billing-reconciliation";

/**
 * A Stripe product sold by hand in Stripe and linked to an event (`community_event_stripe_products`): its invoices are
 * payments for the event in the billing reconciliation, beside the Kajabi deposit, and its overdue invoices are flagged
 * in the event's block.
 */

const M = (n: number) => `mbr_AAAAAAAAAAA${n}`;
const CUS = (n: number) => `cus_${n}`;
const EV1 = "evt_AAAAAAAAAAA1";
const EV2 = "evt_AAAAAAAAAAA2";
const DEPOSIT = "offer_deposit";
const KAJABI_PLAN = "offer_kajabi_plan";
const PLAN_PRODUCT = "prod_plan";
const BALANCE_PRODUCT = "prod_balance";

const deposit = (member: number, extra: Partial<ReconKajabiPurchase> = {}): ReconKajabiPurchase => ({
  purchaseId: `p_${member}`,
  memberId: M(member),
  offerId: DEPOSIT,
  createdAt: "2026-01-05T15:00:00Z",
  deactivatedAt: null,
  amountCents: 25_000,
  paymentType: "single",
  quantity: 1,
  ...extra,
});
const depositCharge = (member: number): ReconCharge => ({
  stripeChargeId: `ch_dep_${member}`,
  stripeCustomerId: CUS(member),
  stripeInvoiceId: null,
  status: "succeeded",
  amountCents: 25_000,
  amountRefundedCents: 0,
  failureCode: null,
  createdAt: "2026-01-05T15:00:05Z",
  kajabiOfferId: DEPOSIT,
  description: "Retreat Deposit",
});
const planSub = (member: number, extra: Partial<ReconSubscription> = {}): ReconSubscription => ({
  stripeSubscriptionId: `sub_plan_${member}`,
  stripeCustomerId: CUS(member),
  status: "active",
  createdAt: "2026-02-01T15:00:00Z",
  canceledAt: null,
  billingAnchor: null,
  paused: false,
  kajabiOfferId: null,
  collectionMethod: "send_invoice",
  ...extra,
});
/** A plan instalment of $154, emailed, due 30 days after it is sent. */
const instalment = (member: number, month: string, status: string, extra: Partial<ReconInvoice> = {}): ReconInvoice => ({
  stripeInvoiceId: `in_${member}_${month}`,
  stripeCustomerId: CUS(member),
  stripeSubscriptionId: `sub_plan_${member}`,
  stripeProductId: PLAN_PRODUCT,
  status,
  amountDueCents: 15_400,
  amountPaidCents: status === "paid" ? 15_400 : 0,
  currency: "usd",
  createdAt: `${month}-01T15:00:00Z`,
  attemptCount: 0,
  stripeChargeId: status === "paid" ? `ch_${member}_${month}` : null,
  dueAt: `${month}-28T15:00:00Z`,
  collectionMethod: "send_invoice",
  ...extra,
});
const paidCharge = (invoice: ReconInvoice, refunded = 0): ReconCharge => ({
  stripeChargeId: invoice.stripeChargeId as string,
  stripeCustomerId: invoice.stripeCustomerId,
  stripeInvoiceId: invoice.stripeInvoiceId,
  status: "succeeded",
  amountCents: invoice.amountPaidCents,
  amountRefundedCents: refunded,
  failureCode: null,
  createdAt: invoice.createdAt,
});
const attendee = (member: number, eventId = EV1, source: ReconAttendee["source"] = null, extra: Partial<ReconAttendee> = {}): ReconAttendee => ({ eventId, memberId: M(member), source, fromEventId: null, ...extra });

const base = (over: Partial<PurchaseReconInput> = {}): PurchaseReconInput => ({
  today: "2026-06-01",
  members: [1, 2, 3, 4].map((n) => ({ id: M(n), status: "active", stripeCustomerIds: [CUS(n)] })),
  purchases: [],
  offers: [
    { offerId: DEPOSIT, name: "Retreat Deposit", priceText: "$250.00 one time", kind: "event" },
    { offerId: KAJABI_PLAN, name: "Retreat Kajabi Plan", priceText: "$100.00 every month", kind: "event" },
  ],
  events: [
    { id: EV1, slug: "spring-retreat", title: "Spring Retreat", startsAt: "2026-04-10" },
    { id: EV2, slug: "fall-retreat", title: "Fall Retreat", startsAt: "2026-10-10" },
  ],
  eventLinks: [
    { eventId: EV1, offerId: DEPOSIT, purchasedFrom: null, purchasedUntil: null },
    { eventId: EV1, offerId: KAJABI_PLAN, purchasedFrom: null, purchasedUntil: null },
  ],
  eventProducts: [
    { eventId: EV1, productId: PLAN_PRODUCT, name: "Retreat Payment Plan" },
    { eventId: EV1, productId: BALANCE_PRODUCT, name: "Retreat Balance" },
  ],
  attendees: [],
  notAttending: [],
  invoices: [],
  charges: [],
  subscriptions: [],
  ...over,
});

const of = (schedules: PurchaseSchedule[], member: number) => schedules.filter((s) => s.memberId === M(member));
const attention = (schedules: PurchaseSchedule[], member: number) => of(schedules, member).flatMap((s) => s.rows.filter((r) => r.needsAttention).map((r) => r.status));
const invoiceIds = (schedules: PurchaseSchedule[]) => schedules.flatMap((s) => s.rows.flatMap((r) => r.transactions.map((t) => t.invoiceId)));

describe("a Kajabi deposit and a Stripe plan linked to the event", () => {
  const paidPlan = [instalment(1, "2026-02", "paid"), instalment(1, "2026-03", "paid"), instalment(1, "2026-04", "paid")];
  const input = base({
    purchases: [deposit(1)],
    charges: [depositCharge(1), ...paidPlan.map((i) => paidCharge(i))],
    invoices: paidPlan,
    subscriptions: [planSub(1)],
    attendees: [attendee(1)],
  });

  it("needs no look when everything is paid", () => {
    expect(attention(buildPurchaseSchedules(input), 1)).toEqual([]);
  });

  it("shows the plan in its own block under the event, right beside the deposit", () => {
    const schedules = of(buildPurchaseSchedules(input), 1);
    // Newest first, like every member's blocks.
    expect(schedules.map((s) => [s.label, s.purchase?.offerName, s.event?.id])).toEqual([
      ["Spring Retreat", "Retreat Payment Plan", EV1],
      ["Spring Retreat", "Retreat Deposit", EV1],
    ]);
    const plan = schedules[0];
    expect(plan).toMatchObject({
      purchaseType: "event",
      key: `${M(1)}:event:${EV1}:product:${PLAN_PRODUCT}`,
      start: "2026-02-01",
      notes: ["Sold in Stripe as a product linked to this event, not through Kajabi."],
      purchase: { purchaseId: null, priceText: "$154.00 per invoice, invoices emailed", day: "2026-02-01", status: "active", granted: false },
    });
    expect(plan.rows.map((r) => [r.status, r.transactions[0].invoiceId])).toEqual([
      ["paid", "in_1_2026-02"],
      ["paid", "in_1_2026-03"],
      ["paid", "in_1_2026-04"],
    ]);
  });

  it("keeps the event's blocks together when another purchase falls between them", () => {
    const fall = { offerId: "offer_fall", name: "Fall Retreat", priceText: null, kind: "event" as const };
    const schedules = of(
      buildPurchaseSchedules({
        ...input,
        offers: [...input.offers, fall],
        eventLinks: [...input.eventLinks, { eventId: EV2, offerId: "offer_fall", purchasedFrom: null, purchasedUntil: null }],
        purchases: [deposit(1), deposit(1, { purchaseId: "p_fall", offerId: "offer_fall", createdAt: "2026-01-20T15:00:00Z" })],
        attendees: [attendee(1), attendee(1, EV2)],
      }),
      1
    );
    expect(schedules.map((s) => s.purchase?.offerName)).toEqual(["Retreat Payment Plan", "Retreat Deposit", "Fall Retreat"]);
  });

  it("an attendee who paid only through the linked product is not missing a payment", () => {
    const schedules = buildPurchaseSchedules(base({ invoices: paidPlan, charges: paidPlan.map((i) => paidCharge(i)), subscriptions: [planSub(1)], attendees: [attendee(1)] }));
    expect(attention(schedules, 1)).toEqual([]);
    expect(of(schedules, 1).flatMap((s) => s.rows.map((r) => r.status))).not.toContain("missing_payment");
  });

  it("a plan whose every payment was refunded leaves the attendee missing a payment", () => {
    const refunded = [instalment(1, "2026-02", "paid")];
    const schedules = buildPurchaseSchedules(base({ invoices: refunded, charges: [paidCharge(refunded[0], 15_400)], subscriptions: [planSub(1)], attendees: [attendee(1)] }));
    expect(attention(schedules, 1)).toEqual(["missing_payment"]);
  });

  it("an event with only a Stripe product linked still expects its attendees to pay", () => {
    const schedules = buildPurchaseSchedules(base({ eventLinks: [], attendees: [attendee(2)] }));
    expect(attention(schedules, 2)).toEqual(["missing_payment"]);
  });

  it("leaves out draft and void invoices, and invoices of customers that are no member's", () => {
    const schedules = buildPurchaseSchedules(
      base({
        invoices: [instalment(1, "2026-02", "draft"), instalment(1, "2026-03", "void"), instalment(9, "2026-02", "open")],
        attendees: [attendee(1)],
      })
    );
    expect(invoiceIds(schedules)).toEqual([]);
    expect(attention(schedules, 1)).toEqual(["missing_payment"]);
  });
});

describe("overdue invoices of a linked product", () => {
  const invoices = [instalment(1, "2026-02", "paid"), instalment(1, "2026-03", "open"), instalment(1, "2026-04", "open"), instalment(1, "2026-05", "open", { dueAt: "2026-06-05T15:00:00Z" })];
  const schedules = buildPurchaseSchedules(base({ purchases: [deposit(1)], charges: [depositCharge(1), paidCharge(invoices[0])], invoices, subscriptions: [planSub(1)], attendees: [attendee(1)] }));
  const plan = of(schedules, 1).find((s) => s.purchase?.offerName === "Retreat Payment Plan") as PurchaseSchedule;

  it("are one Invoice overdue row in the event's block, with what is owed, for how long, and how Stripe collects", () => {
    const overdue = plan.rows.filter((r) => r.status === "invoice_overdue");
    expect(overdue).toHaveLength(1);
    expect(overdue[0]).toMatchObject({
      key: `${M(1)}:event:${EV1}:product:${PLAN_PRODUCT}:overdue:2026-03`,
      expectedDate: "2026-03-28",
      expectedAmountCents: 30_800,
      needsAttention: true,
      cause: "event",
    });
    expect(overdue[0].reason).toContain("2 invoices are overdue, $308.00 owed in all");
    expect(overdue[0].reason).toContain("unpaid for 92 days");
    expect(overdue[0].reason).toContain("Stripe emails these invoices and never charges a card");
    expect(overdue[0].transactions.map((t) => t.invoiceId)).toEqual(["in_1_2026-03", "in_1_2026-04"]);
  });

  it("list the invoice not yet due as open, needing no look", () => {
    expect(plan.rows.find((r) => r.transactions[0]?.invoiceId === "in_1_2026-05")).toMatchObject({ status: "open", needsAttention: false });
  });

  it("are the only thing that needs a look: the attendee paid the deposit", () => {
    expect(attention(schedules, 1)).toEqual(["invoice_overdue"]);
  });

  it("are flagged for a cancelled plan too", () => {
    const cancelled = buildPurchaseSchedules(base({ invoices: [instalment(2, "2026-03", "open")], subscriptions: [planSub(2, { status: "canceled", canceledAt: "2026-04-01T15:00:00Z" })], attendees: [attendee(2)] }));
    expect(of(cancelled, 2)[0].purchase?.status).toBe("canceled");
    expect(attention(cancelled, 2)).toEqual(["invoice_overdue"]);
  });

  it("a one-off balance invoice with no subscription gets its own block, and its overdue invoice is flagged", () => {
    const balance: ReconInvoice = { ...instalment(3, "2026-04", "open"), stripeInvoiceId: "in_balance", stripeSubscriptionId: null, stripeProductId: BALANCE_PRODUCT, amountDueCents: 61_600 };
    const result = of(buildPurchaseSchedules(base({ invoices: [balance], attendees: [attendee(3)] })), 3);
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({ label: "Spring Retreat", purchase: { offerName: "Retreat Balance", priceText: null } });
    expect(result[0].rows).toMatchObject([{ status: "invoice_overdue", expectedAmountCents: 61_600, cause: "event" }]);
    expect(result[0].rows[0].reason).toContain("$616.00 invoiced on 2026-04-01, due 2026-04-28");
  });
});

describe("a product linked to two events", () => {
  const input = (attendees: ReconAttendee[]) =>
    base({
      eventProducts: [
        { eventId: EV2, productId: PLAN_PRODUCT, name: "Retreat Payment Plan" },
        { eventId: EV1, productId: PLAN_PRODUCT, name: "Retreat Payment Plan" },
      ],
      invoices: [instalment(1, "2026-02", "paid"), instalment(1, "2026-03", "open")],
      charges: [paidCharge(instalment(1, "2026-02", "paid"))],
      subscriptions: [planSub(1)],
      attendees,
    });

  it("counts the member's invoices for the event they attend", () => {
    const schedules = of(buildPurchaseSchedules(input([attendee(1, EV2)])), 1);
    expect(schedules.map((s) => s.event?.id)).toEqual([EV2]);
    expect(invoiceIds(schedules).sort()).toEqual(["in_1_2026-02", "in_1_2026-03"]);
    // The earlier event never sees them: no "paid, not attending" there.
    expect(attention(schedules, 1)).toEqual(["invoice_overdue"]);
  });

  it("counts them for the earliest event when the member attends none of them", () => {
    const schedules = of(buildPurchaseSchedules(input([])), 1);
    expect(new Set(schedules.map((s) => s.event?.id))).toEqual(new Set([EV1]));
    expect(attention(schedules, 1).sort()).toEqual(["invoice_overdue", "unexplained_payment"]);
  });

  it("shows each invoice once, so its money counts once", () => {
    const ids = invoiceIds(buildPurchaseSchedules(input([attendee(1, EV1), attendee(1, EV2)])));
    expect(ids.filter((id) => id === "in_1_2026-03")).toHaveLength(1);
    expect(ids.filter((id) => id === "in_1_2026-02")).toHaveLength(1);
  });
});

describe("one payment reached both ways", () => {
  it("is shown only in the Kajabi purchase's block when a Kajabi plan's invoice is also for a linked product", () => {
    const sub = planSub(1, { stripeSubscriptionId: "sub_kajabi", kajabiOfferId: KAJABI_PLAN, collectionMethod: "charge_automatically", createdAt: "2026-01-05T15:00:00Z" });
    const inv = instalment(1, "2026-02", "paid", { stripeSubscriptionId: "sub_kajabi" });
    const schedules = buildPurchaseSchedules(
      base({
        purchases: [deposit(1, { offerId: KAJABI_PLAN, paymentType: "multipay", amountCents: 10_000 })],
        subscriptions: [sub],
        invoices: [inv],
        charges: [paidCharge(inv)],
        attendees: [attendee(1)],
      })
    );
    expect(invoiceIds(schedules)).toEqual([inv.stripeInvoiceId]);
    expect(of(schedules, 1).map((s) => s.purchase?.offerName)).toEqual(["Retreat Kajabi Plan"]);
  });

  it("is shown once when its charge is already claimed by a Kajabi purchase", () => {
    const inv = instalment(1, "2026-01", "paid", { stripeChargeId: "ch_dep_1", stripeSubscriptionId: null, createdAt: "2026-01-05T15:00:00Z" });
    const schedules = buildPurchaseSchedules(base({ purchases: [deposit(1)], charges: [depositCharge(1)], invoices: [inv], attendees: [attendee(1)] }));
    // The deposit charge has no invoice id in Stripe's charge row, so the Kajabi block claims it by charge id; the invoice that names the same charge is not shown again.
    expect(of(schedules, 1).flatMap((s) => s.rows.flatMap((r) => r.transactions.flatMap((t) => t.chargeIds)))).toEqual(["ch_dep_1"]);
  });
});

describe("who paid through a linked product and is not attending", () => {
  const invoices = [instalment(1, "2026-02", "paid")];
  const paid = { invoices, charges: [paidCharge(invoices[0])], subscriptions: [planSub(1)] };

  it("is an unexplained payment with no mark", () => {
    expect(attention(buildPurchaseSchedules(base(paid)), 1)).toEqual(["unexplained_payment"]);
  });

  it("is explained by a forfeited mark", () => {
    const schedules = buildPurchaseSchedules(base({ ...paid, notAttending: [{ eventId: EV1, memberId: M(1), reason: "forfeited", note: null }] }));
    expect(attention(schedules, 1)).toEqual([]);
    expect(of(schedules, 1).flatMap((s) => s.rows.map((r) => r.status))).toContain("forfeited");
  });

  it("is explained when the ticket went to a gifted attendee (the product is one ticket)", () => {
    const schedules = buildPurchaseSchedules(base({ ...paid, attendees: [attendee(2)], sponsored: [{ id: "spon_t2", covers: "event", memberId: M(2), kajabiPurchaseId: null, eventId: EV1, kind: "gifted", giverId: M(1), phrase: "Gifted" }] }));
    expect(attention(schedules, 1)).toEqual([]);
    expect(of(schedules, 1).flatMap((s) => s.rows.map((r) => r.status))).toContain("gifted");
  });
});
