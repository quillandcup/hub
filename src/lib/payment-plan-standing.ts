import { dueDayOf, isOverdue } from "@/lib/billing-other-products";
import { easternDay, type ReconInvoice } from "@/lib/billing-reconciliation";
import type { StripeInvoiceRow } from "@/lib/data/billing";
import { formatDateOnly } from "@/lib/formatters";
import { formatCents } from "@/lib/member-transactions";

/**
 * Whether a retreat, course or program payment plan is paid up or behind, and by how much, as of an Eastern day. One
 * calculation for the billing reconciliation's Payment plans tab and the Revenue & Churn summary, so both say the same.
 * Pure. Docs: docs/architecture/BILLING_RECONCILIATION.md ("Payment plans").
 *
 * Invoice facts come first:
 * - An instalment is a billing day (the Eastern day an invoice was created) with at least one issued invoice (not draft,
 *   not void). A $0 invoice counts (a coupon that made the first instalment free), except one created during a trial.
 * - It is paid when any of that day's invoices is paid. It has come due when it is paid, written off (uncollectible),
 *   or still open after its due day: the Billing tab's own rule (`isOverdue`), with Stripe's `due_date` for an emailed
 *   invoice and the creation day for a card charge. An open invoice before its due day is waiting, not owed.
 * - A second open invoice for a billing day that was paid (a plan re-created the same day) is not owed: it is listed
 *   as an extra open invoice to void, since the Billing tab still shows it as overdue.
 *
 * Where Stripe has not created an invoice the schedule says should exist, the calendar fills in (inferred): the billing
 * days from the anchor (or the trial's end) every interval, before today, capped at the plan's total, less the billing
 * days that have an invoice. Each is owed at the plan's price, due from that billing day. Not for a paused plan, nor a
 * plan billed in weeks or days.
 */

/** An invoice of a plan, with what the Payment plans tab needs beyond the reconciliation's. */
export interface PlanInvoice extends ReconInvoice {
  /** What is still owed on it (Stripe's `amount_remaining`). */
  amountRemainingCents: number;
  /** When Stripe will next try the card (ISO), or null when it won't. */
  nextPaymentAttemptAt: string | null;
}

/** A stored invoice (`bronze.stripe_invoices`) as a plan invoice. */
export const toPlanInvoice = (row: StripeInvoiceRow): PlanInvoice => ({
  stripeInvoiceId: row.stripe_invoice_id,
  stripeCustomerId: row.stripe_customer_id,
  stripeSubscriptionId: row.stripe_subscription_id,
  stripeProductId: row.stripe_product_id,
  status: row.status,
  amountDueCents: row.amount_due,
  amountPaidCents: row.amount_paid,
  amountRemainingCents: row.amount_remaining,
  currency: row.currency,
  createdAt: row.created_at_stripe,
  attemptCount: row.attempt_count,
  stripeChargeId: row.stripe_charge_id,
  dueAt: row.due_date,
  collectionMethod: row.collection_method,
  nextPaymentAttemptAt: row.next_payment_attempt,
});

export interface PlanSchedule {
  /** The instant billing is counted from (`billing_cycle_anchor`, else the start), or null when unknown. */
  anchorAt: string | null;
  /** When a trial ends (ISO): $0 invoices before it are not instalments. */
  trialEndsAt: string | null;
  /** Months per billing interval. */
  intervalMonths: number;
  /** Collection is paused in Stripe: nothing is inferred from the calendar. */
  paused: boolean;
  /** What one instalment costs, for instalments with no invoice yet. */
  instalmentCents: number;
  /** How many instalments in all, or null when unknown. */
  instalments: number | null;
  /** The plan's `collection_method`, when the invoice doesn't say. */
  collectionMethod: string | null;
}

/** How the oldest unpaid instalment is being collected. */
export type PlanCollection = "invoice_emailed" | "card_retrying" | "card_stopped" | "not_attempted" | "no_invoice";

export type PlanStandingKind = "behind" | "none_paid" | "paid_up" | "nothing_due" | "finished";

