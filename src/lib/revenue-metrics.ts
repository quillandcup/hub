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
  /** Customers whose membership is paused with neither a hiatus nor a program, but comped or given supported access in the Hub. */
  coveredPausedMembers: number;
  coveredPausedMrrCents: number;
  /** Customers whose membership is paused with neither a hiatus, a program, a comp, supported access nor a gift in the Hub today: worth a look. */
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

/** Why the Hub expects no payment for a paused membership that is neither a hiatus nor a program. */
export type PauseCover = "comp" | "supported" | "gift";

const asObject = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
const asNumber = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) ? value : null);

/** Whether `pause_collection` is set. It is a Stripe object when paused; SQL NULL or JSON `null` when not. */
export function isCollectionPaused(pauseCollection: Json | null | undefined): boolean {
  return asObject(pauseCollection) !== null;
}

/** How many months one billing interval is (a year is 12, a week 12/52). */
export function monthsPerInterval(interval: unknown, count: unknown): number | null {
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
 * includes membership covers today). A pause with neither is covered when `coveredNow` has a reason for it (a comp,
 * supported access, a gift), and unexplained when it has none: the billing reconciliation lists those people. A
 * customer with a charged and a paused subscription is paying.
 */
export function computeRevenueNow(
  subscriptions: readonly RevenueSubscription[],
  hub: { onHiatusNow: ReadonlySet<string>; inProgramNow: ReadonlySet<string>; coveredNow?: ReadonlyMap<string, PauseCover> }
): RevenueNow {
  const running = subscriptions.filter((s) => LIVE_STATUSES.has(s.status));
  const members = running.filter((s) => s.membership);
  const charged = members.filter((s) => !s.paused && s.monthlyCents > 0);
  const payingCustomers = new Set(charged.map((s) => s.customerId));
  const paused = members.filter((s) => s.paused && !payingCustomers.has(s.customerId));
  const hiatus = paused.filter((s) => hub.onHiatusNow.has(s.customerId));
  const programPaused = paused.filter((s) => !hub.onHiatusNow.has(s.customerId) && hub.inProgramNow.has(s.customerId));
  const neither = paused.filter((s) => !hub.onHiatusNow.has(s.customerId) && !hub.inProgramNow.has(s.customerId));
  const coverOf = (customerId: string) => hub.coveredNow?.get(customerId) ?? null;
  const covered = neither.filter((s) => coverOf(s.customerId) !== null);
  const unexplained = neither.filter((s) => coverOf(s.customerId) === null);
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
    coveredPausedMembers: customers(covered),
    coveredPausedMrrCents: sum(covered),
    unexplainedPausedMembers: customers(unexplained),
    unexplainedPausedMrrCents: sum(unexplained),
    paymentPlans: plans.length,
    paymentPlanMrrCents: sum(plans),
    stripeMrrCents: sum(running),
    stripeSubscriptions: running.length,
  };
}

/** A running retreat, course or program payment plan, and when it is expected to end. */
export interface PaymentPlan {
  subscriptionId: string;
  customerId: string;
  /** The product's name, else the Kajabi offer's, else null. */
  name: string | null;
  monthlyCents: number;
  /** When it started (ISO), or null. */
  startedAt: string | null;
  /** When it is expected to end (ISO): Stripe's `cancel_at`, else the last of the instalments the Kajabi offer describes; null when neither says. */
  endsAt: string | null;
  /** Instalments paid so far, and how many there are in all (null when unknown). */
  paid: number;
  instalments: number | null;
  /** Stripe has it past due: an instalment is owed and not paid. */
  pastDue: boolean;
}

/** "6 monthly payments of $67.00 USD" → 6, from a Kajabi offer's price description. */
export function instalmentsOf(priceDescription: unknown): number | null {
  const match = typeof priceDescription === "string" ? /(\d+)\s+(?:monthly\s+)?payments?\b/i.exec(priceDescription) : null;
  return match ? Number(match[1]) : null;
}

/** The instant `count` billing intervals after `startMs`, by calendar month (in UTC, as Stripe bills). */
const addMonths = (startMs: number, months: number) => {
  const d = new Date(startMs);
  const whole = Math.floor(months);
  const shifted = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + whole, d.getUTCDate(), d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds()));
  return shifted.getTime() + (months - whole) * 30.4375 * 24 * 60 * 60 * 1000;
};

