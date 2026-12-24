import { ORG_TIMEZONE } from "@/lib/config";
import { checkPauseAgainstProgram, type PauseProgramOutcome, type PauseProgramTolerance } from "@/lib/billing-pause-vs-program";
import type { SponsorKind } from "@/lib/sponsored-access";

/**
 * Billing reconciliation: for each thing a member pays for (a purchase), the dates the Hub expects a
 * payment on, lined up against what Stripe actually did, with a status per date. Pure: plain inputs in,
 * schedules out, no database. The loader (`src/lib/billing-reconciliation-loader.ts`) reads the inputs,
 * the page shows the schedules. Docs: docs/architecture/BILLING_RECONCILIATION.md.
 *
 * Today only the membership purchase has a schedule. To add a purchase type (events, programs, courses):
 * add its builder next to `buildMembershipSchedule`, return `PurchaseSchedule`s of its own `purchaseType`,
 * and call it in `buildSchedules`. The statuses and the page need no change.
 *
 * All days are Eastern days (`ORG_TIMEZONE`), never the server's. A "month" is the Eastern calendar month
 * of the billing day (Stripe creates a subscription's invoice on the billing day).
 *
 * Boundary rule for hiatuses and programs that include membership: a billing day strictly inside the
 * window is not expected (a payment there is flagged); the window's first and last day are neither
 * expected nor flagged (the first is the cycle that started it, the last the one that resumes billing),
 * so neither edge is ever reported. An unpaid invoice (open or uncollectible) strictly inside is not owed:
 * it is `not_expected`, never part of an unpaid run; on an edge day it is owed unless a sponsored period covers it.
 *
 * Sponsored membership periods (`sponsored_access`, someone else paid: Quill & Cup or another member) reuse that rule for
 * payments, and cover every day of the period for what is owed: a billing day on any day from the first to the last
 * (inclusive) is not expected, and an unpaid invoice there is `comped` or `gifted` (nothing is owed), while a payment is flagged
 * only strictly inside, so the cycle that started the period and the one that resumes billing are never reported. A
 * hiatus or a program strictly over the day wins; a sponsored period wins over a hiatus's or program's edge day.
 */

/** `other`: a Stripe product that is not the membership and no Kajabi purchase claims (a payment plan made by hand in Stripe, a one-off invoice). */
const PURCHASE_TYPES = ["membership", "program", "course", "event", "other"] as const;
export type PurchaseType = (typeof PURCHASE_TYPES)[number];

export const ROW_STATUSES = ["paid", "refunded", "missed", "failed", "open", "unpaid_behind", "unpaid_earlier", "charged_when_not_expected", "unexpected", "not_expected", "hub_stripe_disagree", "paused_short", "pause_resumes_early", "pause_resumes_late", "pause_no_resume", "pause_program_ended", "hiatus_confirmed", "hiatus_mismatch", "unrecorded_gap", "gap_short", "missing_payment", "unexplained_payment", "forfeited", "marked_not_attending", "gifted", "comped", "transferred", "granted_paid_stripe", "granted_not_recorded", "invoice_overdue", "scholarship"] as const;
export type RowStatus = (typeof ROW_STATUSES)[number];

export const ROW_STATUS_LABELS: Record<RowStatus, string> = {
  paid: "Paid",
  refunded: "Refunded",
  missed: "Missed",
  failed: "Failed",
  open: "Open",
  unpaid_behind: "Unpaid, behind",
  unpaid_earlier: "Unpaid earlier, paying again",
  charged_when_not_expected: "Charged when it should not be",
  unexpected: "Unexpected payment",
  not_expected: "Not expected",
  hub_stripe_disagree: "Hub and Stripe disagree",
  paused_short: "Paused, short",
  pause_resumes_early: "Resumes before the program ends",
  pause_resumes_late: "Resumes after the program ends",
  pause_no_resume: "Paused, no resume date",
  pause_program_ended: "Program ended, still paused",
  hiatus_confirmed: "Hiatus confirmed by billing",
  hiatus_mismatch: "Hiatus and billing gap differ",
  unrecorded_gap: "Unrecorded gap",
  gap_short: "Short gap (possible gift)",
  missing_payment: "Missing payment",
  unexplained_payment: "Unexplained payment",
  forfeited: "Forfeited",
  marked_not_attending: "Not attending (marked)",
  gifted: "Gifted",
  comped: "Comped",
  transferred: "Transferred",
  granted_paid_stripe: "Granted, paid in Stripe",
  granted_not_recorded: "Granted, nobody recorded as paying",
  invoice_overdue: "Invoice overdue",
  scholarship: "Scholarship",
};

/** Why a row is what it is, for filtering: a hiatus or a program that includes membership, or a billing day soon after a hiatus ended. */
export type RowCause = "hiatus" | "program" | "pause" | "after_hiatus" | "gap" | "hiatus_billing_day" | "event" | "granted" | "sponsored" | null;

export interface ScheduleTransaction {
  /** The Stripe invoice id; for a one-off payment with no invoice (`kind: "charge"`) the charge id. */
  invoiceId: string;
  kind?: "invoice" | "charge";
  chargeIds: string[];
  /** The Eastern day the invoice was created. */
  day: string;
  /** What was billed, in cents. */
  billedCents: number;
  /** What was kept after refunds, in cents (0 unless the invoice is paid). */
  keptCents: number;
  refundedCents: number;
  invoiceStatus: string;
  failureCodes: string[];
  attempts: number;
  /** The Stripe subscription that issued the invoice, or null. */
  subscriptionId?: string | null;
  /** The subscription's `collection_method` (`charge_automatically` or `send_invoice`), or null when unknown. */
  collectionMethod?: string | null;
}

export interface ScheduleRow {
  /** Stable: member + purchase type + month (+ a counter when a month has several rows). A later acknowledgement can be keyed by it. */
  key: string;
  /** The billing day the Hub expected a payment on, or null for a payment with no expected day. */
  expectedDate: string | null;
  /** What was expected in cents (the last known price), or null when none is known. */
  expectedAmountCents: number | null;
  /** Eastern billing month, YYYY-MM. */
  month: string;
  status: RowStatus;
  /** A short sentence for staff. */
  reason: string;
  /** Staff should look at this row. */
  needsAttention: boolean;
  cause: RowCause;
  transactions: ScheduleTransaction[];
  currency: string;
  /**
   * For a short Stripe pause (possibly a gifted month): the first skipped billing day and the day before the next billing day
   * after the last skipped one (a skipped charge covers its whole month). They start the "Cover with sponsored access" form, since the row has no expected day or payment to start from.
   * A pause-and-program row (late, no resume date, program ended) carries the unbilled stretch the same way: `coverFrom` is the
   * day the program ended and `coverTo` the day before billing resumes, absent when nothing resumes it.
   */
  coverFrom?: string;
  coverTo?: string;
  /** On the unexpected payment of a possible catch-up invoice: what it may collect. Only a suggestion for staff to confirm or dismiss; nothing in the schedule changes until they do. */
  catchUpSuggestion?: CatchUpSuggestion;
  /** On the paid row of a catch-up invoice staff confirmed: the invoices it collects, so the link can be shown and removed. */
  catchUpLink?: CatchUpLinkInfo;
}

/** One invoice a catch-up invoice may collect, or collects. */
export interface CatchUpInvoiceRef {
  invoiceId: string;
  /** The Eastern day the invoice was created. */
  day: string;
  billedCents: number;
  status: string;
}

/** A paid invoice made by hand whose amount is exactly the total of earlier unpaid subscription invoices (`suggestCatchUps`). */
export interface CatchUpSuggestion {
  /** The catch-up invoice. */
  settlingInvoiceId: string;
  settlingDay: string;
  settlingCents: number;
  /** The unpaid invoices it may collect, oldest first; they add up to `settlingCents`. */
  invoices: CatchUpInvoiceRef[];
}

/** A confirmed link as the schedule shows it. */
export interface CatchUpLinkInfo {
  settlingInvoiceId: string;
  invoices: CatchUpInvoiceRef[];
}

/** What the purchase is, as Kajabi's Purchases tab shows it. */
export interface PurchaseInfo {
  /** The Kajabi purchase id; null for the membership, which is a Stripe subscription. */
  purchaseId: string | null;
  offerName: string;
  /** Kajabi's price description, or what the last payment says ("$47.00 every month"). */
  priceText: string | null;
  /** The day it was bought (or the subscription started). */
  day: string | null;
  amountCents: number | null;
  quantity: number | null;
  /** Kajabi lists it with no price. */
  granted: boolean;
  /** "active", "paused" or "canceled". */
  status: string;
}

export interface PurchaseSchedule {
  purchaseType: PurchaseType;
  label: string;
  /** Unique among a member's schedules (member + type + purchase); when absent, the member + type. */
  key?: string;
  /** The event a purchase is for. */
  event?: { id: string; slug: string; title: string };
  purchase?: PurchaseInfo;
  memberId: string;
  /** First and last day the purchase runs (the subscription), or null. */
  start: string | null;
  end: string | null;
  /** Oldest first. */
  rows: ScheduleRow[];
  /**
   * What the schedule leaves out and why (invoices before the range it covers, draft or void ones that billed
   * nothing, invoices of other products), so it never shows fewer transactions than the flat list without saying so.
   */
  notes: string[];
}

