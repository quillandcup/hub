import { clock } from "@/lib/clock";
import { buildOtherProductSchedules, isOverdue } from "@/lib/billing-other-products";
import { buildPurchaseSchedules, type ReconOffer, type ReconSponsoredPurchase } from "@/lib/billing-purchases";
import { getMemberDisplayName } from "@/lib/member-display-name";
import { productIdsOf } from "@/lib/revenue-metrics";
import { sponsorPhrase, type SponsoredAccess } from "@/lib/sponsored-access";
import { countUnrecognisedKajabiMetadata, kajabiOfferIdOf } from "@/lib/kajabi-charge-metadata";
import { membersForPurchases } from "@/lib/kajabi-purchase-members";
import { loadOfferCoverage } from "@/lib/offer-coverage";
import { ownersOfStripeCustomers } from "@/lib/stripe-customer-owners";
import type { StripeChargeRow, StripeInvoiceRow, StripeSubscriptionRow } from "@/lib/data/billing";
import type { Repos } from "@/lib/data/repos";
import { MEMBERSHIP_PRODUCT_NAMES } from "@/lib/membership";
import {
  buildSchedules,
  easternDay,
  type PurchaseSchedule,
  type ReconCharge,
  type ReconInvoice,
  type ReconMember,
  type ReconSettlement,
  type ReconSponsoredWindow,
  type ReconSubscription,
  type ReconWindow,
} from "@/lib/billing-reconciliation";

/** How far back the overview reads invoices and charges (months). The overview's schedule looks back less (12); this is for hiatus and program windows that began earlier. One member's view reads everything. */
const BILLING_HISTORY_MONTHS = 24;

interface ReconciliationMember {
  id: string;
  name: string;
  displayName: string | null;
  status: string;
}

export interface BillingOverview {
  schedules: PurchaseSchedule[];
  /** The people the schedules are about, for names and links. */
  members: Map<string, ReconciliationMember>;
  /** Eastern day the report was computed for. */
  today: string;
  /** What was read, so an empty report can be told apart from an empty import. */
  counts: {
    linkedMembers: number;
    invoices: number;
    charges: number;
    subscriptions: number;
    purchases: number;
    /** Charges of the linked members whose metadata looks like Kajabi's but carries no offer id in a known shape (their purchases may show as missing a payment). */
    unrecognisedKajabiCharges: number;
  };
}

const toReconInvoice = (row: StripeInvoiceRow): ReconInvoice => ({
  stripeInvoiceId: row.stripe_invoice_id,
  stripeCustomerId: row.stripe_customer_id,
  stripeSubscriptionId: row.stripe_subscription_id,
  stripeProductId: row.stripe_product_id,
  status: row.status,
  amountDueCents: row.amount_due,
  amountPaidCents: row.amount_paid,
  currency: row.currency,
  createdAt: row.created_at_stripe,
  attemptCount: row.attempt_count,
  stripeChargeId: row.stripe_charge_id,
  dueAt: row.due_date,
  collectionMethod: row.collection_method,
});

const toReconCharge = (row: StripeChargeRow): ReconCharge => ({
  createdAt: row.created_at_stripe,
  description: row.description,
  kajabiOfferId: kajabiOfferIdOf(row.data),
  stripeChargeId: row.stripe_charge_id,
  stripeCustomerId: row.stripe_customer_id,
  stripeInvoiceId: row.stripe_invoice_id,
  status: row.status,
  amountCents: row.amount,
  amountRefundedCents: row.amount_refunded,
  failureCode: row.failure_code,
});

/** `billing_cycle_anchor`, `collection_method` and the pause (`pause_collection`: behavior and `resumes_at`, Unix seconds) from the raw subscription. */
/** Null for a subscription without a creation time: nothing can be expected of it. */
export function toReconSubscription(row: StripeSubscriptionRow): ReconSubscription | null {
  if (!row.created_at_stripe) return null;
  const data = row.data && typeof row.data === "object" && !Array.isArray(row.data) ? (row.data as Record<string, unknown>) : {};
  const anchor = typeof data.billing_cycle_anchor === "number" ? new Date(data.billing_cycle_anchor * 1000).toISOString() : null;
  const pause = data.pause_collection && typeof data.pause_collection === "object" ? (data.pause_collection as Record<string, unknown>) : null;
  return {
    stripeSubscriptionId: row.stripe_subscription_id,
    stripeCustomerId: row.stripe_customer_id,
    status: row.status,
    createdAt: row.created_at_stripe,
    canceledAt: row.canceled_at,
    billingAnchor: anchor,
    paused: pause !== null,
    pauseBehavior: typeof pause?.behavior === "string" ? pause.behavior : null,
    pauseResumesAt: typeof pause?.resumes_at === "number" ? new Date(pause.resumes_at * 1000).toISOString() : null,
    productIds: productIdsOf(row.data),
    kajabiOfferId: kajabiOfferIdOf(data),
    collectionMethod: typeof data.collection_method === "string" ? data.collection_method : null,
  };
}

