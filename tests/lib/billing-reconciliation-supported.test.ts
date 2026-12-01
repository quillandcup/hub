import { describe, expect, it } from "vitest";
import { buildSchedules, type ReconInput, type ReconInvoice, type ReconSupportedWindow, type ReconSubscription, type ScheduleRow } from "@/lib/billing-reconciliation";
import { buildPurchaseSchedules, type PurchaseReconInput, type ReconKajabiPurchase, type ReconSupportedPurchase } from "@/lib/billing-purchases";
import type { ReconCharge } from "@/lib/billing-reconciliation";
import type { SupportKind } from "@/lib/supported-access";

// Supported membership periods and purchases in the billing reconciliation (docs/architecture/BILLING_RECONCILIATION.md,
// "Supported access"). Days are Eastern days; the invoices are created at 10:00 Eastern on the member's billing day (the 9th).

const MEMBER = "mbr_AAAAAAAAAAA1";
const CUSTOMER = "cus_1";
const PRODUCT = "prod_member";

const invoice = (id: string, createdAt: string, extra: Partial<ReconInvoice> = {}): ReconInvoice => ({
  stripeInvoiceId: id,
  stripeCustomerId: CUSTOMER,
  stripeSubscriptionId: "sub_1",
  stripeProductId: PRODUCT,
  status: "paid",
  amountDueCents: 4700,
  amountPaidCents: 4700,
  currency: "usd",
  createdAt,
  attemptCount: 1,
  stripeChargeId: null,
  ...extra,
});
const unpaid = (id: string, createdAt: string, status = "open") => invoice(id, createdAt, { status, amountPaidCents: 0 });
const sub = (extra: Partial<ReconSubscription> = {}): ReconSubscription => ({
  stripeSubscriptionId: "sub_1",
  stripeCustomerId: CUSTOMER,
  status: "active",
  createdAt: "2026-01-09T15:00:00Z",
  canceledAt: null,
  billingAnchor: "2026-01-09T15:00:00Z",
  paused: false,
  ...extra,
});
const period = (startDate: string, endDate: string | null, phrase = endDate ? `Comped through ${endDate}` : "Comped, open-ended", kind: SupportKind = "comped"): ReconSupportedWindow => ({ memberId: MEMBER, startDate, endDate, kind, phrase });

const paidMonth = (m: string) => invoice(`in_${m}`, `2026-${m}-09T15:00:00Z`);

const run = (over: Partial<ReconInput> = {}, status = "active") =>
  buildSchedules({
    today: "2026-05-20",
    members: [{ id: MEMBER, status, stripeCustomerIds: [CUSTOMER] }],
    membershipProductIds: new Set([PRODUCT]),
    invoices: ["01", "02", "03", "04", "05"].map(paidMonth),
    charges: [],
    subscriptions: [sub()],
    hiatuses: [],
    programWindows: [],
    ...over,
  });
const rowsOf = (over: Partial<ReconInput> = {}, status = "active"): ScheduleRow[] => run(over, status)[0]?.rows ?? [];
const byDate = (rows: ScheduleRow[], date: string) => rows.find((r) => r.expectedDate === date);
const attention = (rows: ScheduleRow[]) => rows.filter((r) => r.needsAttention).map((r) => r.status);