export interface ReconMember {
  id: string;
  /** The Hub's status: "active", "on_hiatus", "cancelled", ... */
  status: string;
  /** Every Stripe customer that is this member (the linked one, plus any found under their other emails). */
  stripeCustomerIds: string[];
}

export interface ReconInvoice {
  stripeInvoiceId: string;
  stripeCustomerId: string;
  stripeSubscriptionId: string | null;
  stripeProductId: string | null;
  status: string;
  amountDueCents: number;
  amountPaidCents: number;
  currency: string | null;
  /** ISO instant. */
  createdAt: string;
  attemptCount: number;
  stripeChargeId: string | null;
  /** ISO instant the invoice is due (`send_invoice` invoices), or null/absent when Stripe set none. */
  dueAt?: string | null;
  /** The invoice's own `collection_method`, or null/absent when unknown (a one-off invoice has no subscription to read it from). */
  collectionMethod?: string | null;
}

export interface ReconCharge {
  stripeChargeId: string;
  stripeCustomerId: string | null;
  stripeInvoiceId: string | null;
  status: string;
  amountCents: number;
  amountRefundedCents: number;
  failureCode: string | null;
  /** ISO instant; needed to match a one-off payment to a purchase. */
  createdAt?: string | null;
  /** The Kajabi offer id Kajabi wrote into the charge's metadata (`kjb_offer_id`). */
  kajabiOfferId?: string | null;
  description?: string | null;
}

export interface ReconSubscription {
  stripeSubscriptionId: string;
  stripeCustomerId: string;
  status: string;
  /** ISO instants. */
  createdAt: string;
  canceledAt: string | null;
  /** The instant the billing day is counted from (Stripe's `billing_cycle_anchor`), or null when unknown. */
  billingAnchor: string | null;
  /** The subscription's collection is paused in Stripe (a draft invoice instead of a charge is expected). */
  paused: boolean;
  /** `pause_collection.behavior` and `.resumes_at` (an ISO instant): when set, billing resumes on that day; when not, the pause is indefinite. */
  pauseBehavior?: string | null;
  pauseResumesAt?: string | null;
  /** The Stripe product id of each item: tells the membership from a payment plan. Absent when unknown (read as the membership). */
  productIds?: string[];
  /** The Kajabi offer id in the subscription's metadata (`kjb_offer_id`) when Kajabi created it. */
  kajabiOfferId?: string | null;
  /**
   * Stripe's `collection_method`: `charge_automatically` charges the card on file and retries; `send_invoice` only
   * emails an invoice and never charges, so an unpaid one has had no tries. Null or absent when unknown.
   */
  collectionMethod?: string | null;
}

/** A hiatus or a program cohort: dates as YYYY-MM-DD; a null end means it has not ended. */
export interface ReconWindow {
  memberId: string;
  startDate: string;
  endDate: string | null;
}

/** A sponsored membership period (`sponsored_access`): its dates as a window, who paid (the row status it gives), and who paid in a few words for the reason ("Comped through 2027-05-31"). */
export interface ReconSponsoredWindow extends ReconWindow {
  kind: SponsorKind;
  phrase: string;
}

/** Staff confirmed that the paid invoice made by hand `settlingInvoiceId` collected the unpaid invoice `settledInvoiceId`. One entry per settled invoice. */
export interface ReconSettlement {
  settlingInvoiceId: string;
  settledInvoiceId: string;
}

export interface ReconInput {
  /** Today as an Eastern day (YYYY-MM-DD). */
  today: string;
  members: ReconMember[];
  /** Stripe product ids that are the membership. Invoices for anything else are not looked at here. */
  membershipProductIds: ReadonlySet<string>;
  invoices: ReconInvoice[];
  charges: ReconCharge[];
  subscriptions: ReconSubscription[];
  hiatuses: ReconWindow[];
  /** Cohorts of programs that include membership. */
  programWindows: ReconWindow[];
  /** Membership periods someone else paid for. */
  sponsoredPeriods?: ReconSponsoredWindow[];
  /** Links staff confirmed between a catch-up invoice and the invoices it collected (`billing_settlements`); a link that no longer holds is ignored (`confirmedCatchUps`). */
  settlements?: ReconSettlement[];
  /** The membership offer's name for the purchase block (default "Membership"). */
  membershipName?: string;
  /** How many months back the schedule goes: default 12, `null` for the member's whole billing history. */
  lookbackMonths?: number | null;
  /** How far a paused membership's resume date may sit from the end of the member's program and still line up (default: config/app.ts `pauseVsProgram`). */
  pauseTolerance?: PauseProgramTolerance;
}

/** The row statuses of a paused membership resuming at the wrong time for the member's program, and the check's outcome each one reports. */
export const PAUSE_PROGRAM_STATUSES = {
  pause_resumes_early: "early",
  pause_resumes_late: "late",
  pause_no_resume: "no_resume",
  pause_program_ended: "ended_paused",
} as const satisfies Partial<Record<RowStatus, PauseProgramOutcome>>;
export const isPauseProgramStatus = (status: string): status is keyof typeof PAUSE_PROGRAM_STATUSES => status in PAUSE_PROGRAM_STATUSES;

const DEFAULT_LOOKBACK_MONTHS = 12;
/** A transaction matches an expected day at most this many days away. */
const MATCH_TOLERANCE_DAYS = 5;
/** Days after a program ends before "membership billing never started" is reported. */
const PROGRAM_END_GRACE_DAYS = 7;

/**
 * A pause this long or shorter, counted in billing periods (billing days it covers), is read as "possibly a
 * gift" (a month given to a member), not as a hiatus; a longer one, or one with no resume date, is a hiatus.
 * Stripe stores no pause start, so the pause is counted from the first billing day after the member's last
 * payment up to the resume day. A heuristic, not a fact: the page and docs say so.
 */
export const SHORT_PAUSE_MAX_BILLING_PERIODS = 1;

/** A billing day this soon after a hiatus ended is "after a hiatus". */
const AFTER_HIATUS_DAYS = 45;

/** A payment with a draft or void invoice (what a pause leaves) within this many days on both sides is read as taken during the pause: about one billing period. */
const PAUSE_ARTIFACT_WINDOW_DAYS = 35;

const LIVE_SUBSCRIPTION = new Set(["active", "past_due", "trialing"]);

// ---------------------------------------------------------------- dates

const dayFormat = new Intl.DateTimeFormat("en-CA", { timeZone: ORG_TIMEZONE, year: "numeric", month: "2-digit", day: "2-digit" });

