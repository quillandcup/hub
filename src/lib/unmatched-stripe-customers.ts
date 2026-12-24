/**
 * Stripe customers who paid us (or hold a subscription) but match no Hub member, for the data health page
 * `/admin/hygiene/unmatched-stripe`. "Match" is the one matcher the revenue page uses
 * (`matchStripeCustomersToMembers`), so these are exactly the customers whose money Revenue & Churn leaves out, less the
 * ones staff set aside as not members. Staff decide each one on that page: map it to a member (by an email alias when the
 * customer has an email, else by a decision on the Stripe customer id) or mark it "not a member"
 * (`src/app/(admin)/admin/hygiene/unmatched-stripe/actions.ts`, `stripe_customer_decisions`). Payment data is service role
 * only: call with service repositories after the permission check.
 */
import type { Repos } from "@/lib/data/repos";
import type { StripeChargeRow, StripeInvoiceRow, StripePayment, StripeSubscriptionRow } from "@/lib/data/billing";
import type { Member } from "@/lib/data/members";
import { kajabiOfferIdOf } from "@/lib/kajabi-charge-metadata";
import { getMemberDisplayName } from "@/lib/member-display-name";
import { suggestMemberMatches } from "@/lib/member-matching";
import { formatCents } from "@/lib/member-transactions";
import type { MatcherDecision, NotMemberReason, StripeCustomerDecision } from "@/lib/stripe-customer-decisions";
import { matchStripeCustomersToMembers, notMemberCustomerIds } from "@/lib/stripe-customer-owners";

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
  /** What the customer is, in plain words (`describeStripeCustomerActivity`). */
  activity: string;
}

export interface UnmatchedStripeSummary {
  customers: number;
  paidCents: number;
}

/** A customer staff already decided about: who it was set to, or why it is nobody's, and who decided and when. */
export interface HandledStripeCustomer {
  stripeCustomerId: string;
  email: string | null;
  name: string | null;
  activity: string;
  kind: "member" | "not_member";
  /** The member it was linked to (kind `member`): their display name. */
  memberId: string | null;
  memberName: string | null;
  reason: NotMemberReason | null;
  /** What staff wrote (the page is staff only). */
  note: string | null;
  /** The sign-in email of who decided. */
  decidedBy: string | null;
  decidedAt: string;
}

/** What a Stripe customer shows no email: Stripe deletes a customer's email and name with the customer. */
export const NO_EMAIL_NOTE = "No email in Stripe (deleted customer)";

/** What is known about a customer's money, to say in one line what it is. */
export interface StripeCustomerFacts {
  /** Succeeded charges, and what they came to net of refunds. */
  payments: number;
  paidCents: number;
  /** Charges of any outcome (a failed attempt counts). */
  charges: number;
  /** Invoices Stripe tried to collect (an attempt count above zero). */
  invoiceAttempts: number;
  hasSubscription: boolean;
}

/**
 * The customer in plain words, from what we hold: "3 payments totalling $140.00", "No payments and no payment attempts"
 * (nothing was ever charged and Stripe never tried), or "Subscription only, nothing ever charged" (it was tried and nothing
 * went through).
 */
export function describeStripeCustomerActivity(facts: StripeCustomerFacts): string {
  if (facts.payments > 0) return `${facts.payments} ${facts.payments === 1 ? "payment" : "payments"} totalling ${formatCents(facts.paidCents, "usd")}`;
  if (facts.charges === 0 && facts.invoiceAttempts === 0) return "No payments and no payment attempts";
  return facts.hasSubscription ? "Subscription only, nothing ever charged" : "Payment attempts only, nothing ever charged";
}

type Found = Omit<UnmatchedStripeCustomer, "bought" | "suggestions" | "activity">;

/**
 * The customers with a succeeded charge or a subscription whom no member matches and staff did not set aside, with their
 * payments, most paid first.
 */
