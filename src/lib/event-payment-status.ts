import type { Repos } from "@/lib/data/repos";
import type { StripeInvoiceRow, StripeSubscriptionTrial } from "@/lib/data/billing";
import { isOverdue } from "@/lib/billing-other-products";
import { easternDay } from "@/lib/billing-reconciliation";
import { clock } from "@/lib/clock";
import { eventStripeMatches } from "@/lib/event-stripe-payments";
import type { EventOfferLink } from "@/lib/event-offer-window";
import { formatCents } from "@/lib/member-transactions";
import { owes, planStanding, standingLabel, toPlanInvoice, type PlanInvoice, type PlanStanding } from "@/lib/payment-plan-standing";
import { intervalMonthsOf, isCollectionPaused, monthlyAmountCents, planInstalments, productIdsOf } from "@/lib/revenue-metrics";

/**
 * Where one attendee stands on what Stripe billed them for an event's linked Stripe products (a balance, or a payment
 * plan made in the Stripe Dashboard) and what they paid for its linked Kajabi offers (a one-off charge, or a payment
 * plan's subscription, matched by `eventStripeMatches`), in a word. Derived on every read, never stored, and from Stripe's own data only:
 * a plan's total is its instalments (counted from the billing anchor to Stripe's `cancel_at`, `planInstalments`) at the
 * plan's price, and where it stands is `planStanding`, the same calculation as the Payment plans tab. A one-off balance
 * invoice has no schedule, so it is what Stripe issued: paid, waiting for its due day, or overdue.
 *
 * It cannot know a retreat's full price, so "paid" means everything Stripe billed is paid, not that nothing more was
 * owed: an invoice for too little, or a balance never sent, is invisible (`docs/TODO.md`, "Retreat price per room").
 * The one case it does catch is a deposit with nothing invoiced after it, and only where a balance is expected: a
 * linked Stripe product. An event that sells its tickets only through Kajabi offers has no balance to expect, so a
 * one-off charge found for the offer is "Paid", and a buyer with no charge found gets no status (null) rather than a
 * guess.
 */
export type EventPaymentStatusKind = "behind" | "on_track" | "paid" | "deposit_only";

export interface EventPaymentStatus {
  kind: EventPaymentStatusKind;
  /** What is overdue: a plan's missed instalments and one-off invoices past their due day, in cents. */
  owedCents: number;
  /** "Behind, owe $154.00", "On track", "Paid", "Deposit only". */
  headline: string;
  /** One line per plan and per one-off invoice, for the expandable row. */
  details: string[];
}

const money = (cents: number) => formatCents(cents, "usd");
const remainingOf = (i: PlanInvoice) => (i.amountRemainingCents > 0 ? i.amountRemainingCents : Math.max(0, i.amountDueCents - i.amountPaidCents));
const ISSUED = (status: string) => status !== "draft" && status !== "void";

/** A plan subscription's schedule and where it stands, from its invoices. */
function standingOfPlan(sub: StripeSubscriptionTrial, invoices: PlanInvoice[], today: string, nowMs: number): { standing: PlanStanding; instalments: number | null } {
  const data = (sub.data && typeof sub.data === "object" && !Array.isArray(sub.data) ? sub.data : {}) as Record<string, unknown>;
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
  const startSeconds = num(data.start_date);
  const startMs = startSeconds !== null ? startSeconds * 1000 : sub.created_at_stripe ? Date.parse(sub.created_at_stripe) : null;
  const anchorSeconds = num(data.billing_cycle_anchor);
  const anchorMs = anchorSeconds !== null ? anchorSeconds * 1000 : startMs;
  const trialEnd = num(data.trial_end);
  const interval = intervalMonthsOf(sub.data);
  const instalments = planInstalments(sub.data, undefined, startMs);
  const standing = planStanding(
    invoices,
    {
      anchorAt: anchorMs !== null ? new Date(anchorMs).toISOString() : null,
      trialEndsAt: trialEnd !== null ? new Date(trialEnd * 1000).toISOString() : null,
      intervalMonths: interval,
      paused: isCollectionPaused(sub.pause_collection),
      instalmentCents: Math.round(monthlyAmountCents(sub.data, nowMs) * interval),
      instalments,
      collectionMethod: typeof data.collection_method === "string" ? data.collection_method : null,
    },
    today
  );
  return { standing, instalments };
}

/**
 * One attendee's status from their Stripe invoices and subscriptions for the event's linked products (already narrowed
 * to them by the caller), and whether they bought a ticket (a Kajabi deposit). Null when there is nothing to say: no
 * invoice, no plan and no ticket.
 */
