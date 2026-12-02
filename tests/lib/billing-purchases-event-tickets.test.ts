import { describe, expect, it } from "vitest";
import { buildPurchaseSchedules, type PurchaseReconInput, type ReconAttendee, type ReconKajabiPurchase, type ReconSponsoredPurchase } from "@/lib/billing-purchases";
import type { PurchaseSchedule, ReconCharge, ReconInvoice, ReconSubscription } from "@/lib/billing-reconciliation";

/**
 * Comped and gifted event tickets are sponsored access rows for the event (`covers = 'event'`): a whole ticket nobody paid for,
 * or a partial comp where a deposit was paid and the rest is not owed. Docs: docs/architecture/BILLING_RECONCILIATION.md,
 * "Sponsored access", "Event tickets".
 */

const M = (n: number) => `mbr_AAAAAAAAAAA${n}`;
const CUS = (n: number) => `cus_${n}`;
const EV1 = "evt_AAAAAAAAAAA1";
const DEPOSIT = "offer_deposit";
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
const depositCharge = (member: number, extra: Partial<ReconCharge> = {}): ReconCharge => ({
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
  ...extra,
});
const balanceInvoice = (member: number, status: string, extra: Partial<ReconInvoice> = {}): ReconInvoice => ({
  stripeInvoiceId: `in_bal_${member}`,
  stripeCustomerId: CUS(member),
  stripeSubscriptionId: null,
  stripeProductId: BALANCE_PRODUCT,
  status,
  amountDueCents: 90_000,
  amountPaidCents: status === "paid" ? 90_000 : 0,
  currency: "usd",
  createdAt: "2026-02-01T15:00:00Z",
  attemptCount: 0,
  stripeChargeId: status === "paid" ? `ch_bal_${member}` : null,
  dueAt: "2026-03-01T15:00:00Z",
  collectionMethod: "send_invoice",
  ...extra,
});
const attendee = (member: number, source: ReconAttendee["source"] = null, extra: Partial<ReconAttendee> = {}): ReconAttendee => ({ eventId: EV1, memberId: M(member), source, giverId: null, fromEventId: null, ...extra });
const ticket = (member: number, extra: Partial<ReconSponsoredPurchase> = {}): ReconSponsoredPurchase => ({
  id: `spon_t${member}`,
  covers: "event",
  giverId: null,
  memberId: M(member),
  kajabiPurchaseId: null,
  eventId: EV1,
  kind: "comped",
  phrase: "Comped",
  ...extra,
});

const base = (over: Partial<PurchaseReconInput> = {}): PurchaseReconInput => ({
  today: "2026-06-01",
  members: [1, 2, 3, 4].map((n) => ({ id: M(n), status: "active", stripeCustomerIds: [CUS(n)] })),
  purchases: [],
  offers: [{ offerId: DEPOSIT, name: "Retreat Deposit", priceText: "$250.00 one time", kind: "event" }],
  events: [{ id: EV1, slug: "spring-retreat", title: "Spring Retreat", startsAt: "2026-04-10" }],
  eventLinks: [{ eventId: EV1, offerId: DEPOSIT, purchasedFrom: null, purchasedUntil: null }],
  eventProducts: [{ eventId: EV1, productId: BALANCE_PRODUCT, name: "Retreat Balance" }],
  attendees: [],
  notAttending: [],
  invoices: [],
  charges: [],
  subscriptions: [] as ReconSubscription[],
  ...over,
});

const of = (schedules: PurchaseSchedule[], member: number) => schedules.filter((s) => s.memberId === M(member));
const rows = (schedules: PurchaseSchedule[], member: number) => of(schedules, member).flatMap((s) => s.rows);
const statuses = (schedules: PurchaseSchedule[], member: number) => rows(schedules, member).map((r) => r.status).sort();
const attention = (schedules: PurchaseSchedule[], member: number) => rows(schedules, member).filter((r) => r.needsAttention).map((r) => r.status);

describe("a comped or gifted ticket recorded as sponsored access for the event", () => {
  it("expects no payment from an attendee with no purchase: comped, not missing a payment", () => {
    const schedules = buildPurchaseSchedules(base({ attendees: [attendee(1)], sponsored: [ticket(1)] }));
    expect(statuses(schedules, 1)).toEqual(["comped"]);
    expect(rows(schedules, 1)[0].reason).toContain("none is expected: Comped");
    expect(attention(schedules, 1)).toEqual([]);
  });

  it("says gifted for a gift, and the attendee row's own comped source still works when no row exists", () => {
    expect(statuses(buildPurchaseSchedules(base({ attendees: [attendee(1)], sponsored: [ticket(1, { kind: "gifted", giverId: M(2), phrase: "Gifted by Bea E." })] })), 1)).toEqual(["gifted"]);
    const legacy = buildPurchaseSchedules(base({ attendees: [attendee(1, "comped")] }));
    expect(statuses(legacy, 1)).toEqual(["comped"]);
    expect(rows(legacy, 1)[0].reason).toBe("A comped ticket: no payment is expected.");
  });

  it("is the same whether the row or the old attendee source says it, and the row wins over a different old source", () => {
    const both = buildPurchaseSchedules(base({ attendees: [attendee(1, "gifted", { giverId: M(2) })], sponsored: [ticket(1)] }));
    expect(statuses(both, 1)).toEqual(["comped"]);
  });

  it("counts a gifted row's giver as having passed the ticket on: a giver who paid and is not attending is gifted, not unexplained", () => {
    const paid = [depositCharge(2)];
    const input = base({
      purchases: [deposit(2)],
      charges: paid,
      attendees: [attendee(1)],
      sponsored: [ticket(1, { kind: "gifted", giverId: M(2), phrase: "Gifted by Bea E." })],
    });
    const schedules = buildPurchaseSchedules(input);
    expect(statuses(schedules, 2)).toContain("gifted");
    expect(attention(schedules, 2)).toEqual([]);
  });

  it("falls back to the old gifted attendee for a giver's receivers only when no event row exists for that attendee", () => {
    const input = base({ purchases: [deposit(2)], charges: [depositCharge(2)], attendees: [attendee(1, "gifted", { giverId: M(2) })] });
    expect(attention(buildPurchaseSchedules(input), 2)).toEqual([]);
    // With the row recorded as comped (no giver), the old giver link no longer counts.
    const rowWins = buildPurchaseSchedules({ ...input, sponsored: [ticket(1)] });
    expect(attention(rowWins, 2)).toEqual(["unexplained_payment"]);
  });

  it("reads the same row once when it arrives twice (a member's own rows and the event rows)", () => {
    const schedules = buildPurchaseSchedules(base({ attendees: [attendee(1)], sponsored: [ticket(1), ticket(1)] }));
    expect(statuses(schedules, 1)).toEqual(["comped"]);
  });

  it("comps the purchase of an attendee who bought a ticket and paid nothing", () => {
    const schedules = buildPurchaseSchedules(base({ purchases: [deposit(1)], attendees: [attendee(1)], sponsored: [ticket(1)] }));
    expect(statuses(schedules, 1)).toEqual(["comped"]);
    expect(attention(schedules, 1)).toEqual([]);
  });
});

