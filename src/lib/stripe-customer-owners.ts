import { buildAliasMap, resolveEmail } from "@/lib/email-aliases";

/**
 * Which member each Stripe customer's payments belong to: the member linked to the customer
 * (`members.stripe_customer_id`), else the member whose email, through the email aliases, is the customer's (a
 * retreat bought under a second Stripe customer). One matcher for every place that counts payments per member:
 * Revenue & Churn (`src/lib/revenue-metrics-loader.ts`) and the Unmatched Stripe Customers page
 * (`src/lib/unmatched-stripe-customers.ts`), so an email alias added on that page counts on the revenue page at once.
 * Returns Stripe customer id → member id; a customer matching nobody is absent.
 */
export function matchStripeCustomersToMembers(input: {
  members: readonly { id: string; email: string | null; stripeCustomerId: string | null }[];
  emailAliases: readonly { alias_email: string; canonical_email: string }[];
  stripeCustomers: readonly { stripe_customer_id: string; email: string | null }[];
}): Map<string, string> {
  const aliasMap = buildAliasMap([...input.emailAliases]);
  const memberByCustomer = new Map(input.members.flatMap((m) => (m.stripeCustomerId ? [[m.stripeCustomerId, m.id] as const] : [])));
  const memberByEmail = new Map(input.members.flatMap((m) => (m.email ? [[resolveEmail(m.email, aliasMap), m.id] as const] : [])));
  for (const c of input.stripeCustomers) {
    if (!memberByCustomer.has(c.stripe_customer_id) && c.email) {
      const id = memberByEmail.get(resolveEmail(c.email, aliasMap));
      if (id) memberByCustomer.set(c.stripe_customer_id, id);
    }
  }
  return memberByCustomer;
}