/** The Eastern day (YYYY-MM-DD) of an instant. */
export function easternDay(iso: string): string {
  const parts = dayFormat.formatToParts(new Date(iso));
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

const monthOf = (day: string) => day.slice(0, 7);
const daysInMonth = (month: string) => {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
};
const addMonths = (month: string, delta: number) => {
  const [y, m] = month.split("-").map(Number);
  const index = y * 12 + (m - 1) + delta;
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, "0")}`;
};
const addDays = (day: string, delta: number) => {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + delta);
  return d.toISOString().slice(0, 10);
};
const dayDiff = (a: string, b: string) => Math.round((Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86_400_000);
/** The billing day of a month for a day-of-month, clamped to the month's length (the 31st bills on the 28th in February). */
const billingDate = (month: string, dayOfMonth: number) => `${month}-${String(Math.min(dayOfMonth, daysInMonth(month))).padStart(2, "0")}`;

const strictlyInside = (day: string, w: ReconWindow) => day > w.startDate && (w.endDate === null || day < w.endDate);
const touches = (day: string, w: ReconWindow) => day >= w.startDate && (w.endDate === null || day <= w.endDate);

const money = (cents: number) => `$${(cents / 100).toFixed(2)}`;

// ---------------------------------------------------------------- joining

const group = <T>(rows: T[], keyOf: (row: T) => string | null | undefined): Map<string, T[]> => {
  const map = new Map<string, T[]>();
  for (const row of rows) {
    const key = keyOf(row);
    if (key == null) continue;
    const list = map.get(key);
    if (list) list.push(row);
    else map.set(key, [row]);
  }
  return map;
};

/** The membership invoices of one customer, each with the charges that tried to collect it and what refunds took back. */
export function transactionsOf(
  invoices: ReconInvoice[],
  chargesByInvoice: Map<string, ReconCharge[]>,
  chargeById: Map<string, ReconCharge>,
  subscriptionsById: Map<string, ReconSubscription> = new Map()
): ScheduleTransaction[] {
  return invoices.map((invoice) => {
    const tries = new Map((chargesByInvoice.get(invoice.stripeInvoiceId) ?? []).map((c) => [c.stripeChargeId, c]));
    const named = invoice.stripeChargeId ? chargeById.get(invoice.stripeChargeId) : undefined;
    if (named) tries.set(named.stripeChargeId, named);
    const list = [...tries.values()];
    const refunded = list.reduce((sum, c) => sum + c.amountRefundedCents, 0);
    return {
      invoiceId: invoice.stripeInvoiceId,
      chargeIds: list.map((c) => c.stripeChargeId),
      day: easternDay(invoice.createdAt),
      billedCents: invoice.status === "paid" ? invoice.amountPaidCents : invoice.amountDueCents,
      keptCents: invoice.status === "paid" ? Math.max(0, invoice.amountPaidCents - refunded) : 0,
      refundedCents: refunded,
      invoiceStatus: invoice.status,
      failureCodes: [...new Set(list.map((c) => c.failureCode).filter((c): c is string => !!c))],
      attempts: Math.max(invoice.attemptCount, list.length),
      subscriptionId: invoice.stripeSubscriptionId,
      collectionMethod: (invoice.stripeSubscriptionId ? subscriptionsById.get(invoice.stripeSubscriptionId)?.collectionMethod : null) ?? null,
    };
  });
}

/** The state of one transaction on its own, before what is expected of it. */
export function transactionStatus(tx: ScheduleTransaction): RowStatus {
  if (tx.invoiceStatus === "paid") return tx.refundedCents > 0 && tx.keptCents <= 0 && tx.billedCents > 0 ? "refunded" : "paid";
  if (tx.invoiceStatus === "uncollectible") return "failed";
  if (tx.invoiceStatus === "open") return tx.failureCodes.length > 0 ? "failed" : "open";
  return "open";
}

/**
 * The membership schedule's view of a transaction: paid, refunded, or "unpaid" (open, uncollectible, anything
 * else). Which of the two unpaid row statuses it becomes depends on the invoices around it, so `rollUpUnpaid`
 * decides, not this.
 */
function membershipTxState(tx: ScheduleTransaction): "paid" | "refunded" | "unpaid" {
  const s = transactionStatus(tx);
  return s === "paid" || s === "refunded" ? s : "unpaid";
}

/**
 * The billing days a pause skips: from the first billing day after the last payment (or the subscription's
 * start when nothing was paid) up to, not including, the resume day. Empty when there is no resume day (indefinite).
 */
const billingAnchorDay = (sub: ReconSubscription) => Number(easternDay(sub.billingAnchor ?? sub.createdAt).slice(8, 10));

function pauseBillingDays(sub: ReconSubscription, lastPaidDay: string | null): string[] {
  if (!sub.pauseResumesAt) return [];
  const resumes = easternDay(sub.pauseResumesAt);
  const anchorDay = billingAnchorDay(sub);
  const from = lastPaidDay ?? easternDay(sub.createdAt);
  const days: string[] = [];
  for (let month = monthOf(from); month <= monthOf(resumes); month = addMonths(month, 1)) {
    const date = billingDate(month, anchorDay);
    if (date > from && date < resumes) days.push(date);
  }
  return days;
}

/** How many billing days a pause skips; null when there is no resume day (indefinite). */
function pausePeriods(sub: ReconSubscription, lastPaidDay: string | null): number | null {
  return sub.pauseResumesAt ? pauseBillingDays(sub, lastPaidDay).length : null;
}

/** A run of billing periods with no payment between two paid invoices. */
export interface BillingGap {
  /** The Eastern day of the last payment before the gap, and of the one that resumed billing. */
  lastPaid: string;
  resumed: string;
  /** The first billing day with no payment. */
  firstMissed: string;
  /** How many billing periods have no payment (1 or more). */
  missedPeriods: number;
}

const DAYS_PER_PERIOD = 30.44;

/**
 * Pauses inferred from the payments: two consecutive paid invoices more than one billing period apart. Left
 * out: a gap with a failed, open or uncollectible invoice in it (a payment problem, not a pause), a gap not
 * inside one subscription's life (a cancellation and a new subscription), and a gap mostly covered by a program
 * that includes membership. A heuristic: the invoices show what was billed, not why.
 */
export function inferBillingGaps(paidDays: string[], problemDays: string[], subs: ReconSubscription[], programs: ReconWindow[]): BillingGap[] {
  const days = [...new Set(paidDays)].sort();
  const gaps: BillingGap[] = [];
  for (let i = 0; i + 1 < days.length; i++) {
    const a = days[i];
    const b = days[i + 1];
    const missedPeriods = Math.round(dayDiff(b, a) / DAYS_PER_PERIOD) - 1;
    if (missedPeriods < 1) continue;
    if (problemDays.some((d) => d > a && d < b)) continue;
    if (!subs.some((s) => easternDay(s.createdAt) <= a && (!s.canceledAt || easternDay(s.canceledAt) >= b))) continue;
    const covered = programs.some((p) => {
      const from = p.startDate > a ? p.startDate : a;
      const to = p.endDate === null || p.endDate > b ? b : p.endDate;
      return dayDiff(to, from) * 2 >= dayDiff(b, a);
    });
    if (covered) continue;
    gaps.push({ lastPaid: a, resumed: b, firstMissed: billingDate(addMonths(monthOf(a), 1), Number(a.slice(8, 10))), missedPeriods });
  }
  return gaps;
}

/** What the Hub's hiatus rows say about one inferred gap, or what is missing. */
export interface HiatusAudit {
  kind: "confirmed" | "mismatch" | "unrecorded" | "short";
  gap: BillingGap;
  hiatus: ReconWindow | null;
  /** Billing resumed this many days after the hiatus ended (negative: before). Null without a hiatus or end date. */
  endDiffDays: number | null;
  /** The hiatus ended on the day of the month the member is billed on. */
  endedOnBillingDay: boolean;
}

/** Days either side of a billing gap's edge within which the Hub's hiatus dates count as the same. */
const HIATUS_DATE_TOLERANCE_DAYS = 5;

/**
 * The Hub's hiatus history is the claim, the payments the evidence. A gap with a hiatus over it that ends
 * about when billing resumed is confirmed; one that ends earlier or later (a hiatus ending on the billing day
 * that still skipped a month shows here, as about 30 days) is a mismatch; a gap with no hiatus and no program is
 * unrecorded, or short when it is within `SHORT_PAUSE_MAX_BILLING_PERIODS` (possibly a gifted month).
 */
export function auditHiatuses(gaps: BillingGap[], hiatuses: ReconWindow[]): HiatusAudit[] {
  return gaps.map((gap): HiatusAudit => {
    const over = hiatuses
      .filter((h) => h.startDate <= gap.resumed && (h.endDate === null || h.endDate >= gap.firstMissed))
      .sort((a, b) => (b.endDate ?? "9999").localeCompare(a.endDate ?? "9999"))[0];
    if (!over) {
      return { kind: gap.missedPeriods <= SHORT_PAUSE_MAX_BILLING_PERIODS ? "short" : "unrecorded", gap, hiatus: null, endDiffDays: null, endedOnBillingDay: false };
    }
    const endDiffDays = over.endDate === null ? null : dayDiff(gap.resumed, over.endDate);
    const startOk = over.startDate <= addDays(gap.firstMissed, HIATUS_DATE_TOLERANCE_DAYS);
    const endOk = endDiffDays !== null && Math.abs(endDiffDays) <= HIATUS_DATE_TOLERANCE_DAYS;
    return {
      kind: startOk && endOk ? "confirmed" : "mismatch",
      gap,
      hiatus: over,
      endDiffDays,
      endedOnBillingDay: over.endDate !== null && Number(over.endDate.slice(8, 10)) === Number(gap.lastPaid.slice(8, 10)),
    };
  });
}

/** The schedule row for one audit result. */
function auditRow(a: HiatusAudit): Omit<ScheduleRow, "key"> {
  const { gap, hiatus } = a;
  const span = `${gap.lastPaid} and ${gap.resumed}`;
  const base = { expectedDate: gap.resumed, expectedAmountCents: null, month: monthOf(gap.resumed), currency: "usd", transactions: [] as ScheduleTransaction[] };
  const periods = `${gap.missedPeriods} billing ${gap.missedPeriods === 1 ? "period" : "periods"}`;
  if (a.kind === "confirmed" && hiatus) {
    return { ...base, status: "hiatus_confirmed", needsAttention: false, cause: "hiatus", reason: `The Hub's hiatus (${hiatus.startDate} to ${hiatus.endDate}) is confirmed by the payments: none between ${span}.` };
  }
  if (a.kind === "mismatch" && hiatus) {
    const end = hiatus.endDate === null ? "has no end date" : a.endDiffDays !== null && a.endDiffDays > 0 ? `ended ${hiatus.endDate}, ${a.endDiffDays} days before billing resumed` : `ended ${hiatus.endDate}, ${Math.abs(a.endDiffDays ?? 0)} days after billing resumed`;
    const extra = a.endDiffDays !== null && Math.abs(a.endDiffDays) > HIATUS_DATE_TOLERANCE_DAYS ? ` (about ${Math.round(Math.abs(a.endDiffDays) / DAYS_PER_PERIOD)} billing period${Math.round(Math.abs(a.endDiffDays) / DAYS_PER_PERIOD) === 1 ? "" : "s"} ${a.endDiffDays > 0 ? "more" : "fewer"} than recorded)` : "";
    return {
      ...base,
      status: "hiatus_mismatch",
      needsAttention: true,
      cause: a.endedOnBillingDay ? "hiatus_billing_day" : "hiatus",
      reason: `No payment between ${span}, but the Hub's hiatus (from ${hiatus.startDate}) ${end}${extra}.${a.endedOnBillingDay ? " The hiatus ended on the billing day." : ""}`,
    };
  }
  if (a.kind === "short") {
    return { ...base, status: "gap_short", needsAttention: false, cause: "gap", reason: `No payment between ${span} (${periods}) and no hiatus on record: possibly a gifted month (a guess from the invoices).` };
  }
  return { ...base, status: "unrecorded_gap", needsAttention: true, cause: "gap", reason: `No payment between ${span} (${periods}) and no hiatus or program on record: the Hub may be missing a hiatus, or billing was missed (a guess from the invoices).` };
}