describe("a supported membership period", () => {
  it("turns unpaid invoices inside it into Comped, with who paid in the reason, and needs no look", () => {
    const rows = rowsOf({
      invoices: [paidMonth("01"), paidMonth("02"), unpaid("in_03", "2026-03-09T15:00:00Z"), unpaid("in_04", "2026-04-09T15:00:00Z", "uncollectible"), paidMonth("05")],
      supportedPeriods: [period("2026-03-01", "2026-04-30", "Comped through 2026-04-30, in exchange for hosting the spring retreat")],
    });
    expect(byDate(rows, "2026-03-09")).toMatchObject({ status: "comped", needsAttention: false, cause: "supported" });
    expect(byDate(rows, "2026-03-09")?.reason).toBe("$47.00 invoiced on 2026-03-09 is unpaid in Stripe, and nothing is owed: Comped through 2026-04-30, in exchange for hosting the spring retreat.");
    expect(byDate(rows, "2026-04-09")?.reason).toContain("was written off as uncollectible");
    expect(attention(rows)).toEqual([]);
  });

  it("gives each billing day the period's kind as its status: gifted, or scholarship", () => {
    const gifted = rowsOf({ invoices: ["01", "02", "05"].map(paidMonth), supportedPeriods: [period("2026-03-01", "2026-04-30", "Gifted by Bea Example through 2026-04-30", "gifted")] });
    expect(byDate(gifted, "2026-03-09")).toMatchObject({ status: "gifted", reason: "No payment, and none expected: Gifted by Bea Example through 2026-04-30.", needsAttention: false, cause: "supported" });
    const scholarship = rowsOf({ invoices: [paidMonth("01"), paidMonth("02"), unpaid("in_03", "2026-03-09T15:00:00Z"), paidMonth("05")], supportedPeriods: [period("2026-03-01", "2026-04-30", "Scholarship through 2026-04-30", "scholarship")] });
    expect(byDate(scholarship, "2026-03-09")).toMatchObject({ status: "scholarship", needsAttention: false, cause: "supported" });
  });

  it("leaves the same unpaid invoices as Unpaid without a period (the control)", () => {
    const rows = rowsOf({ invoices: [paidMonth("01"), paidMonth("02"), unpaid("in_03", "2026-03-09T15:00:00Z"), unpaid("in_04", "2026-04-09T15:00:00Z"), paidMonth("05")] });
    expect(attention(rows)).toEqual(["unpaid_earlier"]);
  });

  it("expects no payment on a billing day inside it, and does not read the months as an unrecorded gap", () => {
    const rows = rowsOf({ invoices: ["01", "02", "05"].map(paidMonth), supportedPeriods: [period("2026-03-01", "2026-04-30")] });
    expect(byDate(rows, "2026-03-09")).toMatchObject({ status: "comped", reason: "No payment, and none expected: Comped through 2026-04-30.", needsAttention: false });
    expect(byDate(rows, "2026-04-09")?.status).toBe("comped");
    expect(rows.some((r) => r.status === "unrecorded_gap" || r.status === "gap_short" || r.status === "missed")).toBe(false);
  });

  it("flags a payment strictly inside it, the way a payment inside a hiatus is flagged", () => {
    const rows = rowsOf({ supportedPeriods: [period("2026-03-01", "2026-04-30", "Gifted by Bea Example through 2026-04-30")] });
    expect(byDate(rows, "2026-03-09")).toMatchObject({ status: "charged_when_not_expected", needsAttention: true, cause: "supported" });
    expect(byDate(rows, "2026-03-09")?.reason).toBe("$47.00 was paid on 2026-03-09 while someone else paid for the membership (Gifted by Bea Example through 2026-04-30).");
  });

  describe("the boundary: covered from the first to the last day, flagged only strictly inside", () => {
    it("does not flag a payment on the first or the last day (the cycle that started it, the one that resumes billing)", () => {
      const rows = rowsOf({ supportedPeriods: [period("2026-03-09", "2026-04-09")] });
      expect(byDate(rows, "2026-03-09")?.status).toBe("paid");
      expect(byDate(rows, "2026-04-09")?.status).toBe("paid");
      expect(attention(rows)).toEqual([]);
    });

    it("covers an unpaid invoice and a missing billing day on the first and the last day", () => {
      const rows = rowsOf({ invoices: [paidMonth("01"), paidMonth("02"), unpaid("in_03", "2026-03-09T15:00:00Z"), paidMonth("05")], supportedPeriods: [period("2026-03-09", "2026-04-09")] });
      expect(byDate(rows, "2026-03-09")?.status).toBe("comped");
      expect(byDate(rows, "2026-04-09")?.status).toBe("comped");
    });

    it("does not cover the billing day the day before it starts or the day after it ends", () => {
      const rows = rowsOf({ invoices: [paidMonth("01"), paidMonth("02"), unpaid("in_03", "2026-03-09T15:00:00Z"), unpaid("in_04", "2026-04-09T15:00:00Z"), paidMonth("05")], supportedPeriods: [period("2026-03-10", "2026-04-08")] });
      expect(byDate(rows, "2026-03-09")?.status).toBe("unpaid_earlier");
      expect(rows.some((r) => r.status === "comped")).toBe(false);
    });

    // A payment that matches no billing day is placed by its own Eastern day: 23:30 the evening before is outside, 00:30 is inside.
    const unmatched = (createdAt: string, from: string, today: string) =>
      rowsOf({ today, subscriptions: [], invoices: [unpaid("in_x", createdAt)], supportedPeriods: [period(from, null)] }).map((r) => r.status);

    it("splits at midnight Eastern in the spring (EDT, the week after the clocks change)", () => {
      expect(unmatched("2026-03-10T03:30:00Z", "2026-03-10", "2026-05-20")).toEqual(["unpaid_behind"]); // 23:30 EDT on the 9th
      expect(unmatched("2026-03-10T04:30:00Z", "2026-03-10", "2026-05-20")).toEqual(["comped"]); // 00:30 EDT on the 10th
    });

    it("splits at midnight Eastern on the day the clocks fall back (EST)", () => {
      expect(unmatched("2026-11-02T04:30:00Z", "2026-11-02", "2026-11-20")).toEqual(["unpaid_behind"]); // 23:30 EST on the 1st
      expect(unmatched("2026-11-02T05:30:00Z", "2026-11-02", "2026-11-20")).toEqual(["comped"]); // 00:30 EST on the 2nd
    });

    it("covers the day the clocks spring forward (a 23-hour day)", () => {
      expect(unmatched("2026-03-08T16:00:00Z", "2026-03-08", "2026-05-20")).toEqual(["comped"]);
      expect(unmatched("2026-03-08T04:30:00Z", "2026-03-08", "2026-05-20")).toEqual(["unpaid_behind"]); // 23:30 EST on the 7th
    });
  });

  it("keeps an open-ended period going: every billing day from its start is covered", () => {
    const rows = rowsOf({ invoices: ["01", "02"].map(paidMonth), supportedPeriods: [period("2026-03-01", null)] });
    expect(["2026-03-09", "2026-04-09", "2026-05-09"].map((d) => byDate(rows, d)?.status)).toEqual(["comped", "comped", "comped"]);
    expect(byDate(rows, "2026-05-09")?.reason).toBe("No payment, and none expected: Comped, open-ended.");
  });

  it("flags a payment that matches no billing day strictly inside it", () => {
    const rows = rowsOf({ invoices: [...["01", "02", "03", "04", "05"].map(paidMonth), invoice("in_extra", "2026-03-25T15:00:00Z")], supportedPeriods: [period("2026-03-01", "2026-04-30")] });
    const extra = rows.find((r) => r.transactions[0]?.invoiceId === "in_extra");
    expect(extra).toMatchObject({ status: "charged_when_not_expected", cause: "supported", needsAttention: true });
  });

  it("lets a hiatus strictly over the day win, and covers the hiatus's edge day itself", () => {
    const rows = rowsOf({
      invoices: ["01", "02", "05"].map(paidMonth),
      hiatuses: [{ memberId: MEMBER, startDate: "2026-02-20", endDate: "2026-04-09" }],
      supportedPeriods: [period("2026-03-01", "2026-04-30")],
    });
    expect(byDate(rows, "2026-03-09")).toMatchObject({ status: "not_expected", cause: "hiatus" });
    expect(byDate(rows, "2026-04-09")).toMatchObject({ status: "comped", cause: "supported" });
  });

  describe("a paused or cancelled subscription is how someone else pays", () => {
    const paused = sub({ paused: true, pauseBehavior: "void", pauseResumesAt: null });

    it("is not 'Hub and Stripe disagree' when a period covers today (no hiatus on record)", () => {
      const rows = rowsOf({ invoices: ["01", "02"].map(paidMonth), subscriptions: [paused], supportedPeriods: [period("2026-03-01", null)] });
      expect(rows.some((r) => r.status === "hub_stripe_disagree")).toBe(false);
      expect(attention(rows)).toEqual([]);
    });

    it("still disagrees when the period ended before today (the control)", () => {
      const rows = rowsOf({ invoices: ["01", "02"].map(paidMonth), subscriptions: [paused], supportedPeriods: [period("2026-03-01", "2026-04-30")] });
      expect(rows.some((r) => r.status === "hub_stripe_disagree")).toBe(true);
    });

    it("is not 'active, but every subscription is cancelled' while a period covers today", () => {
      const cancelled = sub({ status: "canceled", canceledAt: "2026-02-20T15:00:00Z" });
      expect(rowsOf({ invoices: ["01", "02"].map(paidMonth), subscriptions: [cancelled], supportedPeriods: [period("2026-02-20", null)] }).some((r) => r.status === "hub_stripe_disagree")).toBe(false);
      expect(rowsOf({ invoices: ["01", "02"].map(paidMonth), subscriptions: [cancelled] }).some((r) => r.status === "hub_stripe_disagree")).toBe(true);
    });
  });

  it("is only the member's own: another member's period changes nothing", () => {
    const rows = rowsOf({ invoices: ["01", "02", "05"].map(paidMonth), supportedPeriods: [{ ...period("2026-03-01", "2026-04-30"), memberId: "mbr_AAAAAAAAAAA2" }] });
    expect(byDate(rows, "2026-03-09")?.status).toBe("missed");
  });

  it("does not report a program's end with no billing since while a period covers today", () => {
    const programs = [{ memberId: MEMBER, startDate: "2026-01-01", endDate: "2026-03-31" }];
    const cancelled = sub({ status: "canceled", canceledAt: "2026-01-20T15:00:00Z" });
    const base = { invoices: [paidMonth("01")], subscriptions: [cancelled], programWindows: programs };
    expect(rowsOf(base).some((r) => r.status === "missed" && r.cause === "program")).toBe(true);
    expect(rowsOf({ ...base, supportedPeriods: [period("2026-04-01", null)] }).some((r) => r.status === "missed" && r.cause === "program")).toBe(false);
  });
});