export interface PlanStanding {
  kind: PlanStandingKind;
  /** Instalments paid. */
  paid: number;
  /** Instalments that have come due so far (paid or not). */
  due: number;
  /** due − paid. */
  missed: number;
  /** What the missed instalments still owe, in cents. */
  owedCents: number;
  /** Of the missed, how many have no invoice in Stripe (inferred from the calendar). */
  inferred: number;
  /** The Eastern day (YYYY-MM-DD) the oldest missed instalment was due, or null. */
  oldestDueDay: string | null;
  collection: PlanCollection | null;
  /** When Stripe retries the card next (Eastern day), with `card_retrying`. */
  nextAttemptDay: string | null;
  /** An invoice sent and not due yet: not owed. */
  waiting: { amountCents: number; dueDay: string } | null;
  /** Open invoices for billing days already paid: not owed, worth voiding in Stripe. */
  extraOpen: { invoices: number; cents: number };
}

const SEND_INVOICE = "send_invoice";
const ISSUED = (status: string) => status !== "draft" && status !== "void";
const remainingOf = (i: PlanInvoice) => (i.amountRemainingCents > 0 ? i.amountRemainingCents : Math.max(0, i.amountDueCents - i.amountPaidCents));
const byCreated = (a: PlanInvoice, b: PlanInvoice) => a.createdAt.localeCompare(b.createdAt) || a.stripeInvoiceId.localeCompare(b.stripeInvoiceId);

/** The `k`th billing day (Eastern YYYY-MM-DD) after `anchorDay`, every `intervalMonths`, clamped to the month's end as Stripe bills. */
export function billingDayAfter(anchorDay: string, k: number, intervalMonths: number): string {
  const [y, m, d] = anchorDay.split("-").map(Number);
  const index = y * 12 + (m - 1) + k * intervalMonths;
  const year = Math.floor(index / 12);
  const month = (index % 12) + 1;
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return `${year}-${String(month).padStart(2, "0")}-${String(Math.min(d, last)).padStart(2, "0")}`;
}

/** The scheduled billing days before `today`, capped at the plan's total; empty when the calendar can't say. */
function scheduledDays(schedule: PlanSchedule, today: string): string[] {
  const start = schedule.trialEndsAt ?? schedule.anchorAt;
  if (!start || schedule.paused || !Number.isInteger(schedule.intervalMonths) || schedule.intervalMonths <= 0) return [];
  const first = easternDay(start);
  const cap = schedule.instalments ?? Infinity;
  const days: string[] = [];
  for (let k = 0; k < cap && k < 240; k++) {
    const day = billingDayAfter(first, k, schedule.intervalMonths);
    if (day >= today) break;
    days.push(day);
  }
  return days;
}

function collectionOf(invoice: PlanInvoice, planMethod: string | null): Pick<PlanStanding, "collection" | "nextAttemptDay"> {
  if ((invoice.collectionMethod ?? planMethod) === SEND_INVOICE) return { collection: "invoice_emailed", nextAttemptDay: null };
  if (invoice.status === "uncollectible") return { collection: "card_stopped", nextAttemptDay: null };
  if (invoice.attemptCount > 0) {
    return invoice.nextPaymentAttemptAt ? { collection: "card_retrying", nextAttemptDay: easternDay(invoice.nextPaymentAttemptAt) } : { collection: "card_stopped", nextAttemptDay: null };
  }
  return { collection: "not_attempted", nextAttemptDay: null };
}