export function eventPaymentStatus(input: {
  invoices: readonly StripeInvoiceRow[];
  subscriptions: readonly StripeSubscriptionTrial[];
  hasPurchase: boolean;
  /** Whether a balance is expected after the ticket: the event has a linked Stripe product (a balance or plan made in Stripe). */
  expectsBalance: boolean;
  /** What the member paid, net of refunds, in one-off charges named after a linked offer (0 when none was found). */
  oneOffPaidCents?: number;
  /** The Eastern day (YYYY-MM-DD). */
  today: string;
  nowMs: number;
}): EventPaymentStatus | null {
  const issued = input.invoices.filter((i) => ISSUED(i.status)).map(toPlanInvoice);
  const planIds = new Set(input.subscriptions.filter((s) => s.status !== "incomplete_expired").map((s) => s.stripe_subscription_id));
  const oneOffPaid = input.oneOffPaidCents ?? 0;
  if (issued.length === 0 && planIds.size === 0) {
    if (input.expectsBalance && (input.hasPurchase || oneOffPaid > 0)) {
      return { kind: "deposit_only", owedCents: 0, headline: "Deposit only", details: ["Bought the ticket; nothing has been invoiced in Stripe yet."] };
    }
    return oneOffPaid > 0 ? { kind: "paid", owedCents: 0, headline: "Paid", details: [`Offer ${money(oneOffPaid)}: paid`] } : null;
  }

  let owedCents = 0;
  let behind = false;
  let running = false;
  const details: string[] = [];
  if (oneOffPaid > 0) details.push(`Offer ${money(oneOffPaid)}: paid`);

  for (const sub of input.subscriptions) {
    if (!planIds.has(sub.stripe_subscription_id)) continue;
    const { standing, instalments } = standingOfPlan(sub, issued.filter((i) => i.stripeSubscriptionId === sub.stripe_subscription_id), input.today, input.nowMs);
    const { headline, details: more } = standingLabel(standing);
    details.push([`Payment plan: ${standing.paid}${instalments !== null ? ` of ${instalments}` : ""} paid`, headline, ...more].join(" · "));
    if (owes(standing)) {
      behind = true;
      owedCents += standing.owedCents;
    } else if (standing.kind !== "finished") running = true;
  }

  for (const invoice of issued.filter((i) => !i.stripeSubscriptionId || !planIds.has(i.stripeSubscriptionId))) {
    if (invoice.status === "paid") details.push(`Invoice ${money(invoice.amountPaidCents)}: paid`);
    else if (invoice.status === "open" && !isOverdue(invoice, input.today)) {
      running = true;
      details.push(`Invoice ${money(remainingOf(invoice))}: open, not due yet`);
    } else if (invoice.status === "open" || invoice.status === "uncollectible") {
      behind = true;
      owedCents += remainingOf(invoice);
      details.push(`Invoice ${money(remainingOf(invoice))}: ${invoice.status === "uncollectible" ? "written off in Stripe" : "overdue"}`);
    }
  }

  if (behind) return { kind: "behind", owedCents, headline: `Behind, owe ${money(owedCents)}`, details };
  return running ? { kind: "on_track", owedCents: 0, headline: "On track", details } : { kind: "paid", owedCents: 0, headline: "Paid", details };
}

/**
 * The status of each attendee (by member id) for what the event sells through its linked Kajabi offers and Stripe
 * products. Needs the service repositories: Stripe data is service role only. `customerByMember` is each member's Stripe
 * customer, `purchasers` the members who bought a ticket (`purchasersOfEvent`). A member with nothing to say is left out.
 */
export async function eventPaymentStatuses(
  repos: Pick<Repos, "billing">,
  linked: {
    /** The event's linked Kajabi offers, with their purchase windows. */
    offers: EventOfferLink[];
    /** The offers' names by Kajabi offer id (a one-off's Stripe charge is named after it). */
    offerNames: Map<string, string>;
    stripeProductIds: readonly string[];
  },
  customerByMember: ReadonlyMap<string, string | null>,
  purchasers: ReadonlySet<string>
): Promise<Map<string, EventPaymentStatus>> {
  const result = new Map<string, EventPaymentStatus>();
  const nowMs = clock.now();
  const today = easternDay(new Date(nowMs).toISOString());
  const products = new Set(linked.stripeProductIds);
  const matches = await eventStripeMatches(repos, linked.offers, linked.offerNames, customerByMember, linked.stripeProductIds);
  const offerPlanIds = new Set(matches.offerPlans.map((s) => s.stripe_subscription_id));
  const subscriptions = matches.subscriptions.filter((s) => offerPlanIds.has(s.stripe_subscription_id) || productIdsOf(s.data).some((id) => products.has(id)));
  const subscriptionIds = new Set(subscriptions.map((s) => s.stripe_subscription_id));
  const invoices = matches.invoices.filter((i) => (!!i.stripe_product_id && products.has(i.stripe_product_id)) || (!!i.stripe_subscription_id && subscriptionIds.has(i.stripe_subscription_id)));

  for (const [memberId, customerId] of customerByMember) {
    const status = eventPaymentStatus({
      invoices: customerId ? invoices.filter((i) => i.stripe_customer_id === customerId) : [],
      subscriptions: customerId ? subscriptions.filter((s) => s.stripe_customer_id === customerId) : [],
      hasPurchase: purchasers.has(memberId),
      expectsBalance: products.size > 0,
      oneOffPaidCents: customerId ? (matches.oneOffNetCents.get(customerId) ?? 0) : 0,
      today,
      nowMs,
    });
    if (status) result.set(memberId, status);
  }
  return result;
}

/**
 * Whether to show a status next to how the ticket was got. "Deposit only" says a balance is missing, which is the
 * arrangement for a comped, gifted or transferred ticket (a partly paid ticket comped for the rest, a gift someone else
 * paid), so it is left out there; the other statuses are facts about Stripe's billing and stay.
 */
export function statusForTicket(status: EventPaymentStatus | null, ticketSource: string | null): EventPaymentStatus | null {
  return status?.kind === "deposit_only" && ticketSource !== null && ticketSource !== "purchased" ? null : status;
}
