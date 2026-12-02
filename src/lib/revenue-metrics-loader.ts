import { clock } from "@/lib/clock";
import { ORG_TIMEZONE } from "@/lib/config";
import type { Repos } from "@/lib/data/repos";
import type { StripeInvoiceRow, StripePayment, StripeSubscriptionRow } from "@/lib/data/billing";
import { toPlanInvoice, type PlanInvoice } from "@/lib/payment-plan-standing";
import type { MembershipWindow } from "@/lib/data/programs";
import { kajabiOfferIdOf } from "@/lib/kajabi-charge-metadata";
import { MEMBERSHIP_PRODUCT_NAMES } from "@/lib/membership";
import { getMemberDisplayName } from "@/lib/member-display-name";
import { computeMembershipMovement, easternDayStart, GAP_GRACE_DAYS, type MembershipMovement } from "@/lib/membership-movement";
import { buildMemberTimelines, loadTimelineInputs } from "@/lib/membership-timelines-batch";
import { AVERAGE_MONTH_MS, computeDollarChurn, computeMemberChurn, type DollarChurn, type MemberChurn, type MemberChurnMonth, type PaidPeriod, type ProgramCohortValue, type RecurringSources } from "@/lib/recurring-revenue";
import {
  computeRevenueNow,
  intervalMonthsOf,
  monthlyAmountCents,
  isRunningPaymentPlan,
  planInstalments,
  productIdsOf,
  runningPaymentPlans,
  summarizePaymentPlans,
  toRevenueSubscription,
  type PauseCover,
  type PaymentPlan,
  type PaymentPlanSummary,
  type RevenueNow,
} from "@/lib/revenue-metrics";
import { matchStripeCustomersToMembers, notMemberCustomerIds } from "@/lib/stripe-customer-owners";
import { cashCollectedByMonth, computeRevenueRetention, kajabiPurchasesInStripe, type CashMonth, type PaymentCoverage, type PersonPayment, type RevenueRetention } from "@/lib/revenue-retention";

