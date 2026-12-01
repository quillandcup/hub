/**
 * Stripe customers who paid us (or hold a subscription) but match no Hub member, for the data health page
 * `/admin/hygiene/unmatched-stripe`. "Match" is the one matcher the revenue page uses
 * (`matchStripeCustomersToMembers`), so these are exactly the customers whose money Revenue & Churn leaves out.
 * Staff map each one to a member by adding the customer's email as an email alias of the member
 * (`src/app/(admin)/admin/hygiene/unmatched-stripe/actions.ts`). Payment data is service role only: call with
 * service repositories after the permission check.
 */
import type { Repos } from "@/lib/data/repos";
import type { StripePayment, StripeSubscriptionRow } from "@/lib/data/billing";
import type { Member } from "@/lib/data/members";
import { kajabiOfferIdOf } from "@/lib/kajabi-charge-metadata";
import { getMemberDisplayName } from "@/lib/member-display-name";
import { suggestMemberMatches } from "@/lib/member-matching";
import { matchStripeCustomersToMembers } from "@/lib/stripe-customer-owners";

/** A member offered as a likely match, shown by display name. */
export interface SuggestedMember {
  memberId: string;
  displayName: string;
  email: string;
}

export interface UnmatchedStripeCustomer {
  stripeCustomerId: string;
  /** As Stripe has them (the page is staff only). */
  email: string | null;
  name: string | null;
  /** Succeeded charges less what was refunded, in cents. */
  paidCents: number;
  payments: number;
  /** ISO instants of the first and last succeeded charge; null when the customer only has a subscription. */
  firstPaidAt: string | null;
  lastPaidAt: string | null;
  /** Product and Kajabi offer names, alphabetical. */
  bought: string[];
  suggestions: SuggestedMember[];
}

export interface UnmatchedStripeSummary {
  customers: number;
  paidCents: number;
}

/** The customers with a succeeded charge or a subscription whom no member matches, with their payments, most paid first. */
export function findUnmatchedStripeCustomers(input: {
  members: readonly { id: string; email: string | null; stripeCustomerId: string | null }[];
  emailAliases: readonly { alias_email: string; canonical_email: string }[];
  stripeCustomers: readonly { stripe_customer_id: string; email: string | null; name: string | null }[];
  payments: readonly Pick<StripePayment, "stripe_customer_id" | "amount" | "amount_refunded" | "created_at_stripe">[];
  subscriptionCustomerIds: Iterable<string>;
}): Omit<UnmatchedStripeCustomer, "bought" | "suggestions">[] {
  const matched = matchStripeCustomersToMembers(input);
  const customerById = new Map(input.stripeCustomers.map((c) => [c.stripe_customer_id, c]));
  const rows = new Map<string, Omit<UnmatchedStripeCustomer, "bought" | "suggestions">>();
  const rowOf = (id: string) => {
    let row = rows.get(id);
    if (!row) {
      const customer = customerById.get(id);
      row = { stripeCustomerId: id, email: customer?.email ?? null, name: customer?.name ?? null, paidCents: 0, payments: 0, firstPaidAt: null, lastPaidAt: null };
      rows.set(id, row);
    }
    return row;
  };
  for (const p of input.payments) {
    // A charge without a customer can't be mapped to anyone; the revenue page counts it as unmatched money on its own.
    if (!p.stripe_customer_id || matched.has(p.stripe_customer_id)) continue;
    const row = rowOf(p.stripe_customer_id);
    row.paidCents += p.amount - p.amount_refunded;
    row.payments += 1;
    if (!row.firstPaidAt || Date.parse(p.created_at_stripe) < Date.parse(row.firstPaidAt)) row.firstPaidAt = p.created_at_stripe;
    if (!row.lastPaidAt || Date.parse(p.created_at_stripe) > Date.parse(row.lastPaidAt)) row.lastPaidAt = p.created_at_stripe;
  }
  for (const id of input.subscriptionCustomerIds) if (!matched.has(id)) rowOf(id);
  return [...rows.values()].sort((a, b) => b.paidCents - a.paidCents || a.stripeCustomerId.localeCompare(b.stripeCustomerId));
}

/** How many customers are unmatched and what they paid in total: the Data Health card's figure. */
export function summarizeUnmatchedStripeCustomers(rows: readonly Pick<UnmatchedStripeCustomer, "paidCents">[]): UnmatchedStripeSummary {
  return { customers: rows.length, paidCents: rows.reduce((sum, r) => sum + r.paidCents, 0) };
}