// ---------------------------------------------------------------- purchases

const M = (n: number) => `mbr_AAAAAAAAAAA${n}`;
const EV1 = "evt_AAAAAAAAAAA1";
const TICKET = "offer_ticket";
const COURSE = "offer_course";

const purchase = (id: string, member: number, offerId: string, extra: Partial<ReconKajabiPurchase> = {}): ReconKajabiPurchase => ({
  purchaseId: id,
  memberId: M(member),
  offerId,
  createdAt: "2026-02-01T15:00:00Z",
  deactivatedAt: null,
  amountCents: 9900,
  paymentType: "single",
  quantity: 1,
  ...extra,
});
const courseCharge = (id: string, member: number, extra: Partial<ReconCharge> = {}): ReconCharge => ({
  stripeChargeId: id,
  stripeCustomerId: `cus_${member}`,
  stripeInvoiceId: null,
  status: "succeeded",
  amountCents: 9900,
  amountRefundedCents: 0,
  failureCode: null,
  createdAt: "2026-02-01T15:00:05Z",
  kajabiOfferId: COURSE,
  description: "Craft Course",
  ...extra,
});
const supportedPurchase = (member: number, extra: Partial<ReconSupportedPurchase> = {}): ReconSupportedPurchase => ({ memberId: M(member), kajabiPurchaseId: null, eventId: null, kind: "comped", phrase: "Comped", ...extra });