export interface RevenueInsight {
  now: RevenueNow;
  /** Members a program that includes membership covers today (staff left out), whatever Stripe says. */
  inProgramNow: number;
  movement: MembershipMovement;
  /** Gross and net member churn, per month and over the last 12 complete months. */
  memberChurn: { months: MemberChurnMonth[]; trailing: MemberChurn & { from: string; to: string } };
  /** Gross and net dollar churn on monthly recurring value (spread over the service period, not cash). */
  dollarChurn: DollarChurn;
  /** Program payment plans valued at what was paid, because their number of instalments is unknown. */
  unknownPlanTotals: number;
  /** Cash collected per Eastern month (all charges less refunds), the current month first: the books' basis. */
  cashByMonth: CashMonth[];
  /** Running retreat, course and program payment plans, in total and by the month they end (each plan is on the billing reconciliation's Payment plans tab). */
  paymentPlans: PaymentPlanSummary;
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

/**
 * What one program purchase is worth over its cohort. Paid in full: what was charged. A payment plan: its full price,
 * the plan's price per instalment (as Stripe lists it) times its number of instalments (`planInstalments`), whether or
 * not every instalment has been paid yet; a missed one is money owed, not less value. Refunds come off, and it is never
 * less than what was actually paid. A plan whose number of instalments can't be known (or whose subscription isn't
 * imported) is worth what has been paid so far, and `known` is false.
 */
export function purchaseValueCents(
  purchase: { at: number; netCents: number; refundedCents: number; subscriptionId: string | null },
  plan: { data: StripeSubscriptionRow["data"]; priceDescription: unknown } | undefined,
  nowMs: number
): { cents: number; known: boolean } {
  if (!purchase.subscriptionId) return { cents: purchase.netCents, known: true };
  if (!plan) return { cents: purchase.netCents, known: false };
  const startSeconds = (plan.data as { start_date?: unknown } | null)?.start_date;
  const startMs = typeof startSeconds === "number" ? startSeconds * 1000 : purchase.at;
  const instalments = planInstalments(plan.data, plan.priceDescription, startMs);
  if (instalments === null) return { cents: purchase.netCents, known: false };
  const instalmentCents = Math.round(monthlyAmountCents(plan.data, nowMs) * intervalMonthsOf(plan.data));
  return { cents: Math.max(instalmentCents * instalments - purchase.refundedCents, purchase.netCents), known: true };
}

/**
 * Each person's recurring value sources, from rows already read (see `src/lib/recurring-revenue.ts` for how they are
 * valued), and how many program payment plans had no known number of instalments (valued at what was paid). Membership:
 * each succeeded charge of a membership subscription (through its invoice) counts the subscription's monthly price from
 * the charge until the interval it paid for ends, plus a grace. Programs that include membership: each purchase of the
 * program's Kajabi offers (on the charge, or on the subscription it billed) at its full price (`purchaseValueCents`);
 * one purchase (a one-time charge, or every charge of one payment plan) goes to her earliest cohort of that program
 * still running when the purchase began, else her latest.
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
  /** Kajabi offers' price descriptions by offer id ("6 monthly payments of ..."), for a plan's number of instalments. */
  priceDescriptionByOffer: ReadonlyMap<string, unknown>;
  nowMs: number;
}): { sources: Map<string, RecurringSources>; unknownPlanTotals: number } {
  const subscriptionById = new Map(input.subscriptions.map((s) => [s.stripe_subscription_id, s]));
  const membershipSubs = new Set(input.subscriptions.filter((s) => productIdsOf(s.data).some((id) => input.membershipProductIds.has(id))).map((s) => s.stripe_subscription_id));
  const programOfOffer = new Map<string, string>();
  for (const w of input.windows) for (const name of w.kajabiOfferNames) for (const id of input.offerIdsByName.get(name) ?? []) programOfOffer.set(id, w.programId);

  const paidPeriods = new Map<string, PaidPeriod[]>();
  // Program purchases per member and program: purchase key → { first charge, net paid, refunded, plan and offer }.
  type Purchase = { at: number; netCents: number; refundedCents: number; subscriptionId: string | null; offerId: string };
  const purchases = new Map<string, Map<string, Purchase>>();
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
      list.push({ subscriptionId, start: at, end: at + intervalMonthsOf(subscription.data) * AVERAGE_MONTH_MS + PAYMENT_GRACE_MS, monthlyCents: monthlyAmountCents(subscription.data, input.nowMs) });
      paidPeriods.set(memberId, list);
      continue;
    }
    const offerId = kajabiOfferIdOf({ metadata: p.metadata }) ?? (subscription ? kajabiOfferIdOf(subscription.data) : null);
    const programId = offerId ? programOfOffer.get(offerId) : undefined;
    if (!offerId || !programId) continue;
    const key = `${memberId}\u0000${programId}`;
    const byPurchase = purchases.get(key) ?? new Map<string, Purchase>();
    const purchaseKey = subscriptionId ?? p.stripe_charge_id;
    const entry = byPurchase.get(purchaseKey) ?? { at, netCents: 0, refundedCents: 0, subscriptionId: subscriptionId ?? null, offerId };
    entry.at = Math.min(entry.at, at);
    entry.netCents += net;
    entry.refundedCents += p.amount_refunded;
    byPurchase.set(purchaseKey, entry);
    purchases.set(key, byPurchase);
  }

  const cohortsOf = new Map<string, (ProgramCohortValue & { programId: string })[]>();
  for (const w of input.windows) {
    const list = cohortsOf.get(w.memberId) ?? [];
    list.push({ programId: w.programId, start: easternDayStart(w.startsAt).getTime(), end: easternDayStart(w.expiresAt).getTime(), valueCents: 0 });
    cohortsOf.set(w.memberId, list);
  }
  let unknownPlanTotals = 0;
  for (const [key, byPurchase] of purchases) {
    const [memberId, programId] = key.split("\u0000");
    const cohorts = (cohortsOf.get(memberId) ?? []).filter((c) => c.programId === programId).sort((a, b) => a.start - b.start);
    if (cohorts.length === 0) continue;
    for (const purchase of byPurchase.values()) {
      const subscription = purchase.subscriptionId ? subscriptionById.get(purchase.subscriptionId) : undefined;
      const plan = subscription ? { data: subscription.data, priceDescription: input.priceDescriptionByOffer.get(purchase.offerId) } : undefined;
      const value = purchaseValueCents(purchase, plan, input.nowMs);
      if (!value.known) unknownPlanTotals++;
      const cohort = cohorts.find((c) => c.end > purchase.at) ?? cohorts[cohorts.length - 1];
      cohort.valueCents += value.cents;
    }
  }

  const sources = new Map<string, RecurringSources>();
  for (const memberId of new Set([...paidPeriods.keys(), ...cohortsOf.keys()])) {
    sources.set(memberId, { paidPeriods: paidPeriods.get(memberId) ?? [], programs: (cohortsOf.get(memberId) ?? []).map(({ start, end, valueCents }) => ({ start, end, valueCents })) });
  }
  return { sources, unknownPlanTotals };
}

/**
 * Reads what the Revenue & Churn page shows, in one batch: the Stripe subscriptions (for now), every member's
 * membership timeline inputs (for the months), the succeeded Stripe payments with their customers and the
 * subscriptions they billed (for revenue), the Kajabi purchases (to check payments are in Stripe), and the comps,
 * sponsored access (to explain paused memberships). Payment data is service role only: call with service
 * repositories after the permission check (`analytics.revenue.read`).
 */
