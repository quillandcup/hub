/**
 * What the membership brings in now, from the Stripe subscriptions we import (Bronze), counted the way the owner
 * wants rather than the way Stripe's Billing analytics does. Pure: the loader (`src/lib/revenue-metrics-loader.ts`)
 * reads the rows. Architecture notes: docs/architecture/REVENUE_INSIGHT.md.
 *
 * Where it differs from Stripe:
 * - A paused membership subscription (`pause_collection` set) is charged nothing, but Stripe counts it in MRR and
 *   active subscribers. It is paused for one of two reasons: the member is on hiatus, or her membership is covered by
 *   a program that includes it (a member who joins such a program has her membership paused). Which one comes from
 *   the Hub (its hiatuses and program enrollments), not from Stripe; a pause the Hub explains neither way is shown apart.
 * - Only the membership products count (`MEMBERSHIP_PRODUCT_NAMES`); retreat, course and program payment plans are
 *   subscriptions too, and Stripe counts them in MRR, but they are instalments that end by design.
 */
import type { Json } from "@/lib/data/database.types";

/** The statuses Stripe counts in MRR and active subscribers. */
const LIVE_STATUSES = new Set(["active", "past_due"]);

/** One Stripe subscription as the calculation needs it. */
export interface RevenueSubscription {
  id: string;
  customerId: string;
  status: string;
  /** Payment collection is paused now (`pause_collection` set). */
  paused: boolean;
  /** Its list price per month in cents, after a lasting discount; 0 for a free plan. */
  monthlyCents: number;
  /** A membership product (not a payment plan). */
  membership: boolean;
}

export interface RevenueNow {
  /** Customers with a running membership subscription that is charged (not paused, price above zero). */
  payingMembers: number;
  payingMrrCents: number;
  /** Customers whose membership is paused and whom the Hub has on hiatus today. */
  hiatusMembers: number;
  /** What their paused subscriptions list per month, though nothing is collected. */
  hiatusMrrCents: number;
  /** Customers whose membership is paused because a program that includes membership covers it now. */
  programPausedMembers: number;
  programPausedMrrCents: number;
  /** Customers whose membership is paused with neither a hiatus nor a program in the Hub today: worth a look. */
  unexplainedPausedMembers: number;
  unexplainedPausedMrrCents: number;
  /** Running subscriptions for other products (retreat, course and program payment plans). */
  paymentPlans: number;
  paymentPlanMrrCents: number;
  /** What Stripe reports as MRR: every active or past-due subscription, paused or not, membership or not. */
  stripeMrrCents: number;
  /** What Stripe reports as active subscriptions (active or past due). */
  stripeSubscriptions: number;
}

const asObject = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
const asNumber = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) ? value : null);

/** Whether `pause_collection` is set. It is a Stripe object when paused; SQL NULL or JSON `null` when not. */
export function isCollectionPaused(pauseCollection: Json | null | undefined): boolean {
  return asObject(pauseCollection) !== null;
}

/** How many months one billing interval is (a year is 12, a week 12/52). */
function monthsPerInterval(interval: unknown, count: unknown): number | null {
  const n = asNumber(count) ?? 1;
  if (n <= 0) return null;
  switch (interval) {
    case "month":
      return n;
    case "year":
      return 12 * n;
    case "week":
      return (n * 12) / 52;
    case "day":
      return (n * 12) / 365;
    default:
      return null;
  }
}

/** The unit price in cents of a Stripe price or plan (`unit_amount`, or the older `amount`). */
const unitAmountOf = (price: Record<string, unknown>): number | null => {
  const amount = asNumber(price.unit_amount) ?? asNumber(price.amount);
  if (amount !== null) return amount;
  const decimal = typeof price.unit_amount_decimal === "string" ? Number(price.unit_amount_decimal) : NaN;
  return Number.isFinite(decimal) ? decimal : null;
};

/**
 * The coupons that lower every invoice of the subscription: `discount` (Stripe's older single field) and `discounts`
 * when expanded to objects. A coupon that applies once does not change the recurring price, nor one that has ended.
 * An unexpanded discount (only its id) can't be read and is left out.
 */
function lastingCoupons(data: Record<string, unknown>, nowMs: number): Record<string, unknown>[] {
  const discounts = [data.discount, ...(Array.isArray(data.discounts) ? data.discounts : [])].map(asObject).filter((d): d is Record<string, unknown> => d !== null);
  const seen = new Set<unknown>();
  return discounts.flatMap((discount) => {
    if (discount.id !== undefined && seen.has(discount.id)) return [];
    seen.add(discount.id);
    const coupon = asObject(discount.coupon) ?? asObject(asObject(discount.source)?.coupon);
    if (!coupon || coupon.duration === "once") return [];
    const end = asNumber(discount.end);
    if (end !== null && end * 1000 <= nowMs) return [];
    return [coupon];
  });
}

/**
 * The subscription's price per month in cents: each item's unit price times its quantity, divided by the months its
 * interval covers (a yearly plan is a twelfth), less a lasting coupon (a percentage, then a fixed amount per interval).
 * Falls back to the older `plan` and `quantity` fields when there are no items. Never below zero.
 */
