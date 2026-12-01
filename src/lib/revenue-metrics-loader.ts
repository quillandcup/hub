import { clock } from "@/lib/clock";
import { ORG_TIMEZONE } from "@/lib/config";
import type { Repos } from "@/lib/data/repos";
import type { StripePayment, StripeSubscriptionRow } from "@/lib/data/billing";
import type { MembershipWindow } from "@/lib/data/programs";
import { kajabiOfferIdOf } from "@/lib/kajabi-charge-metadata";
import { MEMBERSHIP_PRODUCT_NAMES } from "@/lib/membership";
import { getMemberDisplayName } from "@/lib/member-display-name";
import { computeMembershipMovement, easternDayStart, GAP_GRACE_DAYS, stateAt, stretchesOf, type MemberState, type MembershipMovement } from "@/lib/membership-movement";
import { buildMemberTimelines, loadTimelineInputs } from "@/lib/membership-timelines-batch";
import { AVERAGE_MONTH_MS, computeDollarChurn, computeMemberChurn, type DollarChurn, type MemberChurn, type MemberChurnMonth, type PaidPeriod, type ProgramCohortValue, type RecurringSources } from "@/lib/recurring-revenue";
import {
  computeRevenueNow,
  monthlyAmountCents,
  monthsPerInterval,
  productIdsOf,
  runningPaymentPlans,
  toRevenueSubscription,
  type PauseCover,
  type PaymentPlan,
  type RevenueNow,
} from "@/lib/revenue-metrics";
import { matchStripeCustomersToMembers } from "@/lib/stripe-customer-owners";
import { computeRevenueRetention, kajabiPurchasesInStripe, type PaymentCoverage, type PersonPayment, type RevenueRetention } from "@/lib/revenue-retention";

/** A membership paused in Stripe with neither a hiatus nor a program in the Hub today, with what the Hub knows of her. */
export interface PausedReviewRow {
  memberId: string | null;
  name: string;
  monthlyCents: number;
  /** The Hub's reason no payment is expected (a comp, supported access, a gift), or null: worth a look. */
  cover: PauseCover | null;
  /** Where the timeline has her today. */
  state: MemberState;
  /** The last day of her latest hiatus and of her latest program cohort (YYYY-MM-DD), if she had one. */
  lastHiatusEnd: string | null;
  lastProgramEnd: string | null;
  /** She has an open "direct Stripe" status override (a subscription the purchase sync doesn't track). */
  directStripe: boolean;
}

export interface RevenueInsight {
  now: RevenueNow;
  /** Members a program that includes membership covers today (staff left out), whatever Stripe says. */
  inProgramNow: number;
  movement: MembershipMovement;
  /** Gross and net member churn, per month and over the last 12 complete months. */
  memberChurn: { months: MemberChurnMonth[]; trailing: MemberChurn & { from: string; to: string } };
  /** Gross and net dollar churn on monthly recurring value. */
  dollarChurn: DollarChurn;
  /** The paused memberships with neither a hiatus nor a program, explained ones last. */
  pausedReview: PausedReviewRow[];
  /** Running retreat, course and program payment plans, with their expected end. */
  paymentPlans: PaymentPlan[];
  /** From what people actually paid. */
  retention: RevenueRetention;
  coverage: PaymentCoverage;
  /** Display names of the people who left or came back in the months shown, by member id. */
  names: Record<string, string>;
}

/** Whether a cohort window (Eastern days, the end day not covered) covers an instant. */
const covers = (window: { startsAt: string; expiresAt: string | null }, at: number) =>
  easternDayStart(window.startsAt).getTime() <= at && (!window.expiresAt || easternDayStart(window.expiresAt).getTime() > at);

const COVERAGE_MONTHS = 24;
/** A membership payment keeps her counted as paying this long past the period it paid for (Stripe retries a failed card). */
const PAYMENT_GRACE_MS = GAP_GRACE_DAYS * 24 * 60 * 60 * 1000;