/** Where one plan stands on `today` (an Eastern day), from its invoices and schedule. */
export function planStanding(invoices: readonly PlanInvoice[], schedule: PlanSchedule, today: string): PlanStanding {
  const trialEnd = schedule.trialEndsAt;
  const instalmentInvoices = invoices.filter((i) => ISSUED(i.status) && !(i.amountDueCents === 0 && trialEnd !== null && i.createdAt < trialEnd)).slice().sort(byCreated);

  // One instalment per billing day.
  const byDay = new Map<string, PlanInvoice[]>();
  for (const i of instalmentInvoices) {
    const day = easternDay(i.createdAt);
    byDay.set(day, [...(byDay.get(day) ?? []), i]);
  }

  let paid = 0;
  const missedInvoices: PlanInvoice[] = [];
  const extra = { invoices: 0, cents: 0 };
  let waiting: PlanStanding["waiting"] = null;
  for (const list of byDay.values()) {
    const unpaid = list.filter((i) => i.status !== "paid");
    if (unpaid.length < list.length) {
      paid += 1;
      for (const i of unpaid.filter((u) => u.status === "open")) {
        extra.invoices += 1;
        extra.cents += remainingOf(i);
      }
      continue;
    }
    const [first, ...rest] = unpaid;
    for (const i of rest.filter((u) => u.status === "open")) {
      extra.invoices += 1;
      extra.cents += remainingOf(i);
    }
    if (first.status === "uncollectible" || isOverdue(first, today)) missedInvoices.push(first);
    else if (first.status === "open" && !waiting) waiting = { amountCents: remainingOf(first), dueDay: dueDayOf(first) };
  }

  const scheduled = scheduledDays(schedule, today);
  const inferred = Math.max(0, scheduled.length - byDay.size);
  const missed = missedInvoices.length + inferred;
  const owedCents = missedInvoices.reduce((sum, i) => sum + remainingOf(i), 0) + inferred * schedule.instalmentCents;
  const dueDays = [...missedInvoices.map(dueDayOf), ...(inferred > 0 ? [scheduled[byDay.size]] : [])].sort();
  const oldest = missedInvoices[0];
  const collection = oldest ? collectionOf(oldest, schedule.collectionMethod) : inferred > 0 ? { collection: "no_invoice" as const, nextAttemptDay: null } : { collection: null, nextAttemptDay: null };

  const kind: PlanStandingKind =
    missed > 0 ? (paid === 0 ? "none_paid" : "behind") : schedule.instalments !== null && paid >= schedule.instalments ? "finished" : paid === 0 ? "nothing_due" : "paid_up";
  return { kind, paid, due: paid + missed, missed, owedCents, inferred, oldestDueDay: dueDays[0] ?? null, ...collection, waiting, extraOpen: extra };
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const money = (cents: number) => formatCents(cents, "usd");

/** How the oldest unpaid instalment is being collected, in plain words. */
export function collectionLabel(standing: Pick<PlanStanding, "collection" | "nextAttemptDay">): string | null {
  switch (standing.collection) {
    case "invoice_emailed":
      return "invoice emailed, not paid";
    case "card_retrying":
      return standing.nextAttemptDay ? `card charge failed, Stripe tries again on ${formatDateOnly(standing.nextAttemptDay)}` : "card charge failed, Stripe tries again";
    case "card_stopped":
      return "card charge failed, Stripe stopped trying";
    case "not_attempted":
      return "not attempted yet";
    case "no_invoice":
      return "no invoice in Stripe yet";
    default:
      return null;
  }
}

/** The plan's status in a few words, and the detail under it: "Behind: 1 payment, $67.00" / "due since 11/18/2026 · invoice emailed, not paid". */
export function standingLabel(standing: PlanStanding): { headline: string; details: string[] } {
  const owed = `${plural(standing.missed, "payment", "payments")}, ${money(standing.owedCents)}`;
  const details: string[] = [];
  if (standing.missed > 0) {
    if (standing.oldestDueDay) details.push(`due since ${formatDateOnly(standing.oldestDueDay)}`);
    const how = collectionLabel(standing);
    if (how) details.push(how);
  }
  if (standing.waiting) details.push(`next invoice sent, ${money(standing.waiting.amountCents)} due ${formatDateOnly(standing.waiting.dueDay)}`);
  if (standing.extraOpen.invoices > 0) {
    details.push(`${plural(standing.extraOpen.invoices, "extra open invoice", "extra open invoices")} (${money(standing.extraOpen.cents)}) for a billing day already paid: void in Stripe`);
  }
  const headline =
    standing.kind === "behind"
      ? `Behind: ${owed}`
      : standing.kind === "none_paid"
        ? `No payment yet: ${owed}`
        : standing.kind === "finished"
          ? "Finished"
          : standing.kind === "nothing_due"
            ? "Nothing due yet"
            : "Paid up";
  return { headline, details };
}

/** Whether the plan has missed payments. */
export const owes = (standing: Pick<PlanStanding, "kind">) => standing.kind === "behind" || standing.kind === "none_paid";

/** Plans that owe first, the most owed first; the rest keep their order. */
export function byWhatIsOwed<T extends { standing: PlanStanding }>(plans: readonly T[]): T[] {
  return plans
    .map((p, i) => ({ p, i }))
    .sort((a, b) => Number(owes(b.p.standing)) - Number(owes(a.p.standing)) || b.p.standing.owedCents - a.p.standing.owedCents || a.i - b.i)
    .map((x) => x.p);
}