/** Why a paused subscription expects nothing: with its resume day when Stripe has one. */
function pausedWhy(subs: ReconSubscription[]): string {
  const paused = subs.find((s) => s.paused);
  if (!paused) return "the subscription is paused in Stripe";
  return paused.pauseResumesAt ? `the subscription is paused in Stripe until ${easternDay(paused.pauseResumesAt)}` : "the subscription is paused in Stripe with no resume date";
}

/**
 * Today's state from Stripe against the Hub's. Stripe is the truth for "paused now" (a paused subscription;
 * its resume day is the hiatus end) and "cancelled" (a cancelled one); the Hub's hiatus history is the only
 * record of past pauses. Returns a sentence when they disagree, or null.
 */
function hubStripeDisagreement(
  member: ReconMember,
  subs: ReconSubscription[],
  hiatuses: ReconWindow[],
  programs: ReconWindow[],
  today: string,
  lastPaidDay: string | null,
  sponsored: ReconSponsoredWindow[] = []
): { reason: string; cause: RowCause; short?: boolean; coverFrom?: string; coverTo?: string; covered?: ReconSponsoredWindow } | null {
  const alive = subs.filter((s) => LIVE_SUBSCRIPTION.has(s.status) && !s.canceledAt);
  const paused = alive.filter((s) => s.paused);
  const billing = alive.filter((s) => !s.paused);
  const current = hiatuses.filter((h) => touches(today, h));
  const hubHiatus = member.status === "on_hiatus" || current.length > 0;
  const inProgram = programs.some((p) => touches(today, p));
  // Someone else pays for the membership today: a paused or cancelled subscription is how that is usually done.
  const sponsoredNow = sponsored.some((p) => touches(today, p));

  if (hubHiatus && paused.length === 0 && billing.length > 0) return { reason: "The Hub says the member is on hiatus, but the Stripe subscription is not paused and will keep billing.", cause: "hiatus" };
  if (!hubHiatus && paused.length > 0 && member.status !== "cancelled" && !inProgram && !sponsoredNow) {
    const shorts = paused.map((s) => ({ s, periods: pausePeriods(s, lastPaidDay) }));
    if (shorts.every((p) => p.periods !== null && p.periods <= SHORT_PAUSE_MAX_BILLING_PERIODS)) {
      const until = easternDay(shorts[0].s.pauseResumesAt as string);
      const skipped = pauseBillingDays(shorts[0].s, lastPaidDay);
      // The last skipped charge would have covered the month up to the next billing day, so that is where the cover ends.
      const lastSkipped = skipped.at(-1);
      // Someone already recorded who paid for the skipped month: say so, and stop offering to record it again.
      const covered = skipped[0] ? sponsored.find((p) => touches(skipped[0], p)) : undefined;
      if (covered) return { reason: `The Stripe subscription is paused until ${until}, and nothing is owed for the skipped month: ${covered.phrase}.`, cause: "sponsored", short: true, covered };
      const cover = lastSkipped ? { coverFrom: skipped[0], coverTo: addDays(billingDate(addMonths(monthOf(lastSkipped), 1), billingAnchorDay(shorts[0].s)), -1) } : {};
      return { ...cover, reason: `The Stripe subscription is paused until ${until}, about ${shorts[0].periods === 0 ? "less than one" : "one"} billing period: possibly a gifted month, so not treated as a hiatus (a guess from the pause length).`, cause: null, short: true };
    }
    return { reason: "The Stripe subscription is paused, but the Hub has no hiatus covering today.", cause: "hiatus" };
  }
  if (hubHiatus && paused.length > 0) {
    const resumes = paused.map((s) => (s.pauseResumesAt ? easternDay(s.pauseResumesAt) : null)).sort().at(-1) ?? null;
    const ends = current.map((h) => h.endDate);
    const hubEnd = ends.length > 0 && !ends.includes(null) ? ((ends as string[]).sort().at(-1) ?? null) : null;
    if (resumes && hubEnd && resumes !== hubEnd) return { reason: `The hiatus ends on ${hubEnd} in the Hub, but the Stripe pause resumes on ${resumes} (${Math.abs(dayDiff(resumes, hubEnd))} days ${resumes > hubEnd ? "later" : "earlier"}).`, cause: "hiatus" };
    if (!resumes && hubEnd) return { reason: `The hiatus ends on ${hubEnd} in the Hub, but the Stripe pause has no resume date, so nothing will resume billing.`, cause: "hiatus" };
    if (resumes && !hubEnd) return { reason: `The Stripe pause resumes on ${resumes}, but the Hub has no end date for the hiatus.`, cause: "hiatus" };
  }
  if (member.status === "cancelled" && alive.length > 0) return { reason: "The Hub says the member is cancelled, but the Stripe subscription is still live and will bill or resume.", cause: null };
  if (member.status === "active" && subs.length > 0 && alive.length === 0 && programs.length === 0 && !inProgram && !sponsoredNow) return { reason: "The Hub says the member is active, but every Stripe subscription is cancelled.", cause: null };
  return null;
}

const tries = (n: number) => `${n} ${n === 1 ? "try" : "tries"}`;
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const SEND_INVOICE = "send_invoice";

type DraftRow = Omit<ScheduleRow, "key">;

/** The sentence for a run of unpaid invoices of one subscription: what was billed, how it was (not) collected, how long it has been. */
function unpaidReason(run: ScheduleTransaction[], today: string): string {
  const first = run[0];
  const last = run[run.length - 1];
  const total = run.reduce((sum, t) => sum + t.billedCents, 0);
  const age = plural(dayDiff(today, first.day), "day", "days");
  const writtenOff = run.filter((t) => t.invoiceStatus === "uncollectible").length;
  const writtenOffNote = writtenOff > 0 ? ` (${writtenOff === run.length ? "all" : writtenOff} written off as uncollectible)` : "";
  const codes = [...new Set(run.flatMap((t) => t.failureCodes))];
  const codeNote = codes.length ? ` (${codes.join(", ")})` : "";
  if (first.collectionMethod === SEND_INVOICE) {
    // Stripe emails the invoice and never charges a card, so there are no tries to count.
    const never = "Stripe emails this invoice and never charges a card";
    if (run.length === 1) return `${money(first.billedCents)} invoice emailed on ${first.day}, unpaid for ${age}${first.invoiceStatus === "uncollectible" ? " and written off as uncollectible" : ""} (${never}).`;
    return `${run.length} invoices unpaid since ${first.day}, ${money(total)} total${writtenOffNote}. Stripe emails each invoice and never charges a card; the oldest has been unpaid for ${age}.`;
  }
  // "after 0 tries" says nothing (the invoice was never attempted, or how it is collected is unknown): tries and decline codes only when there were some.
  const afterTries = (n: number) => (n > 0 ? ` after ${tries(n)}` : "");
  if (run.length === 1) {
    if (first.invoiceStatus === "uncollectible") return `${money(first.billedCents)} invoiced on ${first.day} was written off as uncollectible${afterTries(first.attempts)}${first.attempts > 0 ? codeNote : ""}.`;
    if (first.failureCodes.length > 0) return `${money(first.billedCents)} invoiced on ${first.day} is unpaid; the card was declined${codeNote}${afterTries(first.attempts)}.`;
    return `${money(first.billedCents)} invoiced on ${first.day} is still unpaid${afterTries(first.attempts)}.`;
  }
  return `${run.length} invoices unpaid since ${first.day}, ${money(total)} total${writtenOffNote}${last.attempts > 0 ? `; the latest had ${tries(last.attempts)}${codeNote}` : ""}.`;
}

/**
 * Consecutive unpaid invoices of one subscription (nothing paid on it in between) become one row, so nine
 * unpaid months read as one thing to look at, not nine. Each rolled row is one of two kinds: `unpaid_behind`
 * (nothing at all was paid since its latest unpaid invoice: the member is behind) or `unpaid_earlier` (a later
 * invoice was paid, so the member pays again and the earlier months were left uncollected). The row keeps the
 * month and expected day of the first unpaid invoice, so its key is the one that invoice's own row had.
 */