/** The Stripe product ids on a subscription's items. */
function subscriptionProductIds(row: Pick<StripeSubscriptionRow, "data">): string[] {
  const data = row.data && typeof row.data === "object" && !Array.isArray(row.data) ? (row.data as { items?: { data?: unknown } }) : null;
  const items = Array.isArray(data?.items?.data) ? (data.items.data as { price?: { product?: unknown } }[]) : [];
  return items.flatMap((i) => (typeof i?.price?.product === "string" ? [i.price.product] : []));
}

type UnmatchedRepos = Pick<Repos, "aliases" | "billing" | "members">;

/** Reads what the page needs and finds the unmatched customers. */
async function loadBase(repos: UnmatchedRepos) {
  const [members, emailAliases, stripeCustomers, payments, subscriptions] = await Promise.all([
    repos.members.list(),
    repos.aliases.emailAliases(),
    repos.billing.stripeCustomers(),
    repos.billing.succeededStripePayments(),
    repos.billing.stripeSubscriptionRows(),
  ]);
  const rows = findUnmatchedStripeCustomers({
    members,
    emailAliases,
    stripeCustomers,
    payments,
    subscriptionCustomerIds: subscriptions.map((s) => s.stripe_customer_id),
  });
  return { rows, members, payments, subscriptions };
}

/** The Data Health card's figure: how many customers and how much money. */
export async function loadUnmatchedStripeSummary(repos: UnmatchedRepos): Promise<UnmatchedStripeSummary> {
  return summarizeUnmatchedStripeCustomers((await loadBase(repos)).rows);
}

/** Every unmatched customer, with what they bought and the members who look like them. */
export async function loadUnmatchedStripeCustomers(repos: UnmatchedRepos): Promise<UnmatchedStripeCustomer[]> {
  const { rows, members, payments, subscriptions } = await loadBase(repos);
  if (rows.length === 0) return [];
  const ids = new Set(rows.map((r) => r.stripeCustomerId));

  // What they bought: the products of their subscriptions and invoices, and the Kajabi offers on their charges and subscriptions.
  const theirSubscriptions = subscriptions.filter((s) => ids.has(s.stripe_customer_id));
  const invoices = await repos.billing.stripeInvoices({ customerIds: [...ids] });
  const productIdsOf = new Map<string, Set<string>>();
  const offerIdsOf = new Map<string, Set<string>>();
  const add = (map: Map<string, Set<string>>, customer: string, id: string | null) => {
    if (!id) return;
    if (!map.has(customer)) map.set(customer, new Set());
    map.get(customer)!.add(id);
  };
  for (const s of theirSubscriptions) {
    for (const product of subscriptionProductIds(s)) add(productIdsOf, s.stripe_customer_id, product);
    add(offerIdsOf, s.stripe_customer_id, kajabiOfferIdOf(s.data));
  }
  for (const i of invoices) add(productIdsOf, i.stripe_customer_id, i.stripe_product_id);
  for (const p of payments) if (p.stripe_customer_id && ids.has(p.stripe_customer_id)) add(offerIdsOf, p.stripe_customer_id, kajabiOfferIdOf({ metadata: p.metadata }));

  const allProductIds = [...new Set([...productIdsOf.values()].flatMap((s) => [...s]))];
  const allOfferIds = [...new Set([...offerIdsOf.values()].flatMap((s) => [...s]))];
  const [products, offers] = await Promise.all([
    allProductIds.length > 0 ? repos.billing.stripeProductsByIds(allProductIds) : Promise.resolve([]),
    allOfferIds.length > 0 ? repos.billing.kajabiOffersByIds(allOfferIds) : Promise.resolve([]),
  ]);
  const productName = new Map(products.map((p) => [p.stripe_product_id, p.name]));
  const offerName = new Map(offers.map((o) => [o.kajabi_offer_id, o.name]));

  const candidates: (Member & { email: string })[] = members.filter((m): m is Member & { email: string } => Boolean(m.email));
  const memberById = new Map(candidates.map((m) => [m.id, m]));
  return rows.map((row) => {
    const names = new Set<string>();
    for (const id of productIdsOf.get(row.stripeCustomerId) ?? []) {
      const name = productName.get(id);
      if (name) names.add(name);
    }
    for (const id of offerIdsOf.get(row.stripeCustomerId) ?? []) {
      const name = offerName.get(id);
      if (name) names.add(name);
    }
    const suggestions = suggestMemberMatches(row.name ?? "", row.email, candidates, 3).map(({ member }) => {
      const m = memberById.get(member.id)!;
      return { memberId: m.id, displayName: getMemberDisplayName({ name: m.name, display_name: m.displayName }), email: m.email };
    });
    return { ...row, bought: [...names].sort((a, b) => a.localeCompare(b)), suggestions };
  });
}