const HALF_DAY_MS = 12 * 60 * 60 * 1000;
/** No plan has more instalments than this; a guard against a nonsense `cancel_at`. */
const MAX_INSTALMENTS = 240;

/**
 * How many instalments a plan bills before Stripe cancels it at `cancelAtMs`: one on its billing anchor, then one every
 * interval while the next billing day comes before the cancellation (half a day's slack, so a `cancel_at` set to the
 * very instant of a billing day doesn't count it). At least one; null when the cancellation is not after the anchor.
 */
export function instalmentsUntil(anchorMs: number, cancelAtMs: number, intervalMonths: number): number | null {
  if (!(cancelAtMs > anchorMs) || !(intervalMonths > 0)) return null;
  let n = 1;
  while (n < MAX_INSTALMENTS && addMonths(anchorMs, n * intervalMonths) < cancelAtMs - HALF_DAY_MS) n++;
  return n;
}

/**
 * The running payment plans (live subscriptions that are not the membership), with their expected end: Stripe's
 * `cancel_at` when set, else the start plus one interval for each instalment after the first that the Kajabi offer's
 * price description gives ("6 monthly payments"). The number of instalments comes from that description, else from
 * the billing anchor up to `cancel_at` (`instalmentsUntil`). Sorted by expected end, unknown last.
 */
export function runningPaymentPlans(input: {
  subscriptions: readonly (SubscriptionRowInput & { created_at_stripe?: string | null })[];
  membershipProductIds: ReadonlySet<string>;
  productNames: ReadonlyMap<string, string>;
  /** Kajabi offers by id: name and price description. */
  offers: ReadonlyMap<string, { name: string | null; priceDescription: unknown }>;
  /** How many payments each subscription has had. */
  paidCounts: ReadonlyMap<string, number>;
  nowMs: number;
}): PaymentPlan[] {
  const plans = input.subscriptions.flatMap((row) => {
    if (!LIVE_STATUSES.has(row.status)) return [];
    const products = productIdsOf(row.data);
    if (products.some((id) => input.membershipProductIds.has(id))) return [];
    const data = asObject(row.data) ?? {};
    const offerId = asObject(data.metadata)?.kjb_offer_id ?? asObject(data.metadata)?.platform_product_ID;
    const offer = typeof offerId === "string" ? input.offers.get(offerId) : undefined;
    const startSeconds = asNumber(data.start_date);
    const startMs = startSeconds !== null ? startSeconds * 1000 : row.created_at_stripe ? Date.parse(row.created_at_stripe) : null;
    const cancelAt = asNumber(data.cancel_at);
    const items = asObject(data.items)?.data;
    const price = asObject(asObject(Array.isArray(items) ? items[0] : null)?.price) ?? asObject(data.plan);
    const recurring = asObject(price?.recurring);
    const interval = monthsPerInterval(recurring?.interval ?? price?.interval, recurring?.interval_count ?? price?.interval_count) ?? 1;
    const anchorSeconds = asNumber(data.billing_cycle_anchor);
    const anchorMs = anchorSeconds !== null ? anchorSeconds * 1000 : startMs;
    // The Kajabi offer says how many; a plan made in Stripe (no offer) says when it stops, which gives the count.
    const instalments = instalmentsOf(offer?.priceDescription) ?? (cancelAt !== null && anchorMs !== null ? instalmentsUntil(anchorMs, cancelAt * 1000, interval) : null);
    const endsMs = cancelAt !== null ? cancelAt * 1000 : startMs !== null && instalments !== null ? addMonths(startMs, (instalments - 1) * interval) : null;
    const name = products.map((id) => input.productNames.get(id)).find((n) => !!n) ?? offer?.name ?? null;
    return [
      {
        subscriptionId: row.stripe_subscription_id,
        customerId: row.stripe_customer_id,
        name,
        monthlyCents: monthlyAmountCents(row.data, input.nowMs),
        startedAt: startMs !== null ? new Date(startMs).toISOString() : null,
        endsAt: endsMs !== null ? new Date(endsMs).toISOString() : null,
        paid: input.paidCounts.get(row.stripe_subscription_id) ?? 0,
        instalments,
        pastDue: row.status === "past_due",
      },
    ];
  });
  const endOf = (p: PaymentPlan) => (p.endsAt ? Date.parse(p.endsAt) : Infinity);
  return plans.sort((a, b) => endOf(a) - endOf(b) || (a.subscriptionId < b.subscriptionId ? -1 : 1));
}