export async function loadRevenueInsight(
  repos: Pick<Repos, "aliases" | "billing" | "billingAcknowledgements" | "members" | "memberStatus" | "programs" | "sponsoredAccess" | "stripeCustomerDecisions">
): Promise<RevenueInsight> {
  const nowMs = clock.now();
  const [productRows, subscriptionRows, inputs, payments, stripeCustomers, purchaseRows, invoiceSubscriptions, acknowledgements, sponsored, decisions] = await Promise.all([
    repos.billing.stripeProductRows(),
    repos.billing.stripeSubscriptionRows(),
    loadTimelineInputs(repos),
    repos.billing.succeededStripePayments(),
    repos.billing.stripeCustomers(),
    repos.billing.kajabiPurchaseRows(),
    repos.billing.stripeInvoiceSubscriptions(),
    repos.billingAcknowledgements.active(),
    repos.sponsoredAccess.all(),
    repos.stripeCustomerDecisions.all(),
  ]);
  const membershipNames = new Set<string>(MEMBERSHIP_PRODUCT_NAMES);
  const membershipProductIds = new Set(productRows.filter((p) => membershipNames.has(p.name)).map((p) => p.stripe_product_id));
  const memberById = new Map(inputs.members.map((m) => [m.id, m]));

  const inProgram = new Set(inputs.programWindows.filter((w) => covers(w, nowMs)).map((w) => w.memberId));
  const onHiatus = inputs.hiatuses.filter((h) => covers({ startsAt: h.start_date, expiresAt: h.end_date }, nowMs)).map((h) => h.member_id);
  const customersOf = (ids: Iterable<string>) => new Set([...ids].flatMap((id) => memberById.get(id)?.stripeCustomerId ?? []));

  // Why a paused membership needs no payment, when the Hub says: a membership comp, or sponsored access.
  const today = dayFormat.format(new Date(nowMs));
  const coverByMember = new Map<string, PauseCover>();
  for (const s of sponsored) {
    if (s.covers === "membership" && (!s.startsOn || s.startsOn <= today) && (!s.endsOn || s.endsOn >= today)) coverByMember.set(s.memberId, "sponsored");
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
  // Staff decisions first: a customer staff linked to a member is that member's; one staff set aside as not a member is settled, not a gap.
  const memberByCustomer = matchStripeCustomersToMembers({ members: inputs.members, emailAliases: inputs.emailAliases, stripeCustomers, decisions });
  const notMembers = notMemberCustomerIds(decisions);
  const personPayments: PersonPayment[] = [];
  let unmatchedCents = 0;
  const unmatchedCustomers = new Set<string>();
  let notMemberCents = 0;
  const notMemberCustomers = new Set<string>();
  for (const p of payments) {
    const netCents = p.amount - p.amount_refunded;
    const memberId = p.stripe_customer_id ? memberByCustomer.get(p.stripe_customer_id) : undefined;
    if (memberId) personPayments.push({ memberId, netCents, at: p.created_at_stripe });
    else if (p.stripe_customer_id && notMembers.has(p.stripe_customer_id)) {
      notMemberCents += netCents;
      notMemberCustomers.add(p.stripe_customer_id);
    } else {
      unmatchedCents += netCents;
      unmatchedCustomers.add(p.stripe_customer_id ?? "none");
    }
  }
  const retention = computeRevenueRetention({ people, payments: personPayments, trailing: movement.trailing, nowMs });

  // Recurring value per person, for dollar churn.
  const subscriptionByInvoice = new Map(invoiceSubscriptions.map((i) => [i.stripe_invoice_id, i.stripe_subscription_id]));
  const offerIdsByName = new Map<string, string[]>();
  for (const o of inputs.allOffers) if (o.name) offerIdsByName.set(o.name, [...(offerIdsByName.get(o.name) ?? []), o.kajabi_offer_id]);
  const priceDescriptionByOffer = new Map(inputs.allOffers.map((o) => [o.kajabi_offer_id, (o.data as { attributes?: { price_description?: unknown } } | null)?.attributes?.price_description]));
  const { sources, unknownPlanTotals } = buildRecurringSources({
    payments,
    memberByCustomer,
    subscriptionByInvoice,
    subscriptions: subscriptionRows,
    membershipProductIds,
    windows: inputs.programWindows,
    offerIdsByName,
    priceDescriptionByOffer,
    nowMs,
  });
  const dollarChurn = computeDollarChurn({ people, sources, nowMs });
  const memberChurn = computeMemberChurn(movement);

  const paymentPlans = summarizePaymentPlans(
    paymentPlansFrom({ subscriptionRows, invoices: await planInvoiceRows(repos, subscriptionRows, membershipProductIds), productRows, offerRows: inputs.allOffers, membershipProductIds, nowMs }),
    ORG_TIMEZONE
  );

  const coverage: PaymentCoverage = {
    matchedCents: personPayments.reduce((sum, p) => sum + p.netCents, 0),
    unmatchedCents,
    unmatchedCustomers: unmatchedCustomers.size,
    notMemberCents,
    notMemberCustomers: notMemberCustomers.size,
    ...kajabiCoverage(purchaseRows, payments, nowMs),
  };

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
    unknownPlanTotals,
    cashByMonth: cashCollectedByMonth(
      payments.map((p) => ({ netCents: p.amount - p.amount_refunded, at: p.created_at_stripe })),
      nowMs
    ),
    paymentPlans,
    retention,
    coverage,
    names,
  };
}