const dayFormat = new Intl.DateTimeFormat("en-CA", { timeZone: ORG_TIMEZONE, year: "numeric", month: "2-digit", day: "2-digit" });

/** The months one billing interval of a subscription covers (its first item's price), 1 when it can't be read. */
function intervalMonths(data: unknown): number {
  const items = (data as { items?: { data?: unknown[] }; plan?: unknown } | null)?.items?.data;
  const first = (Array.isArray(items) ? items[0] : null) as { price?: Record<string, unknown>; plan?: Record<string, unknown> } | null;
  const price = first?.price ?? first?.plan ?? ((data as { plan?: Record<string, unknown> } | null)?.plan ?? null);
  const recurring = price?.recurring as Record<string, unknown> | undefined;
  return monthsPerInterval(recurring?.interval ?? price?.interval, recurring?.interval_count ?? price?.interval_count) ?? 1;
}

/**
 * Each person's recurring value sources, from rows already read (see `src/lib/recurring-revenue.ts` for how they are
 * valued). Membership: each succeeded charge of a membership subscription (through its invoice) counts the
 * subscription's monthly price from the charge until the interval it paid for ends, plus a grace. Programs that include
 * membership: the person's payments for the program's Kajabi offers (on the charge, or on the subscription it billed),
 * less refunds; one purchase (a one-time charge, or every charge of one payment plan) goes to her earliest cohort of
 * that program still running when the purchase began, else her latest.
 */
export function buildRecurringSources(input: {
  payments: readonly StripePayment[];
  memberByCustomer: ReadonlyMap<string, string>;
  subscriptionByInvoice: ReadonlyMap<string, string>;
  subscriptions: readonly Pick<StripeSubscriptionRow, "stripe_subscription_id" | "data">[];
  membershipProductIds: ReadonlySet<string>;
  windows: readonly MembershipWindow[];
  /** Kajabi offer ids by name (a program lists its offers by name). */
  offerIdsByName: ReadonlyMap<string, string[]>;
  nowMs: number;
}): Map<string, RecurringSources> {
  const subscriptionById = new Map(input.subscriptions.map((s) => [s.stripe_subscription_id, s]));
  const membershipSubs = new Set(input.subscriptions.filter((s) => productIdsOf(s.data).some((id) => input.membershipProductIds.has(id))).map((s) => s.stripe_subscription_id));
  const programOfOffer = new Map<string, string>();
  for (const w of input.windows) for (const name of w.kajabiOfferNames) for (const id of input.offerIdsByName.get(name) ?? []) programOfOffer.set(id, w.programId);

  const paidPeriods = new Map<string, PaidPeriod[]>();
  // Program purchases per member and program: purchase key → { first charge, net paid }.
  const purchases = new Map<string, Map<string, { at: number; cents: number }>>();
  for (const p of input.payments) {
    const memberId = p.stripe_customer_id ? input.memberByCustomer.get(p.stripe_customer_id) : undefined;
    if (!memberId) continue;
    const net = p.amount - p.amount_refunded;
    const at = Date.parse(p.created_at_stripe);
    const subscriptionId = p.stripe_invoice_id ? input.subscriptionByInvoice.get(p.stripe_invoice_id) : undefined;
    const subscription = subscriptionId ? subscriptionById.get(subscriptionId) : undefined;
    if (subscriptionId && subscription && membershipSubs.has(subscriptionId)) {
      if (net <= 0) continue;
      const list = paidPeriods.get(memberId) ?? [];
      list.push({ subscriptionId, start: at, end: at + intervalMonths(subscription.data) * AVERAGE_MONTH_MS + PAYMENT_GRACE_MS, monthlyCents: monthlyAmountCents(subscription.data, input.nowMs) });
      paidPeriods.set(memberId, list);
      continue;
    }
    const offerId = kajabiOfferIdOf({ metadata: p.metadata }) ?? (subscription ? kajabiOfferIdOf(subscription.data) : null);
    const programId = offerId ? programOfOffer.get(offerId) : undefined;
    if (!programId) continue;
    const key = `${memberId}\u0000${programId}`;
    const byPurchase = purchases.get(key) ?? new Map<string, { at: number; cents: number }>();
    const purchaseKey = subscriptionId ?? p.stripe_charge_id;
    const entry = byPurchase.get(purchaseKey) ?? { at, cents: 0 };
    entry.at = Math.min(entry.at, at);
    entry.cents += net;
    byPurchase.set(purchaseKey, entry);
    purchases.set(key, byPurchase);
  }

  const cohortsOf = new Map<string, (ProgramCohortValue & { programId: string })[]>();
  for (const w of input.windows) {
    const list = cohortsOf.get(w.memberId) ?? [];
    list.push({ programId: w.programId, start: easternDayStart(w.startsAt).getTime(), end: easternDayStart(w.expiresAt).getTime(), paidCents: 0 });
    cohortsOf.set(w.memberId, list);
  }
  for (const [key, byPurchase] of purchases) {
    const [memberId, programId] = key.split("\u0000");
    const cohorts = (cohortsOf.get(memberId) ?? []).filter((c) => c.programId === programId).sort((a, b) => a.start - b.start);
    if (cohorts.length === 0) continue;
    for (const purchase of byPurchase.values()) {
      const cohort = cohorts.find((c) => c.end > purchase.at) ?? cohorts[cohorts.length - 1];
      cohort.paidCents += purchase.cents;
    }
  }

  const out = new Map<string, RecurringSources>();
  for (const memberId of new Set([...paidPeriods.keys(), ...cohortsOf.keys()])) {
    out.set(memberId, { paidPeriods: paidPeriods.get(memberId) ?? [], programs: (cohortsOf.get(memberId) ?? []).map(({ start, end, paidCents }) => ({ start, end, paidCents })) });
  }
  return out;
}

