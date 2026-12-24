import type { MatcherDecision } from "@/lib/stripe-customer-decisions";
import { matchStripeCustomersToMembers, notMemberCustomerIds } from "@/lib/stripe-customer-owners";

export interface StripeOrphan {
  stripe_customer_id: string;
  email: string | null;
  name: string | null;
  created_at: string | null;
}

/**
 * The Stripe Orphans check: customers with an active membership subscription that no member owns. "Owns" is the one
 * matcher the Revenue page and `/admin/hygiene/unmatched-stripe` use (`matchStripeCustomersToMembers`: staff decision,
 * linked `members.stripe_customer_id`, then email through the aliases), and a customer staff set aside as not a member
 * is settled, so the check can't disagree with them about who owns a customer. One row per customer, however many
 * subscriptions it has (`created_at` is the earliest); `subscriptions` are the membership ones, already filtered.
 */
export function findStripeOrphans(input: {
  members: readonly { id: string; email: string | null; stripeCustomerId: string | null }[];
  emailAliases: readonly { alias_email: string; canonical_email: string }[];
  stripeCustomers: readonly { stripe_customer_id: string; email: string | null; data?: { name?: string | null } | null }[];
  subscriptions: readonly { stripe_customer_id: string; created_at_stripe?: string | null }[];
  decisions?: readonly MatcherDecision[];
}): StripeOrphan[] {
  const owners = matchStripeCustomersToMembers(input);
  const setAside = notMemberCustomerIds(input.decisions);
  const customerById = new Map(input.stripeCustomers.map((c) => [c.stripe_customer_id, c]));
  const orphans = new Map<string, StripeOrphan>();
  for (const sub of input.subscriptions) {
    const id = sub.stripe_customer_id;
    const customer = customerById.get(id);
    if (!customer || owners.has(id) || setAside.has(id)) continue;
    const createdAt = sub.created_at_stripe ?? null;
    const known = orphans.get(id);
    if (known) {
      if (createdAt && (!known.created_at || createdAt < known.created_at)) known.created_at = createdAt;
      continue;
    }
    orphans.set(id, { stripe_customer_id: id, email: customer.email ?? null, name: customer.data?.name ?? null, created_at: createdAt });
  }
  return [...orphans.values()];
}
