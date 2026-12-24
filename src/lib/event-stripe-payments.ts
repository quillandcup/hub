import type { Repos } from "@/lib/data/repos";
import type { StripeChargeRow, StripeInvoiceRow, StripeSubscriptionTrial } from "@/lib/data/billing";
import { kajabiOfferIdOf } from "@/lib/kajabi-charge-metadata";
import { purchaseInWindow, type EventOfferLink } from "@/lib/event-offer-window";

/** What one member paid Stripe for an event's linked offers and Stripe products, in cents. */
export interface StripePayments {
  /** Everything charged and paid (failed charges excluded). */
  charged_cents: number;
  /** The part of it that was refunded. */
  refunded_cents: number;
  /** What is still owed: the unpaid part of the open invoices for the event's linked Stripe products. */
  owed_cents: number;
}

/**
 * The keys a payment is counted once by, wherever it is reached from: the ids of the charges that collected it, else
 * (an invoice with no stored charge) its invoice id. An invoice's charge is in both tables, so keying by the charge
 * keeps a payment reached as a charge and as an invoice from counting twice. Shared with the billing reconciliation
 * (`src/lib/billing-purchases.ts`), which lines an event's linked Stripe products up against its Kajabi purchases.
 */
export const paymentKeys = (invoiceId: string | null, chargeIds: readonly string[]): string[] => (chargeIds.length > 0 ? [...chargeIds] : invoiceId ? [`invoice:${invoiceId}`] : []);

/** A name as people compare it: case, accents, punctuation and spacing ignored. */
export const offerNameKey = (name: string) => name.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/**
 * Money the members paid in Stripe for an event's linked Kajabi offers, from the Bronze copy only
 * (no live Stripe call). Kajabi's own amount is not money paid: a payment plan is stored as one
 * purchase at the per-installment price, whatever was charged or refunded.
 *
 * The matching rule, checked against production data:
 * - A one-off offer (a deposit, a ticket): Kajabi names the Stripe charge after the offer, so a charge
 *   of the buyer's Stripe customer whose description equals the offer's name (ignoring case,
 *   punctuation and spacing) is a payment for it. The charge's own date must fall in the link's window.
 * - A payment plan: Stripe keeps it as a subscription whose metadata carries the Kajabi offer id
 *   (`kjb_offer_id`, or `platform_product_ID` in Kajabi's newer shape) and whose plan nickname is the offer's name. Every invoice of that subscription
 *   is a payment for it, and the subscription's creation date must fall in the link's window (the
 *   instalments run past the window's end). The invoice's charge says what was refunded.
 * - A Stripe-only product linked to the event (a balance or payment plan made in Stripe): every invoice
 *   whose product it is counts, through its charge like a plan's; no window. Its open invoices' unpaid
 *   amounts are what the member still owes.
 * - A payment is counted once: an invoice's charge appears in both tables, and several linked offers
 *   with the same name, a charge reached by both rules, or an invoice reached through both a Kajabi offer
 *   and a Stripe product never count it twice. An invoice with no stored charge counts at its amount paid
 *   with nothing refunded.
 * - Only the buyer's Stripe customer (`members.stripe_customer_id`) is looked at; a member without one
 *   has no figure (absent from the result).
 */
export async function stripePaymentsForEvent(
  repos: Pick<Repos, "billing">,
  links: EventOfferLink[],
  offerNames: Map<string, string>,
  /** Stripe customer id by member id; members without one are left out by the caller or null. */
  stripeCustomerByMember: Map<string, string | null>,
  /** The Stripe-only products linked to the event. */
  stripeProductIds: readonly string[] = []
): Promise<Map<string, StripePayments>> {
  const matches = await eventStripeMatches(repos, links, offerNames, stripeCustomerByMember, stripeProductIds);
  const result = new Map<string, StripePayments>();
  const memberOfCustomer = new Map<string, string[]>();
  for (const [memberId, customerId] of stripeCustomerByMember) if (customerId) memberOfCustomer.set(customerId, [...(memberOfCustomer.get(customerId) ?? []), memberId]);
  const totalOf = (memberId: string) => {
    const total = result.get(memberId) ?? { charged_cents: 0, refunded_cents: 0, owed_cents: 0 };
    result.set(memberId, total);
    return total;
  };
  for (const payment of matches.payments) {
    for (const memberId of memberOfCustomer.get(payment.customer) ?? []) {
      const total = totalOf(memberId);
      total.charged_cents += payment.charged;
      total.refunded_cents += payment.refunded;
    }
  }
  for (const invoice of matches.owed) for (const memberId of memberOfCustomer.get(invoice.customer) ?? []) totalOf(memberId).owed_cents += invoice.owed;
  return result;
}