export function findUnmatchedStripeCustomers(input: {
  members: readonly { id: string; email: string | null; stripeCustomerId: string | null }[];
  emailAliases: readonly { alias_email: string; canonical_email: string }[];
  stripeCustomers: readonly { stripe_customer_id: string; email: string | null; name: string | null }[];
  payments: readonly Pick<StripePayment, "stripe_customer_id" | "amount" | "amount_refunded" | "created_at_stripe">[];
  subscriptionCustomerIds: Iterable<string>;
  decisions?: readonly MatcherDecision[];
}): Found[] {
  const matched = matchStripeCustomersToMembers(input);
  const setAside = notMemberCustomerIds(input.decisions);
  const settled = (id: string) => matched.has(id) || setAside.has(id);
  const customerById = new Map(input.stripeCustomers.map((c) => [c.stripe_customer_id, c]));
  const rows = new Map<string, Found>();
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
    if (!p.stripe_customer_id || settled(p.stripe_customer_id)) continue;
    const row = rowOf(p.stripe_customer_id);
    row.paidCents += p.amount - p.amount_refunded;
    row.payments += 1;
    if (!row.firstPaidAt || Date.parse(p.created_at_stripe) < Date.parse(row.firstPaidAt)) row.firstPaidAt = p.created_at_stripe;
    if (!row.lastPaidAt || Date.parse(p.created_at_stripe) > Date.parse(row.lastPaidAt)) row.lastPaidAt = p.created_at_stripe;
  }
  for (const id of input.subscriptionCustomerIds) if (!settled(id)) rowOf(id);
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

type UnmatchedRepos = Pick<Repos, "aliases" | "billing" | "members" | "stripeCustomerDecisions">;
/** What the full page reads on top: who decided (profiles) and the members decisions point to. */
type PageRepos = UnmatchedRepos & Pick<Repos, "profiles">;

/** Reads what the page needs and finds the unmatched customers. */
async function loadBase(repos: UnmatchedRepos) {
  const [members, emailAliases, stripeCustomers, payments, subscriptions, decisions] = await Promise.all([
    repos.members.list(),
    repos.aliases.emailAliases(),
    repos.billing.stripeCustomers(),
    repos.billing.succeededStripePayments(),
    repos.billing.stripeSubscriptionRows(),
    repos.stripeCustomerDecisions.all(),
  ]);
  const rows = findUnmatchedStripeCustomers({
    members,
    emailAliases,
    stripeCustomers,
    payments,
    subscriptionCustomerIds: subscriptions.map((s) => s.stripe_customer_id),
    decisions,
  });
  return { rows, members, payments, subscriptions, stripeCustomers, decisions };
}

/** The Data Health card's figure: how many customers and how much money. */
export async function loadUnmatchedStripeSummary(repos: UnmatchedRepos): Promise<UnmatchedStripeSummary> {
  return summarizeUnmatchedStripeCustomers((await loadBase(repos)).rows);
}

/** Every unmatched customer, with what they bought and the members who look like them. */
export async function loadUnmatchedStripeCustomers(repos: PageRepos): Promise<UnmatchedStripeCustomer[]> {
  return (await loadUnmatchedStripePage(repos)).rows;
}

/** The facts about each of these customers' money, from the charges of any outcome and the invoices Stripe tried. */
function factsByCustomer(
  ids: ReadonlySet<string>,
  payments: readonly Pick<StripePayment, "stripe_customer_id" | "amount" | "amount_refunded">[],
  charges: readonly Pick<StripeChargeRow, "stripe_customer_id">[],
  invoices: readonly Pick<StripeInvoiceRow, "stripe_customer_id" | "attempt_count">[],
  subscriptions: readonly Pick<StripeSubscriptionRow, "stripe_customer_id">[]
): Map<string, StripeCustomerFacts> {
  const facts = new Map<string, StripeCustomerFacts>([...ids].map((id) => [id, { payments: 0, paidCents: 0, charges: 0, invoiceAttempts: 0, hasSubscription: false }]));
  for (const p of payments) {
    const f = p.stripe_customer_id ? facts.get(p.stripe_customer_id) : undefined;
    if (f) {
      f.payments += 1;
      f.paidCents += p.amount - p.amount_refunded;
    }
  }
  for (const c of charges) if (c.stripe_customer_id && facts.has(c.stripe_customer_id)) facts.get(c.stripe_customer_id)!.charges += 1;
  for (const i of invoices) if (i.attempt_count > 0 && facts.has(i.stripe_customer_id)) facts.get(i.stripe_customer_id)!.invoiceAttempts += 1;
  for (const s of subscriptions) if (facts.has(s.stripe_customer_id)) facts.get(s.stripe_customer_id)!.hasSubscription = true;
  return facts;
}