type SubscriptionRows = Awaited<ReturnType<Repos["billing"]["stripeSubscriptionRows"]>>;

/** The invoices of the running payment plans' customers (a handful of customers, so a narrow read). */
async function planInvoiceRows(repos: Pick<Repos, "billing">, subscriptionRows: SubscriptionRows, membershipProductIds: ReadonlySet<string>): Promise<StripeInvoiceRow[]> {
  const customerIds = [...new Set(subscriptionRows.filter((row) => isRunningPaymentPlan(row, membershipProductIds)).map((row) => row.stripe_customer_id))];
  return customerIds.length === 0 ? [] : repos.billing.stripeInvoices({ customerIds });
}

/** The running payment plans from rows already read, each with where it stands (paid up or behind) from its invoices. */
function paymentPlansFrom(input: {
  subscriptionRows: SubscriptionRows;
  invoices: readonly StripeInvoiceRow[];
  productRows: readonly { stripe_product_id: string; name: string }[];
  offerRows: readonly { kajabi_offer_id: string; name: string | null; data: unknown }[];
  membershipProductIds: ReadonlySet<string>;
  nowMs: number;
}): PaymentPlan[] {
  const invoicesBySubscription = new Map<string, PlanInvoice[]>();
  for (const row of input.invoices) {
    if (!row.stripe_subscription_id) continue;
    invoicesBySubscription.set(row.stripe_subscription_id, [...(invoicesBySubscription.get(row.stripe_subscription_id) ?? []), toPlanInvoice(row)]);
  }
  const offers = new Map(
    input.offerRows.map((o) => [o.kajabi_offer_id, { name: o.name, priceDescription: (o.data as { attributes?: { price_description?: unknown } } | null)?.attributes?.price_description }])
  );
  return runningPaymentPlans({
    subscriptions: input.subscriptionRows,
    membershipProductIds: input.membershipProductIds,
    productNames: new Map(input.productRows.map((p) => [p.stripe_product_id, p.name])),
    offers,
    invoicesBySubscription,
    today: dayFormat.format(new Date(input.nowMs)),
    nowMs: input.nowMs,
  });
}

/** A running payment plan and whose it is: the member the Stripe customer belongs to (linked, or by email), or none. */
export interface PaymentPlanRow extends PaymentPlan {
  memberId: string | null;
  memberName: string | null;
}

/**
 * Every running retreat, course and program payment plan with its member, for the billing reconciliation's Payment
 * plans tab. Payment data is service role only: call with service repositories after the permission check
 * (`billing.reconciliation.read`).
 */
export async function loadPaymentPlanRows(repos: Pick<Repos, "aliases" | "billing" | "members" | "stripeCustomerDecisions">): Promise<PaymentPlanRow[]> {
  const nowMs = clock.now();
  const [productRows, subscriptionRows, offerRows, stripeCustomers, members, emailAliases] = await Promise.all([
    repos.billing.stripeProductRows(),
    repos.billing.stripeSubscriptionRows(),
    repos.billing.kajabiOfferRows(),
    repos.billing.stripeCustomers(),
    repos.members.list(),
    repos.aliases.emailAliases(),
  ]);
  const decisions = await repos.stripeCustomerDecisions.all();
  const membershipNames = new Set<string>(MEMBERSHIP_PRODUCT_NAMES);
  const membershipProductIds = new Set(productRows.filter((p) => membershipNames.has(p.name)).map((p) => p.stripe_product_id));
  const invoices = await planInvoiceRows(repos, subscriptionRows, membershipProductIds);
  const plans = paymentPlansFrom({ subscriptionRows, invoices, productRows, offerRows, membershipProductIds, nowMs });
  const memberByCustomer = matchStripeCustomersToMembers({ members, emailAliases, stripeCustomers, decisions });
  const memberById = new Map(members.map((m) => [m.id, m]));
  return plans.map((p) => {
    const memberId = memberByCustomer.get(p.customerId) ?? null;
    const member = memberId ? memberById.get(memberId) : undefined;
    return { ...p, memberId: member ? member.id : null, memberName: member ? getMemberDisplayName({ name: member.name, display_name: member.displayName }) : null };
  });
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