/**
 * Reads what the Revenue & Churn page shows, in one batch: the Stripe subscriptions (for now), every member's
 * membership timeline inputs (for the months), the succeeded Stripe payments with their customers and the
 * subscriptions they billed (for revenue), the Kajabi purchases (to check payments are in Stripe), and the comps,
 * supported access and gifts (to explain paused memberships). Payment data is service role only: call with service
 * repositories after the permission check (`analytics.revenue.read`).
 */
export async function loadRevenueInsight(
  repos: Pick<Repos, "aliases" | "billing" | "billingAcknowledgements" | "members" | "memberStatus" | "programs" | "supportedAccess">
): Promise<RevenueInsight> {
  const nowMs = clock.now();
  const [productRows, subscriptionRows, inputs, payments, stripeCustomers, purchaseRows, invoiceSubscriptions, acknowledgements, supported] = await Promise.all([
    repos.billing.stripeProductRows(),
    repos.billing.stripeSubscriptionRows(),
    loadTimelineInputs(repos),
    repos.billing.succeededStripePayments(),
    repos.billing.stripeCustomers(),
    repos.billing.kajabiPurchaseRows(),
    repos.billing.stripeInvoiceSubscriptions(),
    repos.billingAcknowledgements.active(),
    repos.supportedAccess.all(),
  ]);
  const membershipNames = new Set<string>(MEMBERSHIP_PRODUCT_NAMES);
  const membershipProductIds = new Set(productRows.filter((p) => membershipNames.has(p.name)).map((p) => p.stripe_product_id));
  const memberById = new Map(inputs.members.map((m) => [m.id, m]));

  const inProgram = new Set(inputs.programWindows.filter((w) => covers(w, nowMs)).map((w) => w.memberId));
  const onHiatus = inputs.hiatuses.filter((h) => covers({ startsAt: h.start_date, expiresAt: h.end_date }, nowMs)).map((h) => h.member_id);
  const customersOf = (ids: Iterable<string>) => new Set([...ids].flatMap((id) => memberById.get(id)?.stripeCustomerId ?? []));

  // Why a paused membership needs no payment, when the Hub says: a membership comp, supported access, a gift.
  const today = dayFormat.format(new Date(nowMs));
  const coverByMember = new Map<string, PauseCover>();
  for (const o of inputs.overrides) {
    if (o.member_id && o.override_type === "gift" && Date.parse(o.starts_at) <= nowMs && (!o.expires_at || Date.parse(o.expires_at) > nowMs)) coverByMember.set(o.member_id, "gift");
  }
  for (const s of supported) {
    if (s.covers === "membership" && (!s.startsOn || s.startsOn <= today) && (!s.endsOn || s.endsOn >= today)) coverByMember.set(s.memberId, "supported");
  }
  for (const a of acknowledgements) if (a.reason === "comp" && a.purchaseType === "membership") coverByMember.set(a.memberId, "comp");
  const coveredNow = new Map<string, PauseCover>();
  for (const [memberId, cover] of coverByMember) {
    const customer = memberById.get(memberId)?.stripeCustomerId;
    if (customer) coveredNow.set(customer, cover);
  }

  const now = computeRevenueNow(
    subscriptionRows.map((row) => toRevenueSubscription(row, membershipProductIds, nowMs)),
    { onHiatusNow: customersOf(onHiatus), inProgramNow: customersOf(inProgram), coveredNow }
  );

  const people = buildMemberTimelines(inputs);
  const movement = computeMembershipMovement({ people, nowMs });

  // Payments to people: the member linked to the Stripe customer, else the member whose email (through the aliases) is the customer's.
  const memberByCustomer = matchStripeCustomersToMembers({ members: inputs.members, emailAliases: inputs.emailAliases, stripeCustomers });
  const personPayments: PersonPayment[] = [];
  let unmatchedCents = 0;
  const unmatchedCustomers = new Set<string>();
  for (const p of payments) {
    const netCents = p.amount - p.amount_refunded;
    const memberId = p.stripe_customer_id ? memberByCustomer.get(p.stripe_customer_id) : undefined;
    if (memberId) personPayments.push({ memberId, netCents, at: p.created_at_stripe });
    else {
      unmatchedCents += netCents;
      unmatchedCustomers.add(p.stripe_customer_id ?? "none");
    }
  }
  const retention = computeRevenueRetention({ people, payments: personPayments, trailing: movement.trailing, nowMs });

  // Recurring value per person, for dollar churn.
  const subscriptionByInvoice = new Map(invoiceSubscriptions.map((i) => [i.stripe_invoice_id, i.stripe_subscription_id]));
  const offerIdsByName = new Map<string, string[]>();
  for (const o of inputs.allOffers) if (o.name) offerIdsByName.set(o.name, [...(offerIdsByName.get(o.name) ?? []), o.kajabi_offer_id]);
  const sources = buildRecurringSources({ payments, memberByCustomer, subscriptionByInvoice, subscriptions: subscriptionRows, membershipProductIds, windows: inputs.programWindows, offerIdsByName, nowMs });
  const dollarChurn = computeDollarChurn({ people, sources, nowMs });
  const memberChurn = computeMemberChurn(movement);

  // Running payment plans, with how many instalments are paid.
  const paidCounts = new Map<string, number>();
  for (const p of payments) {
    const subscriptionId = p.stripe_invoice_id ? subscriptionByInvoice.get(p.stripe_invoice_id) : undefined;
    if (subscriptionId && p.amount - p.amount_refunded > 0) paidCounts.set(subscriptionId, (paidCounts.get(subscriptionId) ?? 0) + 1);
  }
  const offers = new Map(
    inputs.allOffers.map((o) => [o.kajabi_offer_id, { name: o.name, priceDescription: (o.data as { attributes?: { price_description?: unknown } } | null)?.attributes?.price_description }])
  );
  const paymentPlans = runningPaymentPlans({
    subscriptions: subscriptionRows,
    membershipProductIds,
    productNames: new Map(productRows.map((p) => [p.stripe_product_id, p.name])),
    offers,
    paidCounts,
    nowMs,
  });

  const coverage: PaymentCoverage = {
    matchedCents: personPayments.reduce((sum, p) => sum + p.netCents, 0),
    unmatchedCents,
    unmatchedCustomers: unmatchedCustomers.size,
    ...kajabiCoverage(purchaseRows, payments, nowMs),
  };

  // The paused memberships with neither a hiatus nor a program, with what the Hub knows of each person.
  const memberOfLinkedCustomer = new Map(inputs.members.flatMap((m) => (m.stripeCustomerId ? [[m.stripeCustomerId, m] as const] : [])));
  const timelineOf = new Map(people.map((p) => [p.memberId, p]));
  const lastEnd = (dates: (string | null)[]) => dates.filter((d): d is string => !!d).sort().at(-1) ?? null;
  const pausedReview: PausedReviewRow[] = now.pausedWithoutHiatusOrProgram.map((p) => {
    const member = memberOfLinkedCustomer.get(p.customerId);
    const timeline = member ? timelineOf.get(member.id) : undefined;
    return {
      memberId: member?.id ?? null,
      name: member ? getMemberDisplayName({ name: member.name, display_name: member.displayName }) : "No member linked",
      monthlyCents: p.monthlyCents,
      cover: p.cover,
      state: timeline ? stateAt(stretchesOf(timeline.segments), nowMs) : "gone",
      lastHiatusEnd: member ? lastEnd(inputs.hiatuses.filter((h) => h.member_id === member.id).map((h) => h.end_date)) : null,
      lastProgramEnd: member ? lastEnd(inputs.programWindows.filter((w) => w.memberId === member.id).map((w) => w.expiresAt)) : null,
      directStripe: !!member && inputs.overrides.some((o) => o.member_id === member.id && o.override_type === "direct_stripe" && (!o.expires_at || Date.parse(o.expires_at) > nowMs)),
    };
  });

  const named = new Set(movement.months.flatMap((m) => [...m.departures, ...m.returns].map((e) => e.memberId)));
  const names: Record<string, string> = {};
  for (const id of named) {
    const member = memberById.get(id);
    if (member) names[id] = getMemberDisplayName({ name: member.name, display_name: member.displayName });
  }
  return {
    now,
    inProgramNow: [...inProgram].filter((id) => !memberById.get(id)?.staffRole).length,
    movement,
    memberChurn,
    dollarChurn,
    pausedReview,
    paymentPlans,
    retention,
    coverage,
    names,
  };
}