describe("a partial comp: the deposit was paid and the rest is not owed", () => {
  const input = base({ purchases: [deposit(1)], charges: [depositCharge(1)], attendees: [attendee(1)], sponsored: [ticket(1)] });

  it("shows the deposit as paid and the remainder as comped, and nothing needs a look", () => {
    const schedules = buildPurchaseSchedules(input);
    expect(statuses(schedules, 1)).toEqual(["comped", "paid"]);
    expect(attention(schedules, 1)).toEqual([]);
    const comped = rows(schedules, 1).find((r) => r.status === "comped");
    expect(comped?.reason).toBe("Paid so far, and nothing more is owed: Comped.");
    expect(rows(schedules, 1).find((r) => r.status === "paid")?.transactions[0]).toMatchObject({ invoiceId: "ch_dep_1", keptCents: 25_000 });
  });

  it("without the row, the same deposit leaves nothing comped (the attendee paid, so nothing is flagged either)", () => {
    const schedules = buildPurchaseSchedules({ ...input, sponsored: [] });
    expect(statuses(schedules, 1)).toEqual(["paid"]);
  });

  it("excuses an open invoice for the balance, and a failed one, but never one that was paid", () => {
    const open = balanceInvoice(1, "open", { dueAt: "2026-03-01T15:00:00Z" });
    const schedules = buildPurchaseSchedules({ ...input, invoices: [open] });
    expect(statuses(schedules, 1).filter((s) => s === "invoice_overdue" || s === "open")).toEqual([]);
    expect(attention(schedules, 1)).toEqual([]);
    const excused = rows(schedules, 1).find((r) => r.transactions.some((t) => t.invoiceId === "in_bal_1"));
    expect(excused).toMatchObject({ status: "comped", cause: "sponsored", needsAttention: false });
    expect(excused?.reason).toContain("Nothing more is owed on it: Comped");

    const paidBalance = balanceInvoice(1, "paid");
    const paid = buildPurchaseSchedules({ ...input, invoices: [paidBalance], charges: [depositCharge(1), { ...depositCharge(1), stripeChargeId: "ch_bal_1", stripeInvoiceId: "in_bal_1", amountCents: 90_000, kajabiOfferId: undefined }] });
    expect(statuses(paid, 1).filter((s) => s === "paid")).toHaveLength(2);
  });

  it("leaves an overdue balance flagged when the row is not there", () => {
    const schedules = buildPurchaseSchedules({ ...input, sponsored: [], invoices: [balanceInvoice(1, "open")] });
    expect(attention(schedules, 1)).toEqual(["invoice_overdue"]);
  });

  it("treats a payment on a whole-purchase row (a course) as before: unexplained", () => {
    const course = { offerId: "offer_course", name: "Craft Course", priceText: null, kind: "course" as const };
    const schedules = buildPurchaseSchedules(
      base({
        offers: [course],
        eventLinks: [],
        eventProducts: [],
        purchases: [deposit(1, { offerId: "offer_course" })],
        charges: [depositCharge(1, { kajabiOfferId: "offer_course" })],
        sponsored: [{ id: "spon_c1", covers: "course", memberId: M(1), kajabiPurchaseId: "p_1", eventId: null, kind: "comped", phrase: "Comped" }],
      })
    );
    expect(attention(schedules, 1)).toEqual(["unexplained_payment"]);
  });

  it("still flags a member who paid, is not attending and has no row", () => {
    const schedules = buildPurchaseSchedules(base({ purchases: [deposit(1)], charges: [depositCharge(1)] }));
    expect(attention(schedules, 1)).toEqual(["unexplained_payment"]);
  });

  it("a transferred ticket is not sponsored access: it stays transferred", () => {
    const schedules = buildPurchaseSchedules(base({ attendees: [attendee(1, "transferred", { fromEventId: "evt_AAAAAAAAAAA2" })] }));
    expect(statuses(schedules, 1)).toEqual(["transferred"]);
  });
});