/** The running payment plans of one kind: the same plan, price, start month and expected end month, however many people hold it. */
export interface PaymentPlanGroup {
  key: string;
  name: string | null;
  /** The price a month of one plan. */
  monthlyCents: number;
  /** How many people (Stripe customers) hold it, and how many plans (subscriptions) that is. */
  people: number;
  plans: number;
  /** What all of them bring in a month. */
  totalMonthlyCents: number;
  /** The earliest start and latest expected end (ISO); `sameStartDay`/`sameEndDay` when every plan agrees on the day. */
  startedAt: string | null;
  sameStartDay: boolean;
  endsAt: string | null;
  sameEndDay: boolean;
  /** The fewest and most instalments paid across the plans, and how many there are in all (null when unknown). */
  paidMin: number;
  paidMax: number;
  instalments: number | null;
  /** How many of the plans Stripe has past due. */
  pastDue: number;
}

/**
 * Groups running payment plans that are the same plan bought around the same time: same name, price a month, number
 * of instalments, and start and expected end month (in `timeZone`). Plans are per subscription and show no person, so
 * two people on one plan would otherwise read as a duplicate row. Keeps the order of the input (by expected end).
 */
export function groupPaymentPlans(plans: readonly PaymentPlan[], timeZone: string): PaymentPlanGroup[] {
  const month = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit" });
  const day = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" });
  const monthOf = (iso: string | null) => (iso ? month.format(new Date(iso)) : "");
  const dayOf = (iso: string | null) => (iso ? day.format(new Date(iso)) : "");
  const groups = new Map<string, { group: PaymentPlanGroup; customers: Set<string>; startDays: Set<string>; endDays: Set<string> }>();
  for (const p of plans) {
    const key = [p.name ?? "", p.monthlyCents, p.instalments ?? "", monthOf(p.startedAt), monthOf(p.endsAt)].join("\u0000");
    let entry = groups.get(key);
    if (!entry) {
      entry = {
        group: { key, name: p.name, monthlyCents: p.monthlyCents, people: 0, plans: 0, totalMonthlyCents: 0, startedAt: p.startedAt, sameStartDay: true, endsAt: p.endsAt, sameEndDay: true, paidMin: p.paid, paidMax: p.paid, instalments: p.instalments, pastDue: 0 },
        customers: new Set(),
        startDays: new Set(),
        endDays: new Set(),
      };
      groups.set(key, entry);
    }
    const { group } = entry;
    entry.customers.add(p.customerId);
    entry.startDays.add(dayOf(p.startedAt));
    entry.endDays.add(dayOf(p.endsAt));
    group.plans += 1;
    group.people = entry.customers.size;
    group.totalMonthlyCents += p.monthlyCents;
    if (p.startedAt && (!group.startedAt || p.startedAt < group.startedAt)) group.startedAt = p.startedAt;
    if (p.endsAt && (!group.endsAt || p.endsAt > group.endsAt)) group.endsAt = p.endsAt;
    group.sameStartDay = entry.startDays.size === 1;
    group.sameEndDay = entry.endDays.size === 1;
    group.paidMin = Math.min(group.paidMin, p.paid);
    group.paidMax = Math.max(group.paidMax, p.paid);
    if (p.pastDue) group.pastDue += 1;
  }
  return [...groups.values()].map((e) => e.group);
}

/**
 * The instalments paid, in plain words: "6 of 10", "5–6 of 10" when the plans of a group differ, "4 so far" when the
 * total is unknown, and "past due" (or "1 past due" in a group of several) when Stripe says an instalment is owed.
 */
export function paidLabel(group: Pick<PaymentPlanGroup, "paidMin" | "paidMax" | "instalments" | "pastDue" | "plans">): string {
  const paid = group.paidMin === group.paidMax ? String(group.paidMin) : `${group.paidMin}–${group.paidMax}`;
  const base = group.instalments === null ? `${paid} so far` : `${paid} of ${group.instalments}`;
  if (group.pastDue === 0) return base;
  return `${base}, ${group.plans === 1 ? "past due" : `${group.pastDue} past due`}`;
}