function rollUpUnpaid(rows: DraftRow[], unpaidRows: Set<DraftRow>, txs: ScheduleTransaction[], today: string, active: boolean): void {
  if (unpaidRows.size === 0) return;
  const dayOf = (r: DraftRow) => r.expectedDate ?? r.transactions[0]?.day ?? today;
  const runs: DraftRow[][] = [];
  const openRuns = new Map<string, DraftRow[]>();
  for (const row of rows.slice().sort((a, b) => dayOf(a).localeCompare(dayOf(b)))) {
    if (unpaidRows.has(row)) {
      const key = row.transactions[0].subscriptionId ?? "";
      let run = openRuns.get(key);
      if (!run) {
        run = [];
        openRuns.set(key, run);
        runs.push(run);
      }
      run.push(row);
    } else {
      // A payment on a subscription ends its run of unpaid invoices.
      for (const tx of row.transactions) if (tx.keptCents > 0) openRuns.delete(tx.subscriptionId ?? "");
    }
  }
  const paid = txs.filter((t) => t.keptCents > 0 && t.billedCents > 0).map((t) => t.day).sort();
  const replacement = new Map<DraftRow, DraftRow>();
  const removed = new Set<DraftRow>();
  for (const run of runs) {
    const invoices = run.flatMap((r) => r.transactions);
    const latest = invoices.map((t) => t.day).sort().at(-1) as string;
    const paidAfter = paid.find((d) => d > latest) ?? null;
    const sentence = unpaidReason(invoices, today);
    replacement.set(run[0], {
      ...run[0],
      status: paidAfter ? "unpaid_earlier" : "unpaid_behind",
      expectedAmountCents: run.length > 1 ? invoices.reduce((sum, t) => sum + t.billedCents, 0) : run[0].expectedAmountCents,
      reason: paidAfter
        ? `${sentence} The member is paying again (an invoice was paid on ${paidAfter}), but ${invoices.length === 1 ? "this one was" : "these were"} not collected.`
        : `${sentence} Nothing has been paid since.`,
      needsAttention: active,
      transactions: invoices,
    });
    for (const r of run.slice(1)) removed.add(r);
  }
  const merged = rows.filter((r) => !removed.has(r)).map((r) => replacement.get(r) ?? r);
  rows.length = 0;
  rows.push(...merged);
}

/**
 * An unpaid invoice (open or uncollectible) on a day a sponsored period covers: someone else paid, so nothing is owed and
 * it needs no look. Its reason says what Stripe still shows, since an open invoice there may be worth voiding.
 */
function coveredUnpaid(tx: ScheduleTransaction, cover: ReconSponsoredWindow): Pick<ScheduleRow, "status" | "reason" | "needsAttention" | "cause"> {
  return { status: cover.kind, reason: `${money(tx.billedCents)} invoiced on ${tx.day} ${unpaidState(tx)}, and nothing is owed: ${cover.phrase}.`, needsAttention: false, cause: "sponsored" };
}

const unpaidState = (tx: ScheduleTransaction) => (tx.invoiceStatus === "uncollectible" ? "was written off as uncollectible" : "is unpaid in Stripe");

/**
 * An unpaid invoice (open or uncollectible) on a day strictly inside a hiatus or a program that includes membership:
 * no payment was expected, so nothing is owed and it is never part of an unpaid run. `why` completes "the member was ...".
 */
function notOwedUnpaid(tx: ScheduleTransaction, why: string, cause: "hiatus" | "program"): Pick<ScheduleRow, "status" | "reason" | "needsAttention" | "cause"> {
  return { status: "not_expected", reason: `${money(tx.billedCents)} invoiced on ${tx.day} ${unpaidState(tx)}, and nothing is owed: the member was ${why}.`, needsAttention: false, cause };
}

// ---------------------------------------------------------------- catch-up invoices

/**
 * How far back a catch-up invoice may reach. A total can fit by chance, but a person confirms every suggestion, so the
 * window is wide: a year of unpaid months collected at once.
 */
const CATCH_UP_WINDOW_DAYS = 365;

const UNPAID_INVOICE_STATUSES = new Set(["open", "uncollectible", "void"]);

/** A paid invoice made by hand (no subscription, not a bare charge) that kept money: the only kind that can collect others. */
const isHandMadePaid = (t: ScheduleTransaction) => !t.subscriptionId && t.kind !== "charge" && t.invoiceStatus === "paid" && t.keptCents > 0;

const refOf = (t: ScheduleTransaction): CatchUpInvoiceRef => ({ invoiceId: t.invoiceId, day: t.day, billedCents: t.billedCents, status: t.invoiceStatus });

/**
 * Invoices made by hand that may collect earlier months: a paid invoice of no subscription that keeps exactly the total of
 * the unpaid subscription invoices of the `CATCH_UP_WINDOW_DAYS` before it. Stripe records no link between them, so the
 * exact total is only a SUGGESTION: it changes nothing in the schedule until staff confirm it (`confirmedCatchUps`). First the open and written-off
 * ones, then those plus the void ones (staff void the originals once collected, and a pause voids invoices too, so voids
 * only count when the first sum does not fit). A part payment, or a total that does not fit, suggests nothing.
 * `notOwed` leaves out invoices of days nothing was due on; `excluded` are invoices already part of a confirmed link.
 * Returns the invoices each catch-up invoice may collect, keyed by the catch-up's id; each unpaid invoice is suggested once.
 */
export function suggestCatchUps(txs: ScheduleTransaction[], notOwed: (day: string) => boolean = () => false, excluded: ReadonlySet<string> = new Set()): Map<string, ScheduleTransaction[]> {
  const total = (list: ScheduleTransaction[]) => list.reduce((sum, t) => sum + t.billedCents, 0);
  const byDay = txs.slice().sort((a, b) => a.day.localeCompare(b.day) || a.invoiceId.localeCompare(b.invoiceId));
  const taken = new Set<string>();
  const found = new Map<string, ScheduleTransaction[]>();
  for (const catchUp of byDay) {
    if (!isHandMadePaid(catchUp) || excluded.has(catchUp.invoiceId)) continue;
    const earlier = byDay.filter((t) => t.subscriptionId && t.day < catchUp.day && dayDiff(catchUp.day, t.day) <= CATCH_UP_WINDOW_DAYS && t.billedCents > 0 && !excluded.has(t.invoiceId) && !taken.has(t.invoiceId) && !notOwed(t.day));
    const owed = earlier.filter((t) => t.invoiceStatus === "open" || t.invoiceStatus === "uncollectible");
    const withVoid = earlier.filter((t) => UNPAID_INVOICE_STATUSES.has(t.invoiceStatus));
    const suggested = [owed, withVoid].find((list) => total(list) === catchUp.keptCents);
    if (!suggested) continue;
    for (const t of suggested) taken.add(t.invoiceId);
    found.set(catchUp.invoiceId, suggested);
  }
  return found;
}

/**
 * The links staff confirmed that still hold, as the invoices each catch-up invoice collects, keyed by the catch-up's id.
 * A link holds only while the catch-up is still a paid invoice made by hand and every invoice it settles is still
 * unpaid (open, written off or void) and still there; otherwise it is stale and ignored as a whole, so the suggestion
 * and the unexpected payment come back for staff to look at again. An invoice is settled by one catch-up at most.
 */
export function confirmedCatchUps(txs: ScheduleTransaction[], settlements: readonly ReconSettlement[]): Map<string, ScheduleTransaction[]> {
  const byId = new Map(txs.map((t) => [t.invoiceId, t]));
  const grouped = group(settlements.slice().sort((a, b) => a.settlingInvoiceId.localeCompare(b.settlingInvoiceId) || a.settledInvoiceId.localeCompare(b.settledInvoiceId)), (s) => s.settlingInvoiceId);
  const taken = new Set<string>();
  const found = new Map<string, ScheduleTransaction[]>();
  for (const [settlingId, links] of grouped) {
    const catchUp = byId.get(settlingId);
    if (!catchUp || !isHandMadePaid(catchUp)) continue;
    const settled = [...new Set(links.map((l) => l.settledInvoiceId))].map((id) => byId.get(id));
    if (settled.some((t) => !t || t.invoiceId === settlingId || taken.has(t.invoiceId) || !UNPAID_INVOICE_STATUSES.has(t.invoiceStatus))) continue;
    const list = (settled as ScheduleTransaction[]).sort((a, b) => a.day.localeCompare(b.day) || a.invoiceId.localeCompare(b.invoiceId));
    for (const t of list) taken.add(t.invoiceId);
    found.set(settlingId, list);
  }
  return found;
}

const SETTLED_STATE: Record<string, string> = {
  open: " It is still open in Stripe: void it so it cannot be paid again.",
  uncollectible: " It is written off in Stripe: void it so it cannot be paid again.",
};

// ---------------------------------------------------------------- the membership schedule

interface Expected {
  date: string;
  month: string;
  /** inside: strictly within a hiatus or a program; edge: on its first or last day; outside: neither. */
  zone: "inside" | "edge" | "outside";
  zoneReason: string | null;
  /** The sponsored period that covers the day (first to last day), unless a hiatus or a program is strictly over it. */
  cover: ReconSponsoredWindow | null;
  paused: boolean;
  /** The day of the month the subscription bills on. */
  anchorDay: number;
  tx: ScheduleTransaction | null;
}

/**
 * One member's membership: the billing days their live subscriptions give, minus the hiatuses and program
 * cohorts that include membership, matched to their membership invoices.
 */