const purchases = (over: Partial<PurchaseReconInput> = {}) =>
  buildPurchaseSchedules({
    today: "2026-06-01",
    members: [1, 2].map((n) => ({ id: M(n), status: "active", stripeCustomerIds: [`cus_${n}`] })),
    purchases: [],
    offers: [
      { offerId: TICKET, name: "Spring Retreat", priceText: "$500.00 one time", kind: "event" },
      { offerId: COURSE, name: "Craft Course", priceText: "$99.00 one time", kind: "course" },
    ],
    events: [{ id: EV1, slug: "spring-retreat", title: "Spring Retreat" }],
    eventLinks: [{ eventId: EV1, offerId: TICKET, purchasedFrom: null, purchasedUntil: null }],
    attendees: [],
    notAttending: [],
    overrides: [],
    invoices: [],
    charges: [],
    subscriptions: [],
    ...over,
  });
const rowsFor = (schedules: ReturnType<typeof purchases>, member: number) => schedules.filter((s) => s.memberId === M(member)).flatMap((s) => s.rows);

describe("a supported purchase", () => {
  it("turns a course bought with no Stripe payment from Missing payment into Comped, with no look needed", () => {
    const input = { purchases: [purchase("kp_1", 1, COURSE)] };
    expect(rowsFor(purchases(input), 1).map((r) => [r.status, r.needsAttention])).toEqual([["missing_payment", true]]);
    const rows = rowsFor(purchases({ ...input, supported: [supportedPurchase(1, { kajabiPurchaseId: "kp_1", phrase: "Comped, in exchange for editing a member's book" })] }), 1);
    expect(rows).toEqual([expect.objectContaining({ status: "comped", needsAttention: false, cause: "supported", reason: "No payment is expected: Comped, in exchange for editing a member's book." })]);
  });

  it("covers a course granted free in Kajabi (a VIP grant in exchange for course feedback) instead of asking for an override", () => {
    const vip = { purchases: [purchase("kp_vip", 1, COURSE, { amountCents: 0 })], offers: [{ offerId: COURSE, name: "Seed Launch VIP", priceText: null, kind: "course" as const }] };
    expect(rowsFor(purchases(vip), 1).map((r) => r.status)).toEqual(["granted_no_override"]);
    const rows = rowsFor(purchases({ ...vip, supported: [supportedPurchase(1, { kajabiPurchaseId: "kp_vip", phrase: "Comped, in exchange for significant course feedback" })] }), 1);
    expect(rows).toEqual([expect.objectContaining({ status: "comped", needsAttention: false, reason: "No payment is expected: Comped, in exchange for significant course feedback." })]);
  });

  it("matches by the Kajabi purchase and the member, never another member's or another purchase's row", () => {
    const rows = rowsFor(purchases({ purchases: [purchase("kp_1", 1, COURSE)], supported: [supportedPurchase(2, { kajabiPurchaseId: "kp_1" }), supportedPurchase(1, { kajabiPurchaseId: "kp_9" })] }), 1);
    expect(rows.map((r) => r.status)).toEqual(["missing_payment"]);
  });

  it("flags a payment kept on a supported purchase as unexplained", () => {
    const rows = rowsFor(purchases({ purchases: [purchase("kp_1", 1, COURSE)], charges: [courseCharge("ch_1", 1)], supported: [supportedPurchase(1, { kajabiPurchaseId: "kp_1" })] }), 1);
    expect(rows).toEqual([expect.objectContaining({ status: "unexplained_payment", needsAttention: true, cause: "supported" })]);
    expect(rows[0].reason).toContain("Recorded as supported access (Comped)");
  });

  it("lists a refunded payment on a supported purchase as it is, with no look needed", () => {
    const rows = rowsFor(purchases({ purchases: [purchase("kp_1", 1, COURSE)], charges: [courseCharge("ch_1", 1, { amountRefundedCents: 9900 })], supported: [supportedPurchase(1, { kajabiPurchaseId: "kp_1" })] }), 1);
    expect(rows.map((r) => [r.status, r.needsAttention])).toEqual([["refunded", false]]);
  });

  it("covers an event ticket bought in Kajabi by its event", () => {
    const rows = rowsFor(purchases({ purchases: [purchase("kp_t", 1, TICKET, { amountCents: 50_000 })], attendees: [{ eventId: EV1, memberId: M(1), source: null, giverId: null, fromEventId: null }], supported: [supportedPurchase(1, { eventId: EV1 })] }), 1);
    expect(rows.map((r) => [r.status, r.needsAttention])).toEqual([["comped", false]]);
  });

  it("covers an attendee with no purchase at all by the event, instead of Missing payment", () => {
    const attendees = [{ eventId: EV1, memberId: M(1), source: null, giverId: null, fromEventId: null }];
    expect(rowsFor(purchases({ attendees }), 1).map((r) => r.status)).toEqual(["missing_payment"]);
    const rows = rowsFor(purchases({ attendees, supported: [supportedPurchase(1, { eventId: EV1, kind: "gifted", phrase: "Gifted by Bea Example" })] }), 1);
    expect(rows).toEqual([expect.objectContaining({ status: "gifted", needsAttention: false, reason: "On the attendee list with no payment, and none is expected: Gifted by Bea Example." })]);
  });
});