/** Whether each priced Kajabi one-time purchase of the last 24 months has its Stripe payment. */
function kajabiCoverage(
  purchaseRows: Awaited<ReturnType<Repos["billing"]["kajabiPurchaseRows"]>>,
  payments: readonly StripePayment[],
  nowMs: number
): Pick<PaymentCoverage, "kajabiOneTime" | "kajabiOneTimeInStripe"> {
  const coverageFrom = nowMs - COVERAGE_MONTHS * 30.44 * 24 * 60 * 60 * 1000;
  const oneTime = purchaseRows.flatMap((p) => {
    const attributes = (p.data as { attributes?: { payment_type?: unknown } } | null)?.attributes;
    if (attributes?.payment_type !== "single" || !p.kajabi_offer_id || !p.created_at_kajabi || Date.parse(p.created_at_kajabi) < coverageFrom) return [];
    return [{ offerId: p.kajabi_offer_id, createdAt: p.created_at_kajabi, amountCents: p.amount_in_cents ?? 0 }];
  });
  const kajabi = kajabiPurchasesInStripe(oneTime, payments.map((p) => ({ offerId: kajabiOfferIdOf({ metadata: p.metadata }), at: p.created_at_stripe })));
  return { kajabiOneTime: kajabi.total, kajabiOneTimeInStripe: kajabi.inStripe };
}