/** The first day of the month `months` before the Eastern day `today`, as an instant. */
export const monthsAgoStart = (today: string, months: number) => {
  const [y, m] = today.split("-").map(Number);
  const index = y * 12 + (m - 1) - months;
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, "0")}-01T00:00:00.000Z`;
};

/** The links staff confirmed between a catch-up invoice and what it collected, as the schedule's input. */
const toReconSettlement = (r: { settlingInvoiceId: string; settledInvoiceId: string }): ReconSettlement => ({ settlingInvoiceId: r.settlingInvoiceId, settledInvoiceId: r.settledInvoiceId });

/** What the reconciliation reads of sponsored access: the membership periods and the purchases, each with who paid in a few words. */
export interface SponsoredInputs {
  periods: ReconSponsoredWindow[];
  purchases: ReconSponsoredPurchase[];
}

/**
 * Sponsored access rows as the reconciliation's inputs. `nameOf` gives a giver's display name (getMemberDisplayName), or
 * null when the giver is unknown (removed: the link was cleared).
 */
export function sponsoredInputs(rows: readonly SponsoredAccess[], nameOf: (memberId: string) => string | null): SponsoredInputs {
  const periods: ReconSponsoredWindow[] = [];
  const purchases: ReconSponsoredPurchase[] = [];
  for (const row of rows) {
    const phrase = sponsorPhrase(row, row.giverMemberId ? nameOf(row.giverMemberId) : null);
    if (row.covers === "membership") {
      if (row.startsOn) periods.push({ memberId: row.memberId, startDate: row.startsOn, endDate: row.endsOn, kind: row.kind, phrase });
    } else {
      purchases.push({ id: row.id, covers: row.covers, giverId: row.giverMemberId, memberId: row.memberId, kajabiPurchaseId: row.kajabiPurchaseId, eventId: row.eventId, kind: row.kind, phrase });
    }
  }
  return { periods, purchases };
}

/** Sponsored access as inputs, with the givers' names read from the repository (one query, only when there are givers). */
async function loadSponsoredInputs(repos: Repos, rows: SponsoredAccess[]): Promise<SponsoredInputs> {
  const giverIds = [...new Set(rows.map((r) => r.giverMemberId).filter((id): id is string => !!id))];
  const givers = giverIds.length > 0 ? await repos.members.byIds(giverIds) : [];
  const names = new Map(givers.map((m) => [m.id, getMemberDisplayName({ name: m.name, display_name: m.displayName })]));
  return sponsoredInputs(rows, (id) => names.get(id) ?? null);
}

/** The offer ids Kajabi purchases are read for: events, programs and courses. */
interface PurchaseScope {
  today: string;
  /** The members the schedules are about (with their Stripe customers); schedules for anyone else are dropped. */
  members: ReconMember[];
  /** Every Stripe subscription row (the ones Kajabi made carry its offer id). */
  subscriptionRows: StripeSubscriptionRow[];
  /** Purchases someone else paid for. */
  sponsored?: ReconSponsoredPurchase[];
}

const priceTextOf = (data: unknown): string | null => {
  const attributes = (data as { attributes?: { price_description?: unknown } } | null)?.attributes;
  return typeof attributes?.price_description === "string" && attributes.price_description.trim() ? attributes.price_description.trim() : null;
};

const attributeOf = (data: unknown, key: string): unknown => ((data as { attributes?: Record<string, unknown> } | null)?.attributes ?? {})[key];

/**
 * The event, program and course purchases of some members, each lined up with its Stripe payments
 * (`buildPurchaseSchedules`). Reads, in parallel: the offers and what they map to, the Kajabi purchases of those
 * offers, the events with their attendees, marks and offer links, and the Stripe charges and
 * subscriptions that carry those offers' ids. Each counts only for the member its Stripe customer belongs to
 * (`ownersOfStripeCustomers`: linked, or by the member's emails, since the buyer's Kajabi email is not always the
 * Stripe customer's), never for another member who bought the same offer that day. The invoices of a payment plan's
 * subscription come from its customer.
 */
export async function loadPurchaseSchedules(
  repos: Repos,
  scope: PurchaseScope
): Promise<{ schedules: PurchaseSchedule[]; purchases: number; /** The Stripe products linked to an event: their invoices are the event's, never an "other" product's. */ eventProductIds: Set<string> }> {
  const [coverage, offerRows, events, links, tickets, marks, productLinkRows, eventRows] = await Promise.all([
    loadOfferCoverage(repos),
    repos.billing.kajabiOfferRows(),
    repos.events.listWithPhotoCounts(),
    repos.events.linkedOffers(),
    repos.events.ticketRecords(),
    repos.events.notAttendingMarks(),
    repos.events.linkedStripeProducts(),
    repos.sponsoredAccess.allEventRows(),
  ]);
  // Comped and gifted tickets are sponsored access rows for the event, every member's (a giver's receivers are other members' rows).
  const ticketRows = (await loadSponsoredInputs(repos, eventRows)).purchases;
  const eventById = new Map(events.map((e) => [e.id, e]));
  const productLinks = productLinkRows.filter((l) => eventById.has(l.event_id));
  const eventProductIds = new Set(productLinks.map((l) => l.stripe_product_id));
  const membership = new Set<string>(MEMBERSHIP_PRODUCT_NAMES);
  const priceById = new Map(offerRows.map((o) => [o.kajabi_offer_id, priceTextOf(o.data)]));
  const eventOffers = new Set(links.map((l) => l.kajabi_offer_id));
  const offers = coverage.map((o): ReconOffer => {
    const kind = membership.has(o.name) ? "membership" : eventOffers.has(o.offerId) ? "event" : (o.resources.find((r) => r.kind === "program" || r.kind === "course")?.kind ?? "other");
    return { offerId: o.offerId, name: o.name, priceText: priceById.get(o.offerId) ?? null, kind };
  });
  const wantedOffers = offers.filter((o) => o.kind === "event" || o.kind === "program" || o.kind === "course").map((o) => o.offerId);
  if (wantedOffers.length === 0 && eventProductIds.size === 0) return { schedules: [], purchases: 0, eventProductIds };

  const productIds = [...eventProductIds];
  const [purchaseRows, oneOffCharges, productInvoiceRows, productRefs] = await Promise.all([
    wantedOffers.length > 0 ? repos.billing.kajabiPurchaseRows({ offerIds: wantedOffers }) : [],
    wantedOffers.length > 0 ? repos.billing.stripeChargesForKajabiOffers(wantedOffers) : [],
    productIds.length > 0 ? repos.billing.stripeInvoicesForProducts(productIds) : [],
    productIds.length > 0 ? repos.billing.stripeProductsByIds(productIds) : [],
  ]);
  const { emailByCustomerId, memberByEmail } = await membersForPurchases(repos, purchaseRows);
  const inScope = new Set(scope.members.map((m) => m.id));
  const purchases = purchaseRows.flatMap((p) => {
    const email = p.kajabi_customer_id ? emailByCustomerId.get(p.kajabi_customer_id) : undefined;
    const member = email ? memberByEmail.get(email) : undefined;
    if (!member || !inScope.has(member.id) || !p.kajabi_offer_id || !p.created_at_kajabi) return [];
    const quantity = attributeOf(p.data, "quantity");
    const paymentType = attributeOf(p.data, "payment_type");
    return [
      {
        purchaseId: p.kajabi_purchase_id,
        memberId: member.id,
        offerId: p.kajabi_offer_id,
        createdAt: p.created_at_kajabi,
        deactivatedAt: p.deactivated_at,
        amountCents: p.amount_in_cents ?? 0,
        paymentType: typeof paymentType === "string" ? paymentType : null,
        quantity: typeof quantity === "number" ? quantity : null,
      },
    ];
  });

  // Payment plans: the subscriptions Kajabi made for these offers, and their customers' invoices and charges.
  const offerSubscriptions = scope.subscriptionRows.filter((s) => {
    const offerId = kajabiOfferIdOf(s.data);
    return offerId !== null && wantedOffers.includes(offerId);
  });
  // A payment counts only for the member whose Stripe customer made it. The members' customers are the ones in scope
  // (the linked one; one member's view adds those under their other emails) plus, for the customers these payments came
  // from, the member each belongs to by link or email; a customer that is another member's is never kept.
  const owners = await ownersOfStripeCustomers(repos, [...oneOffCharges.map((c) => c.stripe_customer_id ?? ""), ...offerSubscriptions.map((s) => s.stripe_customer_id), ...productInvoiceRows.map((i) => i.stripe_customer_id)]);
  const ownedBy = new Map<string, string[]>();
  for (const [customer, memberId] of owners) if (inScope.has(memberId)) ownedBy.set(memberId, [...(ownedBy.get(memberId) ?? []), customer]);
  const members = scope.members.map((m): ReconMember => ({ ...m, stripeCustomerIds: [...new Set([...m.stripeCustomerIds.filter((c) => (owners.get(c) ?? m.id) === m.id), ...(ownedBy.get(m.id) ?? [])])] }));
  const memberCustomers = new Set(members.flatMap((m) => m.stripeCustomerIds));
  const planSubscriptions = offerSubscriptions.filter((s) => memberCustomers.has(s.stripe_customer_id));
  // Linked Stripe products: the invoices of the members' customers, their subscriptions, and those customers' charges (refunds).
  const productInvoices = productInvoiceRows.filter((i) => memberCustomers.has(i.stripe_customer_id));
  const productSubIds = new Set(productInvoices.map((i) => i.stripe_subscription_id).filter((id): id is string => !!id));
  const productSubscriptions = scope.subscriptionRows.filter((s) => productSubIds.has(s.stripe_subscription_id));
  const planCustomers = [...new Set(planSubscriptions.map((s) => s.stripe_customer_id))];
  const chargeCustomers = [...new Set([...planCustomers, ...productInvoices.map((i) => i.stripe_customer_id)])];
  const [planInvoices, customerCharges] = await Promise.all([
    planCustomers.length > 0 ? repos.billing.stripeInvoices({ customerIds: planCustomers }) : [],
    chargeCustomers.length > 0 ? repos.billing.stripeCharges({ customerIds: chargeCustomers }) : [],
  ]);
  const charges = [...new Map([...oneOffCharges.filter((c) => memberCustomers.has(c.stripe_customer_id ?? "")), ...customerCharges].map((c) => [c.stripe_charge_id, c])).values()];
  const invoices = [...new Map([...planInvoices, ...productInvoices].map((i) => [i.stripe_invoice_id, i])).values()];
  const subscriptions = [...new Map([...planSubscriptions, ...productSubscriptions].map((s) => [s.stripe_subscription_id, s])).values()];
  const productNames = new Map(productRefs.map((p) => [p.stripe_product_id, p.name]));

  const schedules = buildPurchaseSchedules({
    today: scope.today,
    members,
    purchases,
    offers,
    events: events.map((e) => ({ id: e.id, slug: e.slug, title: e.title, startsAt: e.starts_at })),
    eventLinks: links.flatMap((l) => (eventById.has(l.event_id) ? [{ eventId: l.event_id, offerId: l.kajabi_offer_id, purchasedFrom: l.purchased_from, purchasedUntil: l.purchased_until }] : [])),
    attendees: tickets.map((t) => ({ eventId: t.event_id, memberId: t.member_id, source: t.ticket_source, giverId: t.ticket_giver_id, fromEventId: t.ticket_from_event_id })),
    notAttending: marks.map((m) => ({ eventId: m.event_id, memberId: m.member_id, reason: m.reason, note: m.note })),
    invoices: invoices.map(toReconInvoice),
    charges: charges.map(toReconCharge),
    subscriptions: subscriptions.map(toReconSubscription).filter((s): s is ReconSubscription => s !== null),
    sponsored: [...(scope.sponsored ?? []), ...ticketRows],
    eventProducts: productLinks.map((l) => ({ eventId: l.event_id, productId: l.stripe_product_id, name: productNames.get(l.stripe_product_id) ?? null })),
  });
  return { schedules, purchases: purchases.length, eventProductIds };
}

/**
 * The other products' overdue invoices (`buildOtherProductSchedules`): the invoices that are neither the membership,
 * nor shown by a purchase's block, nor for a Stripe product linked to an event (those are the event's), with the
 * Stripe product names read for the ones that are overdue.
 */
export async function loadOtherProductSchedules(
  repos: Repos,
  scope: {
    today: string;
    members: ReconMember[];
    invoices: ReconInvoice[];
    charges: ReconCharge[];
    subscriptions: ReconSubscription[];
    membershipProductIds: ReadonlySet<string>;
    shown: PurchaseSchedule[];
    /** Stripe products linked to an event: the event's block shows their invoices. */
    eventProductIds?: ReadonlySet<string>;
  }
): Promise<PurchaseSchedule[]> {
  const claimed = new Set(scope.shown.flatMap((s) => s.rows.flatMap((r) => r.transactions.map((t) => t.invoiceId))));
  const excluded = (productId: string | null) => !!productId && (scope.membershipProductIds.has(productId) || (scope.eventProductIds?.has(productId) ?? false));
  const invoices = scope.invoices.filter((i) => !excluded(i.stripeProductId) && !claimed.has(i.stripeInvoiceId));
  const overdue = invoices.filter((i) => isOverdue(i, scope.today));
  if (overdue.length === 0) return [];
  const productIds = [...new Set(overdue.map((i) => i.stripeProductId).filter((p): p is string => !!p))];
  const products = productIds.length > 0 ? await repos.billing.stripeProductsByIds(productIds) : [];
  return buildOtherProductSchedules({
    today: scope.today,
    members: scope.members,
    invoices: overdue,
    charges: scope.charges,
    subscriptions: scope.subscriptions,
    productNames: new Map(products.flatMap((p) => (p.name ? [[p.stripe_product_id, p.name] as const] : []))),
  });
}

const todayEastern = () => easternDay(new Date(clock.now()).toISOString());

/**
 * One member's purchase schedules: their invoices and charges are already read (the Transactions tab
 * reads them anyway), the rest (subscriptions, hiatuses, program cohorts, membership products) is read
 * here in parallel. Use service-role repositories after the permission check.
 */
export async function loadMemberSchedules(
  repos: Repos,
  member: { id: string; status: string },
  customerIds: string[],
  invoices: StripeInvoiceRow[],
  charges: StripeChargeRow[]
): Promise<PurchaseSchedule[]> {
  if (customerIds.length === 0) return [];
  const today = todayEastern();
  const [hiatuses, enrollments, products, subscriptionRows, sponsoredRows, settlements] = await Promise.all([
    repos.memberStatus.hiatusesOf(member.id),
    repos.programs.enrollmentsOf(member.id),
    repos.billing.stripeProductsByName([...MEMBERSHIP_PRODUCT_NAMES]),
    repos.billing.stripeSubscriptionRows(),
    repos.sponsoredAccess.ofMember(member.id),
    repos.billingSettlements.activeOfMember(member.id),
  ]);
  const sponsored = await loadSponsoredInputs(repos, sponsoredRows);
  const customers = new Set(customerIds);
  const reconMember: ReconMember = { id: member.id, status: member.status, stripeCustomerIds: customerIds };
  const membershipProductIds = new Set(products.map((p) => p.stripe_product_id));
  const reconInvoices = invoices.map(toReconInvoice);
  const reconCharges = charges.map(toReconCharge);
  const subscriptions = subscriptionRows.filter((s) => customers.has(s.stripe_customer_id)).map(toReconSubscription).filter((s): s is ReconSubscription => s !== null);
  const membership = buildSchedules({
    today,
    members: [reconMember],
    membershipProductIds,
    invoices: reconInvoices,
    charges: reconCharges,
    subscriptions,
    hiatuses: hiatuses.map((h): ReconWindow => ({ memberId: member.id, startDate: h.start_date, endDate: h.end_date })),
    programWindows: enrollments.filter((e) => e.includesMembership).map((e): ReconWindow => ({ memberId: member.id, startDate: e.startsAt, endDate: e.expiresAt })),
    sponsoredPeriods: sponsored.periods,
    settlements: settlements.map(toReconSettlement),
    // The member's own view covers their whole billing history, like the flat list (the caller reads every invoice and charge).
    lookbackMonths: null,
    membershipName: products.find((p) => invoices.some((i) => i.stripe_product_id === p.stripe_product_id))?.name,
  });
  const { schedules: purchases, eventProductIds } = await loadPurchaseSchedules(repos, { today, members: [reconMember], subscriptionRows, sponsored: sponsored.purchases });
  const others = await loadOtherProductSchedules(repos, { today, members: [reconMember], invoices: reconInvoices, charges: reconCharges, subscriptions, membershipProductIds, shown: purchases, eventProductIds });
  return [...membership, ...purchases, ...others];
}

/**
 * Every member's schedules, for the overview of who has a problem. Reads in batches through the
 * repositories (members, hiatuses, program windows, products and subscriptions in parallel; then the
 * linked customers' invoices and charges, chunked and paged by the repository). The linked Stripe
 * customer only: a second customer under another email is on the member's own Transactions tab
 * (docs/TODO.md, "Support several Stripe customers per member").
 */
export async function loadBillingOverview(repos: Repos): Promise<BillingOverview> {
  const today = todayEastern();
  const [allMembers, hiatuses, programWindows, products, subscriptionRows, sponsoredRows, settlements] = await Promise.all([
    repos.members.list(),
    repos.memberStatus.allHiatuses(),
    repos.programs.membershipEnrollmentWindows(),
    repos.billing.stripeProductsByName([...MEMBERSHIP_PRODUCT_NAMES]),
    repos.billing.stripeSubscriptionRows(),
    repos.sponsoredAccess.all(),
    repos.billingSettlements.active(),
  ]);
  const memberById = new Map(allMembers.map((m) => [m.id, m]));
  const sponsored = sponsoredInputs(sponsoredRows, (id) => {
    const giver = memberById.get(id);
    return giver ? getMemberDisplayName({ name: giver.name, display_name: giver.displayName }) : null;
  });
  const linked = allMembers.filter((m) => m.stripeCustomerId);
  const customerIds = [...new Set(linked.map((m) => m.stripeCustomerId as string))];
  const customerSet = new Set(customerIds);
  const createdFrom = monthsAgoStart(today, BILLING_HISTORY_MONTHS);
  const [invoices, charges] = await Promise.all([
    repos.billing.stripeInvoices({ customerIds, createdFrom }),
    repos.billing.stripeCharges({ customerIds, createdFrom }),
  ]);
  const subscriptions = subscriptionRows.filter((s) => customerSet.has(s.stripe_customer_id)).map(toReconSubscription).filter((s): s is ReconSubscription => s !== null);

  const linkedMembers = linked.map((m): ReconMember => ({ id: m.id, status: m.status, stripeCustomerIds: [m.stripeCustomerId as string] }));
  const membershipProductIds = new Set(products.map((p) => p.stripe_product_id));
  const reconInvoices = invoices.map(toReconInvoice);
  const reconCharges = charges.map(toReconCharge);
  const schedules = buildSchedules({
    today,
    members: linkedMembers,
    membershipProductIds,
    invoices: reconInvoices,
    charges: reconCharges,
    subscriptions,
    hiatuses: hiatuses.map((h) => ({ memberId: h.member_id, startDate: h.start_date, endDate: h.end_date })),
    programWindows: programWindows.map((w) => ({ memberId: w.memberId, startDate: w.startsAt, endDate: w.expiresAt })),
    sponsoredPeriods: sponsored.periods,
    settlements: settlements.map(toReconSettlement),
  });
  // Events, programs and courses: every member counts, linked to Stripe or not (a payment of a customer that is hers by email still counts).
  const reconMembers = allMembers.map((m): ReconMember => ({ id: m.id, status: m.status, stripeCustomerIds: m.stripeCustomerId ? [m.stripeCustomerId] : [] }));
  const purchaseResult = await loadPurchaseSchedules(repos, { today, members: reconMembers, subscriptionRows, sponsored: sponsored.purchases });
  schedules.push(...purchaseResult.schedules);
  // Other products (a payment plan made by hand in Stripe, a one-off invoice): only their overdue invoices.
  schedules.push(...(await loadOtherProductSchedules(repos, { today, members: linkedMembers, invoices: reconInvoices, charges: reconCharges, subscriptions, membershipProductIds, shown: purchaseResult.schedules, eventProductIds: purchaseResult.eventProductIds })));

  const involved = new Set(schedules.map((s) => s.memberId));
  return {
    schedules,
    members: new Map(
      allMembers.filter((m) => involved.has(m.id)).map((m) => [m.id, { id: m.id, name: m.name, displayName: m.displayName, status: m.status }])
    ),
    today,
    counts: { linkedMembers: linked.length, invoices: invoices.length, charges: charges.length, subscriptions: subscriptions.length, purchases: purchaseResult.purchases, unrecognisedKajabiCharges: countUnrecognisedKajabiMetadata(charges) },
  };
}