function buildMembershipSchedule(
  member: ReconMember,
  invoices: ReconInvoice[],
  subscriptions: ReconSubscription[],
  hiatuses: ReconWindow[],
  programs: ReconWindow[],
  sponsored: ReconSponsoredWindow[],
  txs: ScheduleTransaction[],
  today: string,
  lookbackMonths: number | null,
  left: { otherInvoices: number; oneOffCharges: number },
  membershipName = "Membership",
  pauseCheck: { membershipProductIds: ReadonlySet<string>; tolerance?: PauseProgramTolerance } = { membershipProductIds: new Set() },
  settlements: readonly ReconSettlement[] = []
): PurchaseSchedule | null {
  const firstDay = lookbackMonths === null ? "0000-01-01" : `${addMonths(monthOf(today), -lookbackMonths)}-01`;
  const subs = subscriptions.filter((s) => s.status !== "incomplete_expired");

  // Expected billing days: the creation day, then each month's billing day while the subscription lives.
  const byMonth = new Map<string, Expected>();
  for (const sub of subs) {
    const start = easternDay(sub.createdAt);
    const ended = sub.canceledAt ? easternDay(sub.canceledAt) : sub.status === "canceled" ? start : null;
    const anchorDay = Number(easternDay(sub.billingAnchor ?? sub.createdAt).slice(8, 10));
    const dates = [start];
    for (let month = monthOf(start); month <= monthOf(today); month = addMonths(month, 1)) {
      const date = billingDate(month, anchorDay);
      if (date > start) dates.push(date);
    }
    for (const date of dates) {
      if (date < firstDay || date >= today || (ended !== null && date >= ended && date !== start)) continue;
      const month = monthOf(date);
      if (byMonth.has(month) && byMonth.get(month)!.date <= date) continue;
      const hiatus = hiatuses.find((h) => touches(date, h));
      const program = programs.find((p) => touches(date, p));
      const insideHiatus = hiatuses.some((h) => strictlyInside(date, h));
      const insideProgram = programs.some((p) => strictlyInside(date, p));
      const cover = insideHiatus || insideProgram ? null : (sponsored.find((p) => touches(date, p)) ?? null);
      byMonth.set(month, {
        date,
        month,
        zone: insideHiatus || insideProgram ? "inside" : hiatus || program ? "edge" : "outside",
        zoneReason: insideHiatus ? "on hiatus" : insideProgram ? "in a program that includes membership" : hiatus ? "on the first or last day of a hiatus" : program ? "on the first or last day of a program that includes membership" : null,
        cover,
        paused: sub.paused && (!sub.pauseResumesAt || date < easternDay(sub.pauseResumesAt)),
        anchorDay,
        tx: null,
      });
    }
  }
  const expected = [...byMonth.values()].sort((a, b) => a.date.localeCompare(b.date));

  // Catch-up invoices: only a link staff confirmed changes the schedule; the others are suggestions on their unexpected payment.
  const catchUps = confirmedCatchUps(txs, settlements);
  const inConfirmed = new Set([...catchUps.keys(), ...[...catchUps.values()].flatMap((list) => list.map((t) => t.invoiceId))]);
  const suggested = suggestCatchUps(
    txs,
    (day) => hiatuses.some((h) => strictlyInside(day, h)) || programs.some((p) => strictlyInside(day, p)) || sponsored.some((p) => touches(day, p)),
    inConfirmed
  );
  /** Each settled invoice, with the catch-up invoice that collected it. */
  const settledBy = new Map<string, ScheduleTransaction>();
  for (const [id, settled] of catchUps) {
    const catchUp = txs.find((t) => t.invoiceId === id) as ScheduleTransaction;
    for (const t of settled) settledBy.set(t.invoiceId, catchUp);
  }
  const settledRow = (tx: ScheduleTransaction): Pick<ScheduleRow, "status" | "reason" | "needsAttention" | "cause"> => {
    const by = settledBy.get(tx.invoiceId) as ScheduleTransaction;
    return { status: "paid", reason: `${money(tx.billedCents)} invoiced on ${tx.day} was collected by the ${money(by.keptCents)} invoice made by hand and paid (${by.invoiceId}, ${by.day}).${SETTLED_STATE[tx.invoiceStatus] ?? ""}`, needsAttention: false, cause: null };
  };

  // Match each payment to the nearest expected day within the tolerance; each side is used once. A catch-up invoice
  // pays for earlier days, not the one it happens to be near (confirmed, or suggested for staff to confirm), and a voided invoice that one collected still has its day.
  const candidates = txs
    .filter((t) => !catchUps.has(t.invoiceId) && !suggested.has(t.invoiceId) && (t.invoiceStatus === "paid" || t.invoiceStatus === "open" || t.invoiceStatus === "uncollectible" || settledBy.has(t.invoiceId)))
    .flatMap((tx) => expected.map((e) => ({ tx, e, gap: Math.abs(dayDiff(tx.day, e.date)) })))
    .filter((p) => p.gap <= MATCH_TOLERANCE_DAYS)
    .sort((a, b) => a.gap - b.gap || a.e.date.localeCompare(b.e.date) || a.tx.invoiceId.localeCompare(b.tx.invoiceId));
  const used = new Set<string>();
  for (const { tx, e } of candidates) {
    if (e.tx || used.has(tx.invoiceId)) continue;
    e.tx = tx;
    used.add(tx.invoiceId);
  }

  const lastPaidAmount = (before: string, currency: string | null) => {
    const prior = invoices
      .filter((i) => i.status === "paid" && i.amountPaidCents > 0 && easternDay(i.createdAt) < before && !catchUps.has(i.stripeInvoiceId) && !suggested.has(i.stripeInvoiceId))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
    return prior ? { cents: prior.amountPaidCents, currency: prior.currency ?? currency ?? "usd" } : null;
  };
  const active = member.status === "active";
  const rows: Omit<ScheduleRow, "key">[] = [];
  /** The rows of one unpaid invoice each, which `rollUpUnpaid` merges and words once the rest of the rows are known. */
  const unpaidRows = new Set<Omit<ScheduleRow, "key">>();

  // Stripe stores no pause start, but a paused subscription leaves draft or void invoices instead of charges.
  // A payment with such an invoice within a billing period before it and another within one after it, before the resume day, sits inside the
  // current pause (a heuristic, like the pause length); one with none after it came before the pause began.
  const pausedSubs = subs.filter((s) => s.paused && LIVE_SUBSCRIPTION.has(s.status) && !s.canceledAt);
  const pauseArtifacts = invoices.filter((i) => i.status === "draft" || i.status === "void").map((i) => easternDay(i.createdAt));
  const paidWhilePaused = (day: string) =>
    pausedSubs.some((s) => !s.pauseResumesAt || day < easternDay(s.pauseResumesAt)) && pauseArtifacts.some((d) => d < day && dayDiff(day, d) <= PAUSE_ARTIFACT_WINDOW_DAYS) && pauseArtifacts.some((d) => d > day && dayDiff(d, day) <= PAUSE_ARTIFACT_WINDOW_DAYS);

  for (const e of expected) {
    const price = lastPaidAmount(e.date, null);
    const base = { expectedDate: e.date, expectedAmountCents: e.tx ? e.tx.billedCents : (price?.cents ?? null), month: e.month, currency: price?.currency ?? "usd" };
    if (e.tx && settledBy.has(e.tx.invoiceId)) {
      rows.push({ ...base, ...settledRow(e.tx), transactions: [e.tx] });
      continue;
    }
    if (e.tx) {
      const status = membershipTxState(e.tx);
      if (status === "unpaid" && e.cover) {
        rows.push({ ...base, ...coveredUnpaid(e.tx, e.cover), transactions: [e.tx] });
        continue;
      }
      if (status === "unpaid" && e.zone === "inside") {
        rows.push({ ...base, ...notOwedUnpaid(e.tx, e.zoneReason as string, e.zoneReason === "on hiatus" ? "hiatus" : "program"), transactions: [e.tx] });
        continue;
      }
      const sponsoredPaid = status === "paid" && e.tx.keptCents > 0 && e.cover !== null && strictlyInside(e.date, e.cover);
      const pausePaid = status === "paid" && e.tx.keptCents > 0 && e.zone !== "inside" && !sponsoredPaid && paidWhilePaused(e.tx.day);
      const flagged = (status === "paid" && e.zone === "inside" && e.tx.keptCents > 0) || pausePaid || sponsoredPaid;
      const out = flagged ? "charged_when_not_expected" : status;
      const reason = flagged
        ? `${money(e.tx.keptCents)} was paid on ${e.tx.day} while ${sponsoredPaid ? `someone else paid for the membership (${e.cover?.phrase})` : pausePaid ? "the subscription was paused in Stripe" : `the member was ${e.zoneReason}`}.`
        : out === "paid"
          ? e.tx.attempts > 1 || e.tx.failureCodes.length > 0
            ? `${money(e.tx.keptCents)} paid on ${e.tx.day} after ${tries(e.tx.attempts)}${e.tx.failureCodes.length ? ` (earlier: ${e.tx.failureCodes.join(", ")})` : ""}.`
            : e.tx.refundedCents > 0
              ? `${money(e.tx.keptCents)} paid on ${e.tx.day}; ${money(e.tx.refundedCents)} was refunded.`
              : `${money(e.tx.keptCents)} paid on ${e.tx.day}.`
          : out === "refunded"
            ? `${money(e.tx.refundedCents)} paid on ${e.tx.day} and refunded in full.`
            : "";
      const row: Omit<ScheduleRow, "key"> = {
        ...base,
        status: out === "unpaid" ? "unpaid_behind" : out,
        reason,
        needsAttention: out === "charged_when_not_expected" || (out === "unpaid" && active),
        cause: sponsoredPaid ? "sponsored" : pausePaid ? "pause" : flagged ? (e.zoneReason === "on hiatus" ? "hiatus" : "program") : null,
        transactions: [e.tx],
      };
      if (out === "unpaid") unpaidRows.add(row);
      rows.push(row);
      continue;
    }
    const sameMonth = invoices.filter((i) => monthOf(easternDay(i.createdAt)) === e.month && !used.has(i.stripeInvoiceId));
    if (e.cover) {
      rows.push({ ...base, status: e.cover.kind, reason: `No payment, and none expected: ${e.cover.phrase}.`, needsAttention: false, cause: "sponsored", transactions: [] });
      continue;
    }
    if (e.zone !== "outside" || e.paused) {
      const why = e.zone === "outside" ? pausedWhy(subs) : e.zoneReason;
      const cause: RowCause = e.zone === "outside" ? null : e.zoneReason === "on hiatus" ? "hiatus" : e.zoneReason?.includes("program") ? "program" : "hiatus";
      rows.push({ ...base, status: "not_expected", reason: `No payment, and none expected: ${why}.`, needsAttention: false, cause, transactions: [] });
      continue;
    }
    const hint = sameMonth.some((i) => i.status === "draft") ? "the only invoice is a draft that was never finalized" : sameMonth.some((i) => i.status === "void") ? "the only invoice is void" : "Stripe made no membership invoice";
    // A billing day soon after a hiatus ended: the question is whether the resume skipped a month.
    const ended = hiatuses
      .filter((h) => h.endDate !== null && h.endDate <= e.date && dayDiff(e.date, h.endDate) <= AFTER_HIATUS_DAYS)
      .sort((a, b) => (b.endDate as string).localeCompare(a.endDate as string))[0];
    const onBillingDay = ended && Number((ended.endDate as string).slice(8, 10)) === e.anchorDay;
    rows.push({
      ...base,
      status: "missed",
      reason: `Billing was due on ${e.date} but ${hint}.${ended ? ` A hiatus ended on ${ended.endDate}${onBillingDay ? ", the billing day" : ""}.` : ""}`,
      needsAttention: active,
      cause: ended ? "after_hiatus" : null,
      transactions: [],
    });
  }

  // Payments that matched no expected day.
  for (const tx of txs) {
    if (used.has(tx.invoiceId) || tx.day < firstDay) continue;
    const unmatched = { expectedDate: null, expectedAmountCents: null, month: monthOf(tx.day), currency: lastPaidAmount(tx.day, null)?.currency ?? "usd" };
    if (settledBy.has(tx.invoiceId)) {
      rows.push({ ...unmatched, ...settledRow(tx), transactions: [tx] });
      continue;
    }
    const settled = catchUps.get(tx.invoiceId);
    if (settled) {
      const days = settled.map((t) => t.day);
      const list = days.length === 1 ? days[0] : `${days.slice(0, -1).join(", ")} and ${days.at(-1)}`;
      rows.push({ ...unmatched, status: "paid", reason: `${money(tx.keptCents)} paid on ${tx.day}: an invoice made by hand that collects what was invoiced on ${list}.`, needsAttention: false, cause: null, transactions: [tx], catchUpLink: { settlingInvoiceId: tx.invoiceId, invoices: settled.map(refOf) } });
      continue;
    }
    if (tx.invoiceStatus === "draft" || tx.invoiceStatus === "void") continue;
    const status = membershipTxState(tx);
    const hiatus = hiatuses.find((h) => strictlyInside(tx.day, h));
    const program = programs.find((p) => strictlyInside(tx.day, p));
    const cover = hiatus || program ? undefined : sponsored.find((p) => touches(tx.day, p));
    if (status === "unpaid" && cover) {
      rows.push({ expectedDate: null, expectedAmountCents: null, month: monthOf(tx.day), currency: lastPaidAmount(tx.day, null)?.currency ?? "usd", ...coveredUnpaid(tx, cover), transactions: [tx] });
      continue;
    }
    if (status === "unpaid" && (hiatus || program)) {
      const why = hiatus ? `on hiatus (${hiatus.startDate} to ${hiatus.endDate ?? "no end date"})` : "in a program that includes membership";
      rows.push({ expectedDate: null, expectedAmountCents: null, month: monthOf(tx.day), currency: lastPaidAmount(tx.day, null)?.currency ?? "usd", ...notOwedUnpaid(tx, why, hiatus ? "hiatus" : "program"), transactions: [tx] });
      continue;
    }
    const sponsoredPaid = status === "paid" && tx.keptCents > 0 && cover !== undefined && strictlyInside(tx.day, cover);
    const pausePaid = status === "paid" && tx.keptCents > 0 && !hiatus && !program && !sponsoredPaid && paidWhilePaused(tx.day);
    const inside = status === "paid" && tx.keptCents > 0 && (hiatus || program || pausePaid || sponsoredPaid);
    const price = lastPaidAmount(tx.day, null);
    const out = inside ? "charged_when_not_expected" : status === "paid" ? "unexpected" : status;
    const suggestedFor = suggested.get(tx.invoiceId);
    const suggestionOf: CatchUpSuggestion | undefined = suggestedFor && { settlingInvoiceId: tx.invoiceId, settlingDay: tx.day, settlingCents: tx.keptCents, invoices: suggestedFor.map(refOf) };
    const row: Omit<ScheduleRow, "key"> = {
      expectedDate: null,
      expectedAmountCents: null,
      month: monthOf(tx.day),
      currency: price?.currency ?? "usd",
      status: out === "unpaid" ? "unpaid_behind" : out,
      ...(out === "unexpected" && suggestionOf ? { catchUpSuggestion: suggestionOf } : {}),
      reason: inside
        ? `${money(tx.keptCents)} was paid on ${tx.day} while ${sponsoredPaid ? `someone else paid for the membership (${cover?.phrase})` : pausePaid ? "the subscription was paused in Stripe" : `the member was ${hiatus ? `on hiatus (${hiatus.startDate} to ${hiatus.endDate ?? "no end date"})` : "in a program that includes membership"}`}.`
        : out === "unexpected"
          ? `${money(tx.keptCents)} was paid on ${tx.day} and matches no billing day.`
          : out === "refunded"
            ? `${money(tx.refundedCents)} paid on ${tx.day} and refunded in full, matching no billing day.`
            : "",
      needsAttention: out === "charged_when_not_expected" || out === "unexpected" || (out === "unpaid" && active),
      cause: inside ? (sponsoredPaid ? "sponsored" : pausePaid ? "pause" : hiatus ? "hiatus" : "program") : null,
      transactions: [tx],
    };
    if (out === "unpaid") unpaidRows.add(row);
    rows.push(row);
  }

  rollUpUnpaid(rows, unpaidRows, txs, today, active);

  // A paused membership inside (or just after) a program that includes membership: billing should resume the day the program ends.
  const hiatusNow = member.status === "on_hiatus" || hiatuses.some((h) => touches(today, h));
  const pausedMembership = subs.filter(
    (s) => LIVE_SUBSCRIPTION.has(s.status) && !s.canceledAt && s.paused && (!s.productIds || s.productIds.length === 0 || s.productIds.some((id) => pauseCheck.membershipProductIds.has(id)))
  );
  const lastPaymentDay = txs.filter((t) => t.keptCents > 0).map((t) => t.day).sort().at(-1) ?? null;
  const membershipPrice = lastPaidAmount("9999-12-31", null);
  const pauseResult =
    active && !hiatusNow && pausedMembership.length > 0
      ? checkPauseAgainstProgram({
          today,
          programs,
          pauses: pausedMembership.map((s) => ({ resumesOn: s.pauseResumesAt ? easternDay(s.pauseResumesAt) : null })),
          lastPaidDay: lastPaymentDay,
          monthlyCents: membershipPrice?.cents ?? null,
          currency: membershipPrice?.currency,
          tolerance: pauseCheck.tolerance,
        })
      : null;
  const pauseStatus = pauseResult && (Object.keys(PAUSE_PROGRAM_STATUSES) as (keyof typeof PAUSE_PROGRAM_STATUSES)[]).find((k) => PAUSE_PROGRAM_STATUSES[k] === pauseResult.outcome);
  if (pauseResult && pauseStatus) {
    rows.push({
      expectedDate: pauseResult.outcome === "early" ? pauseResult.resumesOn : pauseResult.outcome === "late" || pauseResult.outcome === "ended_paused" ? pauseResult.programEnd : null,
      expectedAmountCents: pauseResult.amountCents,
      month: monthOf(today),
      currency: pauseResult.currency,
      status: pauseStatus,
      reason: `${pauseResult.reason} ${pauseResult.action}`,
      needsAttention: true,
      cause: "program",
      transactions: [],
      // The unbilled stretch starts the day the program ends; an early resume leaves none (the program covers it).
      ...(pauseResult.outcome !== "early"
        ? { coverFrom: pauseResult.programEnd, ...(pauseResult.resumesOn && pauseResult.resumesOn > pauseResult.programEnd ? { coverTo: addDays(pauseResult.resumesOn, -1) } : {}) }
        : {}),
    });
  }
  // The program already ended and the pause is checked above: that row says it all, so the two rows that would repeat it stay quiet.
  const pauseExplainsEnded = pauseResult !== null && pauseResult.programEnd < today;

  // The switch from a program to membership: the program is over, the member is active, and nothing bills them.
  const graceEnd = addDays(today, -PROGRAM_END_GRACE_DAYS);
  if (!pauseExplainsEnded && active && programs.length > 0 && !programs.some((p) => p.endDate === null || p.endDate >= graceEnd) && !sponsored.some((p) => touches(today, p))) {
    const lastEnd = programs.map((p) => p.endDate as string).sort().at(-1) as string;
    const live = subs.some((s) => LIVE_SUBSCRIPTION.has(s.status) && !s.canceledAt && !s.paused);
    const billedSince = txs.some((t) => t.keptCents > 0 && t.day >= lastEnd);
    // A live subscription's missed days are already rows above, with the month named.
    if (!live && !billedSince && lastEnd >= firstDay) {
      const why = subs.some((s) => s.paused) ? "the subscription is still paused" : subs.length === 0 ? "there is no Stripe subscription" : "the subscription is cancelled";
      rows.push({
        expectedDate: lastEnd,
        expectedAmountCents: lastPaidAmount(lastEnd, null)?.cents ?? null,
        month: monthOf(lastEnd),
        currency: "usd",
        status: "missed",
        reason: `The program that includes membership ended on ${lastEnd} and membership billing has not started: ${why}.`,
        needsAttention: true,
        cause: "program",
        transactions: [],
      });
    }
  }

  // The Hub's hiatus history checked against the payments: gaps in billing, with or without a hiatus over them.
  const gaps = inferBillingGaps(
    // A month a catch-up invoice collected was paid for.
    txs.filter((t) => (t.keptCents > 0 && t.billedCents > 0) || settledBy.has(t.invoiceId)).map((t) => t.day),
    txs.filter((t) => (t.invoiceStatus === "open" || t.invoiceStatus === "uncollectible") && !settledBy.has(t.invoiceId)).map((t) => t.day),
    subs,
    // A gap mostly covered by a sponsored period is explained the way a program's is: someone else paid.
    [...programs, ...sponsored]
  );
  for (const audit of auditHiatuses(gaps, hiatuses)) if (audit.gap.resumed >= firstDay) rows.push(auditRow(audit));

  // Where the Hub and Stripe disagree about now: Stripe's subscription is the truth about who is paused or cancelled today.
  const disagreement = pauseExplainsEnded ? null : hubStripeDisagreement(member, subs, hiatuses, programs, today, lastPaymentDay, sponsored);
  if (disagreement) {
    rows.push({
      expectedDate: null,
      expectedAmountCents: null,
      month: monthOf(today),
      currency: "usd",
      status: disagreement.covered ? disagreement.covered.kind : disagreement.short ? "paused_short" : "hub_stripe_disagree",
      reason: disagreement.reason,
      needsAttention: !disagreement.short,
      cause: disagreement.cause,
      transactions: [],
      ...(disagreement.coverFrom && disagreement.coverTo ? { coverFrom: disagreement.coverFrom, coverTo: disagreement.coverTo } : {}),
    });
  }

  if (rows.length === 0) return null;
  rows.sort((a, b) => (a.expectedDate ?? a.transactions[0]?.day ?? today).localeCompare(b.expectedDate ?? b.transactions[0]?.day ?? today));
  const seen = new Map<string, number>();
  const keyed = rows.map((row): ScheduleRow => {
    const base = `${member.id}:membership:${row.month}`;
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    return { ...row, key: n === 1 ? base : `${base}:${n}` };
  });
  // The header's range is the whole history, whatever the rows cover: the first subscription or invoice up to the end.
  const billed = txs.filter((t) => t.invoiceStatus !== "draft" && t.invoiceStatus !== "void");
  const starts = [...subs.map((s) => easternDay(s.createdAt)), ...billed.map((t) => t.day)].sort();
  const notes: string[] = [];
  const before = billed.filter((t) => t.day < firstDay).length;
  if (before > 0) notes.push(`${before} earlier ${before === 1 ? "invoice is" : "invoices are"} not listed: this view starts on ${firstDay}. The member's own Transactions tab covers the whole history.`);
  const empty = txs.length - billed.length;
  if (empty > 0) notes.push(`${empty} draft or void ${empty === 1 ? "invoice" : "invoices"} billed nothing and ${empty === 1 ? "is" : "are"} not listed; they only show a pause or a billing run that never went out.`);
  const { otherInvoices, oneOffCharges } = left;
  if (otherInvoices > 0) notes.push(`${otherInvoices} ${otherInvoices === 1 ? "invoice" : "invoices"} for other products ${otherInvoices === 1 ? "is" : "are"} not membership billing; see the flat list.`);
  if (oneOffCharges > 0) notes.push(`${oneOffCharges} one-off ${oneOffCharges === 1 ? "payment" : "payments"} with no invoice ${oneOffCharges === 1 ? "is" : "are"} not membership billing; see the flat list.`);
  const live = subs.filter((s) => LIVE_SUBSCRIPTION.has(s.status) && !s.canceledAt);
  const lastPaid = lastPaidAmount("9999-12-31", null);
  const status = live.length > 0 ? (live.every((s) => s.paused) ? "paused" : "active") : "canceled";
  return {
    purchaseType: "membership",
    label: "Membership",
    key: `${member.id}:membership`,
    purchase: { purchaseId: null, offerName: membershipName, priceText: lastPaid ? `${money(lastPaid.cents)} every month` : null, day: starts[0] ?? null, amountCents: lastPaid?.cents ?? null, quantity: null, granted: false, status },
    memberId: member.id,
    start: starts[0] ?? null,
    end: live.length > 0 ? null : (subs.map((s) => (s.canceledAt ? easternDay(s.canceledAt) : null)).filter((d): d is string => !!d).sort().at(-1) ?? null),
    rows: keyed,
    notes,
  };
}