/** The page: the unmatched customers (with what they bought, who they look like and what they are) and the ones already handled. */
export async function loadUnmatchedStripePage(repos: PageRepos): Promise<{ rows: UnmatchedStripeCustomer[]; handled: HandledStripeCustomer[] }> {
  const { rows, members, payments, subscriptions, stripeCustomers, decisions } = await loadBase(repos);
  const ids = new Set([...rows.map((r) => r.stripeCustomerId), ...decisions.map((d) => d.stripeCustomerId)]);
  if (ids.size === 0) return { rows: [], handled: [] };

  // What they bought: the products of their subscriptions and invoices, and the Kajabi offers on their charges and subscriptions.
  const theirSubscriptions = subscriptions.filter((s) => ids.has(s.stripe_customer_id));
  const [invoices, charges] = await Promise.all([repos.billing.stripeInvoices({ customerIds: [...ids] }), repos.billing.stripeCharges({ customerIds: [...ids] })]);
  const facts = factsByCustomer(ids, payments, charges, invoices, theirSubscriptions);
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
  const activityOf = (id: string) => describeStripeCustomerActivity(facts.get(id)!);
  const unmatched = rows.map((row) => {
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
    return { ...row, bought: [...names].sort((a, b) => a.localeCompare(b)), suggestions, activity: activityOf(row.stripeCustomerId) };
  });

  const handled = await toHandled(repos, decisions, { stripeCustomers, members, activityOf });
  return { rows: unmatched, handled };
}

/** The decisions as the Handled section shows them: the customer as Stripe has it, the member's name, who decided, newest first. */
async function toHandled(
  repos: Pick<Repos, "profiles">,
  decisions: readonly StripeCustomerDecision[],
  ctx: {
    stripeCustomers: readonly { stripe_customer_id: string; email: string | null; name: string | null }[];
    members: readonly Pick<Member, "id" | "name" | "displayName">[];
    activityOf: (customerId: string) => string;
  }
): Promise<HandledStripeCustomer[]> {
  if (decisions.length === 0) return [];
  const customerById = new Map(ctx.stripeCustomers.map((c) => [c.stripe_customer_id, c]));
  const memberById = new Map(ctx.members.map((m) => [m.id, m]));
  const userIds = [...new Set(decisions.flatMap((d) => (d.decidedBy ? [d.decidedBy] : [])))];
  const profiles = userIds.length > 0 ? await repos.profiles.byIds(userIds) : [];
  const emailOf = new Map(profiles.map((p) => [p.id, p.email]));
  return [...decisions]
    .sort((a, b) => Date.parse(b.decidedAt) - Date.parse(a.decidedAt) || a.stripeCustomerId.localeCompare(b.stripeCustomerId))
    .map((d) => {
      const customer = customerById.get(d.stripeCustomerId);
      const member = d.memberId ? memberById.get(d.memberId) : undefined;
      return {
        stripeCustomerId: d.stripeCustomerId,
        email: customer?.email ?? null,
        name: customer?.name ?? null,
        activity: ctx.activityOf(d.stripeCustomerId),
        kind: d.kind,
        memberId: d.memberId,
        memberName: member ? getMemberDisplayName({ name: member.name, display_name: member.displayName }) : null,
        reason: d.reason,
        note: d.note,
        decidedBy: d.decidedBy ? (emailOf.get(d.decidedBy) ?? null) : null,
        decidedAt: d.decidedAt,
      };
    });
}
