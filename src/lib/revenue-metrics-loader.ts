import { clock } from "@/lib/clock";
import type { Repos } from "@/lib/data/repos";
import { buildAliasMap, resolveEmail } from "@/lib/email-aliases";
import { kajabiOfferIdOf } from "@/lib/kajabi-charge-metadata";
import { MEMBERSHIP_PRODUCT_NAMES } from "@/lib/membership";
import { getMemberDisplayName } from "@/lib/member-display-name";
import { computeMembershipMovement, easternDayStart, type MembershipMovement } from "@/lib/membership-movement";
import { buildMemberTimelines, loadTimelineInputs } from "@/lib/membership-timelines-batch";
import { computeRevenueNow, toRevenueSubscription, type RevenueNow } from "@/lib/revenue-metrics";
import { computeRevenueRetention, kajabiPurchasesInStripe, type PaymentCoverage, type PersonPayment, type RevenueRetention } from "@/lib/revenue-retention";

export interface RevenueInsight {
  now: RevenueNow;
  /** Members a program that includes membership covers today (staff left out), whatever Stripe says. */
  inProgramNow: number;
  movement: MembershipMovement;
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

/**
 * Reads what the Revenue & Churn page shows, in one batch: the Stripe subscriptions (for now), every member's
 * membership timeline inputs (for the months), the succeeded Stripe payments with their customers (for revenue), and
 * the Kajabi purchases (to check payments are in Stripe). Payment data is service role only: call with service
 * repositories after the permission check (`analytics.revenue.read`).
 */
export async function loadRevenueInsight(repos: Pick<Repos, "aliases" | "billing" | "members" | "memberStatus" | "programs">): Promise<RevenueInsight> {
  const nowMs = clock.now();
  const [products, subscriptionRows, inputs, payments, stripeCustomers, purchaseRows] = await Promise.all([
    repos.billing.stripeProductsByName([...MEMBERSHIP_PRODUCT_NAMES]),
    repos.billing.stripeSubscriptionRows(),
    loadTimelineInputs(repos),
    repos.billing.succeededStripePayments(),
    repos.billing.stripeCustomers(),
    repos.billing.kajabiPurchaseRows(),
  ]);
  const membershipProductIds = new Set(products.map((p) => p.stripe_product_id));
  const memberById = new Map(inputs.members.map((m) => [m.id, m]));

  const inProgram = new Set(inputs.programWindows.filter((w) => covers(w, nowMs)).map((w) => w.memberId));
  const onHiatus = inputs.hiatuses.filter((h) => covers({ startsAt: h.start_date, expiresAt: h.end_date }, nowMs)).map((h) => h.member_id);
  const customersOf = (ids: Iterable<string>) => new Set([...ids].flatMap((id) => memberById.get(id)?.stripeCustomerId ?? []));
  const now = computeRevenueNow(
    subscriptionRows.map((row) => toRevenueSubscription(row, membershipProductIds, nowMs)),
    { onHiatusNow: customersOf(onHiatus), inProgramNow: customersOf(inProgram) }
  );

  const people = buildMemberTimelines(inputs);
  const movement = computeMembershipMovement({ people, nowMs });

  // Payments to people: the member linked to the Stripe customer, else the member whose email (through the aliases) is the customer's.
  const aliasMap = buildAliasMap(inputs.emailAliases);
  const memberByCustomer = new Map(inputs.members.flatMap((m) => (m.stripeCustomerId ? [[m.stripeCustomerId, m.id] as const] : [])));
  const memberByEmail = new Map(inputs.members.map((m) => [resolveEmail(m.email, aliasMap), m.id]));
  for (const c of stripeCustomers) {
    if (!memberByCustomer.has(c.stripe_customer_id) && c.email) {
      const id = memberByEmail.get(resolveEmail(c.email, aliasMap));
      if (id) memberByCustomer.set(c.stripe_customer_id, id);
    }
  }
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

  const coverageFrom = nowMs - COVERAGE_MONTHS * 30.44 * 24 * 60 * 60 * 1000;
  const oneTime = purchaseRows.flatMap((p) => {
    const attributes = (p.data as { attributes?: { payment_type?: unknown } } | null)?.attributes;
    if (attributes?.payment_type !== "single" || !p.kajabi_offer_id || !p.created_at_kajabi || Date.parse(p.created_at_kajabi) < coverageFrom) return [];
    return [{ offerId: p.kajabi_offer_id, createdAt: p.created_at_kajabi, amountCents: p.amount_in_cents ?? 0 }];
  });
  const kajabi = kajabiPurchasesInStripe(oneTime, payments.map((p) => ({ offerId: kajabiOfferIdOf({ metadata: p.metadata }), at: p.created_at_stripe })));
  const coverage: PaymentCoverage = {
    matchedCents: personPayments.reduce((sum, p) => sum + p.netCents, 0),
    unmatchedCents,
    unmatchedCustomers: unmatchedCustomers.size,
    kajabiOneTime: kajabi.total,
    kajabiOneTimeInStripe: kajabi.inStripe,
  };

  const named = new Set(movement.months.flatMap((m) => [...m.departures, ...m.returns].map((e) => e.memberId)));
  const names: Record<string, string> = {};
  for (const id of named) {
    const member = memberById.get(id);
    if (member) names[id] = getMemberDisplayName({ name: member.name, display_name: member.displayName });
  }
  return { now, inProgramNow: [...inProgram].filter((id) => !memberById.get(id)?.staffRole).length, movement, retention, coverage, names };
}
