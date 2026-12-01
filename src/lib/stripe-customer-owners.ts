import type { Repos } from "@/lib/data/repos";
import { buildAliasMap, resolveEmail } from "@/lib/email-aliases";

/**
 * Which member each Stripe customer's payments belong to: the member linked to the customer
 * (`members.stripe_customer_id`), else the member whose email, through the email aliases, is the customer's (a
 * retreat bought under a second Stripe customer). One matcher for every place that counts payments per member:
 * Revenue & Churn (`src/lib/revenue-metrics-loader.ts`) and the Unmatched Stripe Customers page
 * (`src/lib/unmatched-stripe-customers.ts`), and billing reconciliation through `ownersOfStripeCustomers`, so an email alias added on that page counts everywhere at once.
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

/**
 * `matchStripeCustomersToMembers` for a few customers, reading only what it needs: the members linked to them, the
 * customers' emails, the active email aliases and the members with those emails. Returns only the customers asked
 * about; one that matches nobody (not imported, no email, an email no member has) is absent. Billing reconciliation
 * uses it so a payment counts only for the member whose customer made it (`src/lib/billing-reconciliation-loader.ts`).
 */
export async function ownersOfStripeCustomers(repos: Pick<Repos, "aliases" | "billing" | "members">, customerIds: string[]): Promise<Map<string, string>> {
  const ids = [...new Set(customerIds.filter((c) => !!c))];
  if (ids.length === 0) return new Map();
  const [linked, stripeCustomers, emailAliases] = await Promise.all([
    repos.members.byStripeCustomerIds(ids),
    repos.billing.stripeCustomers({ ids }),
    repos.aliases.emailAliases({ activeOnly: true }),
  ]);
  const aliasMap = buildAliasMap(emailAliases);
  const emails = [...new Set(stripeCustomers.flatMap((c) => (c.email ? [resolveEmail(c.email, aliasMap)] : [])))];
  const byEmail = emails.length > 0 ? await repos.members.byEmails(emails) : [];
  const owners = matchStripeCustomersToMembers({ members: [...linked, ...byEmail], emailAliases, stripeCustomers });
  return new Map(ids.flatMap((id) => (owners.has(id) ? [[id, owners.get(id) as string] as const] : [])));
}
