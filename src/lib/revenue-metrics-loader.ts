import { clock } from "@/lib/clock";
import type { Repos } from "@/lib/data/repos";
import { MEMBERSHIP_PRODUCT_NAMES } from "@/lib/membership";
import { getMemberDisplayName } from "@/lib/member-display-name";
import { computeRevenueMetrics, toRevenueSubscription, type RevenueMetrics, type RevenueSubscription } from "@/lib/revenue-metrics";

/** Who a Stripe customer is: the member linked to it (by `members.stripe_customer_id`, as the billing reconciliation matches), or the name Stripe has. */
export interface RevenuePerson {
  memberId: string | null;
  name: string;
}

export interface RevenueInsight extends RevenueMetrics {
  /** The people who left in the months shown, by Stripe customer id. */
  people: Record<string, RevenuePerson>;
}

/**
 * Reads the Stripe subscriptions and the membership invoices (status and amount only) and computes the revenue
 * page's figures. Payment data is service role only: call with service repositories after the permission check
 * (`analytics.revenue.read`).
 */
export async function loadRevenueInsight(repos: Pick<Repos, "billing" | "members">): Promise<RevenueInsight> {
  const nowMs = clock.now();
  const [products, subscriptionRows] = await Promise.all([
    repos.billing.stripeProductsByName([...MEMBERSHIP_PRODUCT_NAMES]),
    repos.billing.stripeSubscriptionRows(),
  ]);
  const membershipProductIds = new Set(products.map((p) => p.stripe_product_id));
  const invoices = membershipProductIds.size > 0 ? await repos.billing.stripeInvoiceOutcomesForProducts([...membershipProductIds]) : [];
  const subscriptions = subscriptionRows.map((row) => toRevenueSubscription(row, membershipProductIds, nowMs)).filter((s): s is RevenueSubscription => s !== null);
  const metrics = computeRevenueMetrics({
    subscriptions,
    invoices: invoices.flatMap((i) => (i.stripe_subscription_id ? [{ subscriptionId: i.stripe_subscription_id, status: i.status, amountPaidCents: i.amount_paid, createdAt: i.created_at_stripe }] : [])),
    nowMs,
  });

  const customerIds = [...new Set(metrics.months.flatMap((m) => m.departures.map((d) => d.customerId)))];
  const [members, customers] = customerIds.length > 0 ? await Promise.all([repos.members.byStripeCustomerIds(customerIds), repos.billing.stripeCustomers({ ids: customerIds })]) : [[], []];
  const people: Record<string, RevenuePerson> = {};
  for (const customer of customers) people[customer.stripe_customer_id] = { memberId: null, name: customer.name?.trim() || "Unnamed Stripe customer" };
  for (const member of members) {
    if (member.stripeCustomerId) people[member.stripeCustomerId] = { memberId: member.id, name: getMemberDisplayName({ name: member.name, display_name: member.displayName }) };
  }
  for (const id of customerIds) people[id] ??= { memberId: null, name: "Unknown Stripe customer" };
  return { ...metrics, people };
}
