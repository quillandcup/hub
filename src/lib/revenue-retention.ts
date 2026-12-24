/**
 * Revenue from what people actually paid (Stripe charges that succeeded, less what was refunded, every product:
 * membership, courses, programs, retreats), set against the membership timeline: net revenue retention, lifetime
 * value by the year people joined, and an estimated lifetime value. Pure: the loader matches payments to members
 * (`src/lib/revenue-metrics-loader.ts`). Architecture notes: docs/architecture/REVENUE_INSIGHT.md.
 */
import { easternMonth, monthStartMs, shiftMonth, stretchesOf, type PersonTimeline, type TrailingChurn } from "@/lib/membership-movement";

/** One payment of a person: what was paid less what was refunded, counted when it was paid. */
export interface PersonPayment {
  memberId: string;
  netCents: number;
  /** ISO instant. */
  at: string;
}

export interface NetRevenueRetention {
  /** People who were members (active or on hiatus) at the start of the last 12 complete months. */
  cohort: number;
  /** What they paid in the last 12 complete months, and in the 12 before. */
  lastYearCents: number;
  priorYearCents: number;
  /** lastYear / priorYear, or null when they paid nothing the year before. */
  rate: number | null;
  /** The first month of the last 12 (`YYYY-MM`). */
  since: string;
}

export interface JoinCohort {
  /** The Eastern year of their first membership. */
  year: number;
  people: number;
  /** Still members today (active or on hiatus): their total is still growing. */
  stillMembers: number;
  totalCents: number;
  /** totalCents / people. */
  averageCents: number;
  /** This year or last: too early for a lifetime figure. */
  recent: boolean;
}

export interface EstimatedLifetimeValue {
  /** What an active member brings in a month: last 12 months' payments of members over 12, over the average active. */
  monthlyRevenuePerActiveCents: number | null;
  /** The trailing churn spread over a month. */
  monthlyChurn: number | null;
  /** monthlyRevenuePerActive / monthlyChurn, or null when either is unknown or nobody left. */
  estimateCents: number | null;
}

export interface RevenueRetention {
  nrr: NetRevenueRetention;
  cohorts: JoinCohort[];
  estimate: EstimatedLifetimeValue;
}

/** Net revenue retention, lifetime value per join year (newest first), and the estimate. Staff are left out. */
export function computeRevenueRetention(input: {
  people: readonly PersonTimeline[];
  payments: readonly PersonPayment[];
  trailing: TrailingChurn;
  nowMs: number;
}): RevenueRetention {
  const { nowMs, trailing } = input;
  const people = input.people.filter((p) => !p.staff).map((p) => ({ memberId: p.memberId, stretches: stretchesOf(p.segments) }));
  const isMemberAt = (stretches: ReturnType<typeof stretchesOf>, at: number) => stretches.some((s) => s.start <= at && (s.end === null || s.end > at));
  const paymentsOf = new Map<string, PersonPayment[]>();
  for (const p of input.payments) paymentsOf.set(p.memberId, [...(paymentsOf.get(p.memberId) ?? []), p]);
  const paidBetween = (memberId: string, from: number, to: number) =>
    (paymentsOf.get(memberId) ?? []).filter((p) => Date.parse(p.at) >= from && Date.parse(p.at) < to).reduce((sum, p) => sum + p.netCents, 0);

  // Net revenue retention over complete Eastern months.
  const current = easternMonth(nowMs);
  const since = shiftMonth(current, 12);
  const lastStart = monthStartMs(since);
  const priorStart = monthStartMs(shiftMonth(current, 24));
  const end = monthStartMs(current);
  const cohort = people.filter((p) => isMemberAt(p.stretches, lastStart));
  const lastYearCents = cohort.reduce((sum, p) => sum + paidBetween(p.memberId, lastStart, end), 0);
  const priorYearCents = cohort.reduce((sum, p) => sum + paidBetween(p.memberId, priorStart, lastStart), 0);

  // Lifetime value by the year of the first membership.
  const byYear = new Map<number, JoinCohort>();
  for (const p of people) {
    const first = p.stretches[0];
    if (!first || first.start > nowMs) continue;
    const year = Number(easternMonth(first.start).slice(0, 4));
    const entry = byYear.get(year) ?? { year, people: 0, stillMembers: 0, totalCents: 0, averageCents: 0, recent: year >= Number(current.slice(0, 4)) - 1 };
    entry.people += 1;
    if (isMemberAt(p.stretches, nowMs)) entry.stillMembers += 1;
    entry.totalCents += paidBetween(p.memberId, -Infinity, Infinity);
    byYear.set(year, entry);
  }
  const cohorts = [...byYear.values()].sort((a, b) => b.year - a.year).map((c) => ({ ...c, averageCents: Math.round(c.totalCents / c.people) }));

  // Estimate: what an active member brings in a month, over the share who leave in a month.
  const memberIds = new Set(people.map((p) => p.memberId));
  const lastYearAll = input.payments.filter((p) => memberIds.has(p.memberId) && Date.parse(p.at) >= lastStart && Date.parse(p.at) < end).reduce((sum, p) => sum + p.netCents, 0);
  const monthlyRevenuePerActiveCents = trailing.averageActive > 0 ? lastYearAll / 12 / trailing.averageActive : null;
  const monthlyChurn = trailing.rate === null ? null : trailing.rate / 12;
  const estimateCents = monthlyRevenuePerActiveCents !== null && monthlyChurn ? Math.round(monthlyRevenuePerActiveCents / monthlyChurn) : null;

  return {
    nrr: { cohort: cohort.length, lastYearCents, priorYearCents, rate: priorYearCents > 0 ? lastYearCents / priorYearCents : null, since },
    cohorts,
    estimate: { monthlyRevenuePerActiveCents: monthlyRevenuePerActiveCents === null ? null : Math.round(monthlyRevenuePerActiveCents), monthlyChurn, estimateCents },
  };
}