export function monthlyAmountCents(rawData: Json | null | undefined, nowMs: number): number {
  const data = asObject(rawData);
  if (!data) return 0;
  const items = asObject(data.items)?.data;
  const lines = (Array.isArray(items) ? items : [])
    .map(asObject)
    .filter((i): i is Record<string, unknown> => i !== null)
    .map((item) => ({ price: asObject(item.price) ?? asObject(item.plan), quantity: asNumber(item.quantity) ?? 1 }));
  if (lines.length === 0) {
    const plan = asObject(data.plan);
    if (plan) lines.push({ price: plan, quantity: asNumber(data.quantity) ?? 1 });
  }
  let total = 0;
  let firstMonths: number | null = null;
  for (const { price, quantity } of lines) {
    if (!price) continue;
    const recurring = asObject(price.recurring);
    const months = monthsPerInterval(recurring?.interval ?? price.interval, recurring?.interval_count ?? price.interval_count);
    const unit = unitAmountOf(price);
    if (months === null || unit === null) continue;
    firstMonths ??= months;
    total += (unit * quantity) / months;
  }
  for (const coupon of lastingCoupons(data, nowMs)) {
    const percent = asNumber(coupon.percent_off);
    const amountOff = asNumber(coupon.amount_off);
    if (percent !== null) total *= 1 - percent / 100;
    if (amountOff !== null && firstMonths !== null) total -= amountOff / firstMonths;
  }
  return Math.max(0, Math.round(total));
}

/** The product id of each item (a string, or an expanded product object). */
export function productIdsOf(rawData: Json | null | undefined): string[] {
  const data = asObject(rawData);
  if (!data) return [];
  const items = asObject(data.items)?.data;
  const prices = (Array.isArray(items) ? items : []).map((i) => asObject(asObject(i)?.price) ?? asObject(asObject(i)?.plan));
  if (prices.length === 0) prices.push(asObject(data.plan));
  return prices.flatMap((price) => {
    const product = price?.product;
    if (typeof product === "string") return [product];
    const id = asObject(product)?.id;
    return typeof id === "string" ? [id] : [];
  });
}

/** What the calculation reads of a `bronze.stripe_subscriptions` row. */
export interface SubscriptionRowInput {
  stripe_subscription_id: string;
  stripe_customer_id: string;
  status: string;
  pause_collection: Json | null;
  data: Json | null;
}

/** A stored subscription as the calculation's input. */
export function toRevenueSubscription(row: SubscriptionRowInput, membershipProductIds: ReadonlySet<string>, nowMs: number): RevenueSubscription {
  const data = asObject(row.data) ?? {};
  return {
    id: row.stripe_subscription_id,
    customerId: row.stripe_customer_id,
    status: row.status,
    paused: isCollectionPaused(row.pause_collection) || isCollectionPaused(data.pause_collection as Json),
    monthlyCents: monthlyAmountCents(row.data, nowMs),
    membership: productIdsOf(row.data).some((id) => membershipProductIds.has(id)),
  };
}

/**
 * The figures for now. Why a membership is paused comes from the Hub, by the Stripe customers of its members:
 * `onHiatusNow` (a hiatus covers today; it wins, as on the membership timeline) and `inProgramNow` (a program that
 * includes membership covers today). A pause with neither is counted apart. A customer with a charged and a paused
 * subscription is paying.
 */
export function computeRevenueNow(
  subscriptions: readonly RevenueSubscription[],
  hub: { onHiatusNow: ReadonlySet<string>; inProgramNow: ReadonlySet<string> }
): RevenueNow {
  const running = subscriptions.filter((s) => LIVE_STATUSES.has(s.status));
  const members = running.filter((s) => s.membership);
  const charged = members.filter((s) => !s.paused && s.monthlyCents > 0);
  const payingCustomers = new Set(charged.map((s) => s.customerId));
  const paused = members.filter((s) => s.paused && !payingCustomers.has(s.customerId));
  const hiatus = paused.filter((s) => hub.onHiatusNow.has(s.customerId));
  const programPaused = paused.filter((s) => !hub.onHiatusNow.has(s.customerId) && hub.inProgramNow.has(s.customerId));
  const unexplained = paused.filter((s) => !hub.onHiatusNow.has(s.customerId) && !hub.inProgramNow.has(s.customerId));
  const plans = running.filter((s) => !s.membership);
  const sum = (list: RevenueSubscription[]) => list.reduce((total, s) => total + s.monthlyCents, 0);
  const customers = (list: RevenueSubscription[]) => new Set(list.map((s) => s.customerId)).size;
  return {
    payingMembers: payingCustomers.size,
    payingMrrCents: sum(charged),
    hiatusMembers: customers(hiatus),
    hiatusMrrCents: sum(hiatus),
    programPausedMembers: customers(programPaused),
    programPausedMrrCents: sum(programPaused),
    unexplainedPausedMembers: customers(unexplained),
    unexplainedPausedMrrCents: sum(unexplained),
    paymentPlans: plans.length,
    paymentPlanMrrCents: sum(plans),
    stripeMrrCents: sum(running),
    stripeSubscriptions: running.length,
  };
}
