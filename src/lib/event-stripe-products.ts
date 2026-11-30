import type { Repos } from "@/lib/data/repos";
import type { StripeInvoiceRow, StripeProductWithData } from "@/lib/data/billing";
import { kajabiOfferIdOf } from "@/lib/kajabi-charge-metadata";
import { offerNameKey } from "@/lib/event-stripe-payments";

/**
 * Stripe-only products: what staff sell by hand in the Stripe Dashboard (a retreat balance, a payment
 * plan) and that never existed in Kajabi. An event can link them next to its Kajabi offers.
 *
 * A product Kajabi made for one of its own offers must never be linked: its payments are already
 * reached through the Kajabi offer, and linking both would be the same sale twice. A product is
 * Kajabi's when any of these holds (checked against production: on every Kajabi product all three
 * agree, and none holds for a product made in Stripe):
 * - a subscription item on it has a Kajabi price (`subscription_plan_<kajabi id>`);
 * - a subscription with an item on it carries a Kajabi offer id in its metadata (`kjb_offer_id` or `platform_product_ID`);
 * - its name is a Kajabi offer's name (ignoring case, punctuation and spacing), the fallback for a
 *   Kajabi product nobody has subscribed to yet.
 */

/** The Kajabi price ids Kajabi gives the Stripe prices it creates. */
const KAJABI_PRICE_PREFIX = "subscription_plan_";

type SubscriptionData = { data: unknown };

/** The (price id, product id) of each item of a raw subscription. */
export function subscriptionItems(data: unknown): { priceId: string | null; productId: string | null }[] {
  const items = (data as { items?: { data?: unknown } } | null)?.items?.data;
  if (!Array.isArray(items)) return [];
  return items.map((item) => {
    const price = (item as { price?: { id?: unknown; product?: unknown } } | null)?.price;
    const product = price?.product;
    const productId = typeof product === "string" ? product : typeof (product as { id?: unknown } | null)?.id === "string" ? (product as { id: string }).id : null;
    return { priceId: typeof price?.id === "string" ? price.id : null, productId };
  });
}

/** For each product, the Kajabi offer ids its subscriptions carry and whether one of them has a Kajabi price. */
function kajabiSignsByProduct(subscriptions: SubscriptionData[]) {
  const signs = new Map<string, { offerIds: Set<string>; kajabiPrice: boolean }>();
  for (const s of subscriptions) {
    const offerId = kajabiOfferIdOf(s.data);
    for (const item of subscriptionItems(s.data)) {
      if (!item.productId) continue;
      const sign = signs.get(item.productId) ?? { offerIds: new Set<string>(), kajabiPrice: false };
      if (offerId) sign.offerIds.add(offerId);
      if (item.priceId?.startsWith(KAJABI_PRICE_PREFIX)) sign.kajabiPrice = true;
      signs.set(item.productId, sign);
    }
  }
  return signs;
}

/** The products Kajabi made for its offers (see the rule above). */
export function kajabiBackedProductIds(products: Pick<StripeProductWithData, "stripe_product_id" | "name">[], subscriptions: SubscriptionData[], kajabiOfferNames: string[]): Set<string> {
  const signs = kajabiSignsByProduct(subscriptions);
  const offerNames = new Set(kajabiOfferNames.map(offerNameKey));
  const backed = new Set<string>();
  for (const p of products) {
    const sign = signs.get(p.stripe_product_id);
    if ((sign && (sign.kajabiPrice || sign.offerIds.size > 0)) || offerNames.has(offerNameKey(p.name))) backed.add(p.stripe_product_id);
  }
  return backed;
}

/** The products whose payments a Kajabi offer reaches: its subscriptions carry the offer's id, or the product has the offer's name. */
export function productsOfOffer(offer: { kajabi_offer_id: string; name: string | null }, products: Pick<StripeProductWithData, "stripe_product_id" | "name">[], subscriptions: SubscriptionData[]): Set<string> {
  const signs = kajabiSignsByProduct(subscriptions);
  const name = offer.name ? offerNameKey(offer.name) : null;
  const ids = new Set<string>();
  for (const [productId, sign] of signs) if (sign.offerIds.has(offer.kajabi_offer_id)) ids.add(productId);
  for (const p of products) if (name && offerNameKey(p.name) === name) ids.add(p.stripe_product_id);
  return ids;
}

export type StripeProductLinkCheck = { ok: true } | { ok: false; status: 404 | 409; error: string };

/**
 * Whether a Stripe product may be linked to the event: it exists, Kajabi didn't make it, and none of the
 * event's linked Kajabi offers already reaches its payments. The route refuses otherwise, whatever the picker showed.
 */
export async function checkStripeProductLink(repos: Pick<Repos, "billing" | "events">, eventId: string, stripeProductId: string): Promise<StripeProductLinkCheck> {
  const [products, subscriptions, offerNames, links] = await Promise.all([
    repos.billing.stripeProductRows(),
    repos.billing.stripeSubscriptionRows(),
    repos.billing.kajabiOfferNames(),
    repos.events.offersOf(eventId),
  ]);
  const product = products.find((p) => p.stripe_product_id === stripeProductId);
  if (!product) return { ok: false, status: 404, error: "No such Stripe product" };
  if (links.length > 0) {
    const offers = await repos.billing.kajabiOffersByIds(links.map((l) => l.kajabi_offer_id));
    const covering = offers.find((o) => productsOfOffer(o, [product], subscriptions).has(stripeProductId));
    if (covering) return { ok: false, status: 409, error: `The Kajabi offer "${covering.name ?? "linked offer"}" on this event already covers this product's payments.` };
  }
  if (kajabiBackedProductIds([product], subscriptions, offerNames).has(stripeProductId)) {
    return { ok: false, status: 409, error: "Kajabi made this Stripe product for one of its offers. Link the Kajabi offer instead." };
  }
  return { ok: true };
}

/** The Stripe product linked to the event that a Kajabi offer would reach too, if any: linking the offer would count its payments twice. */
export async function stripeProductClashingWithOffer(repos: Pick<Repos, "billing" | "events">, eventId: string, kajabiOfferId: string): Promise<{ stripe_product_id: string; name: string } | null> {
  const linked = await repos.events.stripeProductIdsOf(eventId);
  if (linked.length === 0) return null;
  const [offers, products, subscriptions] = await Promise.all([repos.billing.kajabiOffersByIds([kajabiOfferId]), repos.billing.stripeProductRows(), repos.billing.stripeSubscriptionRows()]);
  const offer = offers[0];
  if (!offer) return null;
  const reached = productsOfOffer(offer, products, subscriptions);
  const clash = linked.find((id) => reached.has(id));
  if (!clash) return null;
  return { stripe_product_id: clash, name: products.find((p) => p.stripe_product_id === clash)?.name ?? clash };
}

/** An invoice that says someone bought the product: issued and not cancelled (a draft was never sent, a void one was cancelled). */
export const isPurchaseInvoice = (i: Pick<StripeInvoiceRow, "status">) => i.status !== "draft" && i.status !== "void";