/** Every purchase schedule over one set of inputs. Only members with something to show get one. */
export function buildSchedules(input: ReconInput): PurchaseSchedule[] {
  const chargesByInvoice = group(input.charges, (c) => c.stripeInvoiceId);
  const chargeById = new Map(input.charges.map((c) => [c.stripeChargeId, c]));
  const allInvoicesByCustomer = group(input.invoices, (i) => i.stripeCustomerId);
  const invoiceCharges = new Set(input.invoices.map((i) => i.stripeChargeId).filter((c): c is string => !!c));
  const oneOffByCustomer = group(
    input.charges.filter((c) => !c.stripeInvoiceId && !invoiceCharges.has(c.stripeChargeId)),
    (c) => c.stripeCustomerId
  );
  const invoicesByCustomer = group(
    input.invoices.filter((i) => i.stripeProductId && input.membershipProductIds.has(i.stripeProductId)),
    (i) => i.stripeCustomerId
  );
  const subsByCustomer = group(input.subscriptions, (s) => s.stripeCustomerId);
  const subscriptionsById = new Map(input.subscriptions.map((s) => [s.stripeSubscriptionId, s]));
  const hiatusByMember = group(input.hiatuses, (h) => h.memberId);
  const programsByMember = group(input.programWindows, (p) => p.memberId);
  const sponsoredByMember = group(input.sponsoredPeriods ?? [], (p) => p.memberId);
  const lookback = input.lookbackMonths === undefined ? DEFAULT_LOOKBACK_MONTHS : input.lookbackMonths;

  const schedules: PurchaseSchedule[] = [];
  for (const member of input.members) {
    if (member.stripeCustomerIds.length === 0) continue;
    const invoices = member.stripeCustomerIds.flatMap((c) => invoicesByCustomer.get(c) ?? []);
    const schedule = buildMembershipSchedule(
      member,
      invoices,
      member.stripeCustomerIds.flatMap((c) => subsByCustomer.get(c) ?? []),
      hiatusByMember.get(member.id) ?? [],
      programsByMember.get(member.id) ?? [],
      sponsoredByMember.get(member.id) ?? [],
      transactionsOf(invoices, chargesByInvoice, chargeById, subscriptionsById),
      input.today,
      lookback,
      {
        otherInvoices: member.stripeCustomerIds.reduce((n, c) => n + (allInvoicesByCustomer.get(c)?.length ?? 0), 0) - invoices.length,
        oneOffCharges: member.stripeCustomerIds.reduce((n, c) => n + (oneOffByCustomer.get(c)?.length ?? 0), 0),
      },
      input.membershipName,
      { membershipProductIds: input.membershipProductIds, tolerance: input.pauseTolerance },
      input.settlements
    );
    if (schedule) schedules.push(schedule);
  }
  // Events, programs and courses add their builders here.
  return schedules;
}

/** How many rows of each status, and how many need attention, over some schedules. */
export function summarize(schedules: PurchaseSchedule[]): { byStatus: Record<RowStatus, number>; needsAttention: number; membersWithProblems: number } {
  const byStatus = Object.fromEntries(ROW_STATUSES.map((s) => [s, 0])) as Record<RowStatus, number>;
  let needsAttention = 0;
  const members = new Set<string>();
  for (const schedule of schedules) {
    for (const row of schedule.rows) {
      byStatus[row.status] += 1;
      if (row.needsAttention) {
        needsAttention += 1;
        members.add(schedule.memberId);
      }
    }
  }
  return { byStatus, needsAttention, membersWithProblems: members.size };
}