/** What the matching rule found in the Bronze Stripe data of an event's buyers, by Stripe customer. */
export interface EventStripeMatches {
  /** Every payment counted for the event, once each. */
  payments: { customer: string; charged: number; refunded: number }[];
  /** The unpaid part of the open invoices of the linked Stripe products. */
  owed: { customer: string; owed: number }[];
  /**
   * What each customer paid, net of refunds, in one-off charges named after a linked offer (not an invoice of a plan or
   * of a linked product, so a payment is never in both this and an invoice).
   */
  oneOffNetCents: Map<string, number>;
  /** The subscriptions bought on a linked Kajabi offer inside its window: the offer's payment plans. */
  offerPlans: StripeSubscriptionTrial[];
  /** Every invoice and subscription of those customers, for the callers that read a plan's standing. */
  invoices: StripeInvoiceRow[];
  subscriptions: StripeSubscriptionTrial[];
}

/** The matching itself (the rule is on `stripePaymentsForEvent`); the attendee payment status reads it too. */
export async function eventStripeMatches(
  repos: Pick<Repos, "billing">,
  links: EventOfferLink[],
  offerNames: Map<string, string>,
  stripeCustomerByMember: ReadonlyMap<string, string | null>,
  stripeProductIds: readonly string[] = []
): Promise<EventStripeMatches> {
  const none: EventStripeMatches = { payments: [], owed: [], oneOffNetCents: new Map(), offerPlans: [], invoices: [], subscriptions: [] };
  const customerIds = Array.from(new Set([...stripeCustomerByMember.values()].filter((id): id is string => !!id)));
  if (customerIds.length === 0 || (links.length === 0 && stripeProductIds.length === 0)) return none;

  const [charges, invoices, subscriptions] = await Promise.all([
    repos.billing.stripeCharges({ customerIds }),
    repos.billing.stripeInvoices({ customerIds }),
    repos.billing.stripeSubscriptionsByCustomers(customerIds),
  ]);

  const linksByNameKey = new Map<string, EventOfferLink[]>();
  for (const link of links) {
    const name = offerNames.get(link.kajabi_offer_id);
    if (!name) continue;
    const key = offerNameKey(name);
    linksByNameKey.set(key, [...(linksByNameKey.get(key) ?? []), link]);
  }
  const linksByOfferId = new Map<string, EventOfferLink[]>();
  for (const link of links) linksByOfferId.set(link.kajabi_offer_id, [...(linksByOfferId.get(link.kajabi_offer_id) ?? []), link]);

  const inAnyWindow = (candidates: EventOfferLink[], instant: string) => candidates.some((l) => purchaseInWindow({ created_at_kajabi: instant }, l));

  // Payment plans: the subscriptions bought on a linked offer, inside its window.
  const planSubscriptions = new Set<string>();
  for (const s of subscriptions) {
    const data = (s.data ?? {}) as { plan?: { nickname?: unknown } };
    const offerId = kajabiOfferIdOf(data);
    const nickname = typeof data.plan?.nickname === "string" ? data.plan.nickname : null;
    const candidates = (offerId ? linksByOfferId.get(offerId) : undefined) ?? (nickname ? linksByNameKey.get(offerNameKey(nickname)) : undefined);
    if (candidates && inAnyWindow(candidates, s.created_at_stripe ?? "")) planSubscriptions.add(s.stripe_subscription_id);
  }

  // The payments, each once: by charge id, or by invoice id for an invoice with no stored charge.
  const chargeById = new Map<string, StripeChargeRow>(charges.map((c) => [c.stripe_charge_id, c]));
  const counted = new Map<string, { customer: string; charged: number; refunded: number }>();
  const addCharge = (c: StripeChargeRow) => {
    const [key] = paymentKeys(null, [c.stripe_charge_id]);
    if (!c.paid || !c.stripe_customer_id || counted.has(key)) return;
    counted.set(key, { customer: c.stripe_customer_id, charged: c.amount, refunded: Math.min(c.amount_refunded, c.amount) });
  };
  const oneOffKeys = new Set<string>();
  for (const c of charges) {
    const candidates = c.description ? linksByNameKey.get(offerNameKey(c.description)) : undefined;
    if (candidates && inAnyWindow(candidates, c.created_at_stripe)) {
      addCharge(c);
      oneOffKeys.add(paymentKeys(null, [c.stripe_charge_id])[0]);
    }
  }
  const chargeOfInvoice = (i: StripeInvoiceRow) => (i.stripe_charge_id ? chargeById.get(i.stripe_charge_id) : undefined) ?? charges.find((c) => c.stripe_invoice_id === i.stripe_invoice_id);
  const products = new Set(stripeProductIds);
  // What is still owed, by invoice id so an invoice reached twice is owed once.
  const owed = new Map<string, { customer: string; owed: number }>();
  const invoiceKeys = new Set<string>();
  for (const i of invoices) {
    if (!i.stripe_customer_id) continue;
    const forPlan = !!i.stripe_subscription_id && planSubscriptions.has(i.stripe_subscription_id);
    const forProduct = !!i.stripe_product_id && products.has(i.stripe_product_id);
    if (!forPlan && !forProduct) continue;
    if (forProduct && i.status === "open" && i.amount_remaining > 0) owed.set(i.stripe_invoice_id, { customer: i.stripe_customer_id, owed: i.amount_remaining });
    const charge = chargeOfInvoice(i);
    for (const key of paymentKeys(i.stripe_invoice_id, charge ? [charge.stripe_charge_id] : [])) invoiceKeys.add(key);
    if (charge) addCharge(charge);
    else if (i.amount_paid > 0 && !counted.has(paymentKeys(i.stripe_invoice_id, [])[0])) counted.set(paymentKeys(i.stripe_invoice_id, [])[0], { customer: i.stripe_customer_id, charged: i.amount_paid, refunded: 0 });
  }

  const oneOffNetCents = new Map<string, number>();
  for (const key of oneOffKeys) {
    const payment = counted.get(key);
    if (payment && !invoiceKeys.has(key)) oneOffNetCents.set(payment.customer, (oneOffNetCents.get(payment.customer) ?? 0) + payment.charged - payment.refunded);
  }
  return {
    payments: Array.from(counted.values()),
    owed: Array.from(owed.values()),
    oneOffNetCents,
    offerPlans: subscriptions.filter((s) => planSubscriptions.has(s.stripe_subscription_id)),
    invoices,
    subscriptions,
  };
}

const dollars = (cents: number) => `$${cents % 100 === 0 ? cents / 100 : (cents / 100).toFixed(2)}`;

/**
 * What staff read: "$510 charged · $260 refunded · net $250", "$250 paid" when nothing was refunded,
 * and "$616 still owed" after it when open invoices are unpaid.
 */
export function stripePaymentsText(p: StripePayments | null): string {
  const owed = p && p.owed_cents > 0 ? `${dollars(p.owed_cents)} still owed` : null;
  if (!p || p.charged_cents === 0) return owed ? `nothing paid yet · ${owed}` : "no Stripe payments found";
  const paid = p.refunded_cents === 0 ? `${dollars(p.charged_cents)} paid` : `${dollars(p.charged_cents)} charged · ${dollars(p.refunded_cents)} refunded · net ${dollars(p.charged_cents - p.refunded_cents)}`;
  return owed ? `${paid} · ${owed}` : paid;
}
