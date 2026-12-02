import type { Repos } from "@/lib/data/repos";
import { buildAliasMap, resolveEmail } from "@/lib/email-aliases";
import type { MatcherDecision } from "@/lib/stripe-customer-decisions";

/**
 * Which member each Stripe customer's payments belong to: the member linked to the customer
 * (`members.stripe_customer_id`), else the member whose email, through the email aliases, is the customer's (a
 * retreat bought under a second Stripe customer). One matcher for every place that counts payments per member:
 * Revenue & Churn (`src/lib/revenue-metrics-loader.ts`) and the Unmatched Stripe Customers page
 * (`src/lib/unmatched-stripe-customers.ts`), and billing reconciliation through `ownersOfStripeCustomers`, so an email alias added on that page counts everywhere at once.
 *
 * Staff decisions come first (`stripe_customer_decisions`): a customer staff said belongs to a member (one with no
 * email, or one a member pays under besides their own) is that member's whatever the link or the email says. A customer
 * staff said is not a member owns nothing, so it is absent here like any customer matching nobody; `notMemberCustomerIds`
 * is how the callers that list unmatched customers leave it out.
 * Returns Stripe customer id → member id; a customer matching nobody is absent.
 */
export function matchStripeCustomersToMembers(input: {
  members: readonly { id: string; email: string | null; stripeCustomerId: string | null }[];
  emailAliases: readonly { alias_email: string; canonical_email: string }[];
  stripeCustomers: readonly { stripe_customer_id: string; email: string | null }[];
  decisions?: readonly MatcherDecision[];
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
  for (const d of input.decisions ?? []) if (d.kind === "member" && d.memberId) memberByCustomer.set(d.stripeCustomerId, d.memberId);
  return memberByCustomer;
}

/** The Stripe customers staff said are not members: settled, so they are not "unmatched" and not counted as a gap. */
export function notMemberCustomerIds(decisions: readonly MatcherDecision[] | undefined): Set<string> {
  return new Set((decisions ?? []).filter((d) => d.kind === "not_member").map((d) => d.stripeCustomerId));
}

/**
 * `matchStripeCustomersToMembers` for a few customers, reading only what it needs: the members linked to them, the
 * customers' emails, the active email aliases, the members with those emails and the staff decisions. Returns only the customers asked
 * about; one that matches nobody (not imported, no email, an email no member has) is absent. Billing reconciliation
 * uses it so a payment counts only for the member whose customer made it (`src/lib/billing-reconciliation-loader.ts`).
 */
export async function ownersOfStripeCustomers(
  repos: Pick<Repos, "aliases" | "billing" | "members" | "stripeCustomerDecisions">,
  customerIds: string[]
): Promise<Map<string, string>> {
  const ids = [...new Set(customerIds.filter((c) => !!c))];
  if (ids.length === 0) return new Map();
  const wanted = new Set(ids);
  const [linked, stripeCustomers, emailAliases, allDecisions] = await Promise.all([
    repos.members.byStripeCustomerIds(ids),
    repos.billing.stripeCustomers({ ids }),
    repos.aliases.emailAliases({ activeOnly: true }),
    repos.stripeCustomerDecisions.all(),
  ]);
  const decisions = allDecisions.filter((d) => wanted.has(d.stripeCustomerId));
  const aliasMap = buildAliasMap(emailAliases);
  const emails = [...new Set(stripeCustomers.flatMap((c) => (c.email ? [resolveEmail(c.email, aliasMap)] : [])))];
  const byEmail = emails.length > 0 ? await repos.members.byEmails(emails) : [];
  const owners = matchStripeCustomersToMembers({ members: [...linked, ...byEmail], emailAliases, stripeCustomers, decisions });
  return new Map(ids.flatMap((id) => (owners.has(id) ? [[id, owners.get(id) as string] as const] : [])));
}