/** What a Stripe customer's payments are matched to: a member, or nobody the Hub knows. */
export interface PaymentCoverage {
  /** Payments (net) matched to a member, and not. */
  matchedCents: number;
  unmatchedCents: number;
  unmatchedCustomers: number;
  /** Payments of the Stripe customers staff set aside as not members (a test purchase, a one-off buyer): settled, neither matched nor a gap. */
  notMemberCents: number;
  notMemberCustomers: number;
  /** Kajabi one-time purchases with a price (the last 24 months), and how many have a Stripe payment for their offer within a day. */
  kajabiOneTime: number;
  kajabiOneTimeInStripe: number;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Whether money is missing from Stripe: Kajabi records each one-time purchase with its price, and when Kajabi takes
 * the payment through Stripe the charge carries the offer's id. A purchase with a price and no such charge was paid
 * some other way (or not at all).
 */
export function kajabiPurchasesInStripe(
  purchases: readonly { offerId: string; createdAt: string; amountCents: number }[],
  charges: readonly { offerId: string | null; at: string }[]
): { total: number; inStripe: number } {
  const byOffer = new Map<string, number[]>();
  for (const c of charges) if (c.offerId) byOffer.set(c.offerId, [...(byOffer.get(c.offerId) ?? []), Date.parse(c.at)]);
  const priced = purchases.filter((p) => p.amountCents > 0);
  const inStripe = priced.filter((p) => (byOffer.get(p.offerId) ?? []).some((at) => Math.abs(at - Date.parse(p.createdAt)) < DAY_MS)).length;
  return { total: priced.length, inStripe };
}

/** Cash collected in one Eastern month: succeeded charges, every product, less refunds. */
export interface CashMonth {
  /** `YYYY-MM`. */
  month: string;
  partial: boolean;
  cents: number;
}

/**
 * Cash collected per Eastern month, the current month (to date) first, then the `count - 1` complete months before
 * it: every succeeded Stripe charge less what was refunded, all products and customers (matched to a member or not),
 * at the time of the charge. The basis the books are kept on, to reconcile with them.
 */
export function cashCollectedByMonth(payments: readonly { netCents: number; at: string }[], nowMs: number, count = 13): CashMonth[] {
  const current = easternMonth(nowMs);
  const months: CashMonth[] = Array.from({ length: count }, (_, i) => ({ month: shiftMonth(current, i), partial: i === 0, cents: 0 }));
  const byMonth = new Map(months.map((m) => [m.month, m]));
  for (const p of payments) {
    const row = byMonth.get(easternMonth(p.at));
    if (row) row.cents += p.netCents;
  }
  return months;
}
