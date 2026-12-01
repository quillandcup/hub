/**
 * Membership revenue and churn from the Stripe subscriptions and invoices we import (Bronze), counted the way the
 * owner wants them rather than the way Stripe's Billing analytics does. Pure: the loader
 * (`src/lib/revenue-metrics-loader.ts`) reads the rows, this turns them into the figures on `/admin/insights/revenue`.
 * Architecture notes: docs/architecture/REVENUE_INSIGHT.md.
 *
 * Where it differs from Stripe:
 * - A member on hiatus has an `active` subscription with `pause_collection` set: Stripe counts her in MRR and in
 *   active subscribers although nothing is charged. Here she is "on hiatus", apart from the paying members.
 * - Only the membership products count (`MEMBERSHIP_PRODUCT_NAMES`); event and program payment plans are
 *   subscriptions too, and Stripe counts them in MRR, but they end by design.
 * - Churn is per customer: a customer leaves when she has no membership subscription left. A cancellation followed
 *   by a new subscription for the same customer within `PLAN_SWITCH_DAYS` is a plan switch, not churn plus a new member.
 * - Whether someone was paying at a moment in the past is read from the invoices, since `pause_collection` is only
 *   the current state: the subscription's newest invoice at that moment says it (paid with money, or open and being
 *   collected: paying; draft, void or uncollectible: collection paused, on hiatus; paid with nothing: a trial or free).
 *
 * Months are Eastern calendar months (`ORG_TIMEZONE`).
 */
import { ORG_TIMEZONE } from "@/lib/config";
import { zonedTimeToUtc } from "@/lib/prickle-schedules";
import type { Json } from "@/lib/data/database.types";

/** A cancellation followed by a new subscription of the same customer within this many days is a plan switch. */
export const PLAN_SWITCH_DAYS = 14;
const SWITCH_MS = PLAN_SWITCH_DAYS * 24 * 60 * 60 * 1000;

/** The statuses Stripe counts in MRR and active subscribers. */
const LIVE_STATUSES = new Set(["active", "past_due"]);
/** Subscriptions that never started: their first payment failed and they expired (or are still waiting). */
const NEVER_STARTED = new Set(["incomplete", "incomplete_expired"]);

/** One Stripe subscription as the calculation needs it. */
export interface RevenueSubscription {
  id: string;
  customerId: string;
  status: string;
  /** When it started (ISO). */
  createdAt: string;
  /** When it ended (ISO), or null while it runs (a cancellation at the period end is still running). */
  endedAt: string | null;
  /** Payment collection is paused now (`pause_collection` set). The current state only. */
  paused: boolean;
  /** Its list price per month in cents, after a lasting discount; 0 for a free plan. */
  monthlyCents: number;
  /** A membership product (not an event or program payment plan). */
  membership: boolean;
}

/** One invoice of a subscription: only what says whether it was collected. */
export interface RevenueInvoice {
  subscriptionId: string;
  status: string;
  amountPaidCents: number;
  createdAt: string;
}

/** Where a customer stood at a moment: paying, on hiatus (collection paused), or on a trial or free period. */
export type BillingState = "paying" | "hiatus" | "free";

export interface RevenueNow {
  /** Customers with a running membership subscription that is charged (not paused, price above zero). */
  payingMembers: number;
  payingMrrCents: number;
  /** Customers whose only running membership subscriptions are paused. */
  hiatusMembers: number;
  /** What their subscriptions list per month, though nothing is collected. */
  hiatusMrrCents: number;
  /** Running subscriptions for other products (event and program payment plans). */
  otherSubscriptions: number;
  otherMrrCents: number;
  /** What Stripe reports as MRR: every active or past-due subscription, paused or not, membership or not. */
  stripeMrrCents: number;
  /** What Stripe reports as active subscriptions (active or past due). */
  stripeSubscriptions: number;
}

export interface Departure {
  customerId: string;
  /** When the last membership subscription ended (ISO). */
  endedAt: string;
  /** What she was doing just before: paying, on hiatus, or on a trial or free period. */
  from: BillingState;
}

export interface RevenueMonth {
  /** `YYYY-MM`, an Eastern calendar month. */
  month: string;
  /** The month is still running (counts to date). */
  partial: boolean;
  /** Customers paying at Eastern midnight on the first. */
  payingAtStart: number;
  /** Customers whose membership began this month (plan switches are not new). */
  joined: number;
  leftPaying: number;
  leftHiatus: number;
  leftFree: number;
  /** Cancellations followed by a new subscription within `PLAN_SWITCH_DAYS`: not churn. */
  planSwitches: number;
  /** leftPaying / payingAtStart, or null when nobody was paying at the start. */
  churnRate: number | null;
  /** Who left, oldest first. */
  departures: Departure[];
}

export interface RevenueMetrics {
  now: RevenueNow;
  /** The current month first, then the 12 complete months before it. */
  months: RevenueMonth[];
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
  const items = (asObject(data.items)?.data as unknown[] | undefined) ?? [];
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
  created_at_stripe: string | null;
  canceled_at: string | null;
  pause_collection: Json | null;
  data: Json | null;
}

/**
 * A stored subscription as the calculation's input, or null when it never started (no creation time, or `incomplete`)
 * The end is Stripe's `ended_at` (when it stopped), not `canceled_at` (when the cancellation was asked for, which can
 * be weeks earlier for a cancellation at the period end); `canceled_at` only when `ended_at` is missing on a canceled one.
 */
export function toRevenueSubscription(row: SubscriptionRowInput, membershipProductIds: ReadonlySet<string>, nowMs: number): RevenueSubscription | null {
  if (!row.created_at_stripe || NEVER_STARTED.has(row.status)) return null;
  const data = asObject(row.data) ?? {};
  const endedAtSeconds = asNumber(data.ended_at);
  const endedAt = endedAtSeconds !== null ? new Date(endedAtSeconds * 1000).toISOString() : row.status === "canceled" ? row.canceled_at : null;
  return {
    id: row.stripe_subscription_id,
    customerId: row.stripe_customer_id,
    status: row.status,
    createdAt: row.created_at_stripe,
    endedAt,
    paused: isCollectionPaused(row.pause_collection) || isCollectionPaused(data.pause_collection as Json),
    monthlyCents: monthlyAmountCents(row.data, nowMs),
    membership: productIdsOf(row.data).some((id) => membershipProductIds.has(id)),
  };
}

const ms = (iso: string) => Date.parse(iso);

const monthFormat = new Intl.DateTimeFormat("en-CA", { timeZone: ORG_TIMEZONE, year: "numeric", month: "2-digit" });

/** The Eastern calendar month (`YYYY-MM`) of an instant. */
export function easternMonth(instant: number | string): string {
  const parts = monthFormat.formatToParts(new Date(instant));
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}`;
}

/** The month `count` months before `month` (`YYYY-MM`). */
export function shiftMonth(month: string, count: number): string {
  const [y, m] = month.split("-").map(Number);
  const index = y * 12 + (m - 1) - count;
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, "0")}`;
}

/** The instant of Eastern midnight on the first of the month. */
export const monthStartMs = (month: string) => zonedTimeToUtc(`${month}-01`, "00:00", ORG_TIMEZONE).getTime();

/** How an invoice says the period it bills went: collected (or being collected), paused, or free. */
function invoiceState(invoice: RevenueInvoice): BillingState {
  if (invoice.status === "open") return "paying";
  if (invoice.status === "paid") return invoice.amountPaidCents > 0 ? "paying" : "free";
  return "hiatus"; // draft (kept as draft while paused), void, uncollectible
}

interface Span {
  customerId: string;
  start: number;
  /** Null while it runs. */
  end: number | null;
  subs: RevenueSubscription[];
}

const endOf = (sub: RevenueSubscription) => (sub.endedAt ? ms(sub.endedAt) : null);

/**
 * Each customer's memberships: their membership subscriptions joined into spans where one follows another within
 * `PLAN_SWITCH_DAYS`, with the plan switches found on the way (a span about to end, or just ended, that a new
 * subscription carries on).
 */
function buildSpans(subs: RevenueSubscription[]): { spans: Span[]; switches: { customerId: string; at: number }[] } {
  const byCustomer = new Map<string, RevenueSubscription[]>();
  for (const sub of subs) byCustomer.set(sub.customerId, [...(byCustomer.get(sub.customerId) ?? []), sub]);
  const spans: Span[] = [];
  const switches: { customerId: string; at: number }[] = [];
  for (const [customerId, list] of byCustomer) {
    list.sort((a, b) => ms(a.createdAt) - ms(b.createdAt) || a.id.localeCompare(b.id));
    let span: Span | null = null;
    for (const sub of list) {
      const start = ms(sub.createdAt);
      const end = endOf(sub);
      if (span && (span.end === null || start <= span.end + SWITCH_MS)) {
        const carriesOn = span.end !== null && start > span.end - SWITCH_MS && (end === null || end > span.end);
        if (carriesOn) switches.push({ customerId, at: span.end as number });
        span.end = span.end === null || end === null ? null : Math.max(span.end, end);
        span.subs.push(sub);
        continue;
      }
      span = { customerId, start, end, subs: [sub] };
      spans.push(span);
    }
  }
  return { spans, switches };
}

/**
 * Where a span's customer stood at an instant inside it: paying when any subscription running then was being
 * collected, on hiatus when one was paused, otherwise free. In a gap of a plan switch, as the last subscription
 * before the gap ended.
 */
function stateAt(span: Span, at: number, invoicesBySub: Map<string, RevenueInvoice[]>): BillingState {
  let running = span.subs.filter((s) => ms(s.createdAt) <= at && (endOf(s) === null || (endOf(s) as number) > at));
  let when = at;
  if (running.length === 0) {
    const ended = span.subs.filter((s) => endOf(s) !== null && (endOf(s) as number) <= at).sort((a, b) => (endOf(b) as number) - (endOf(a) as number));
    if (ended.length === 0) return "free";
    running = [ended[0]];
    when = (endOf(ended[0]) as number) - 1;
  }
  const states = running.map((sub) => {
    const invoices = invoicesBySub.get(sub.id) ?? [];
    // The newest invoice at that moment bills the period it falls in; before the first one, the first one does.
    const current = [...invoices].reverse().find((i) => ms(i.createdAt) <= when) ?? invoices[0];
    return current ? invoiceState(current) : "free";
  });
  if (states.includes("paying")) return "paying";
  if (states.includes("hiatus")) return "hiatus";
  return "free";
}

/** The figures for now (from the subscriptions as they are) and per Eastern month (from the history). */
export function computeRevenueMetrics(input: { subscriptions: RevenueSubscription[]; invoices: RevenueInvoice[]; nowMs: number; months?: number }): RevenueMetrics {
  const { subscriptions, invoices, nowMs } = input;
  const monthCount = input.months ?? 12;

  // --- Now: the subscriptions as Stripe has them today.
  const running = subscriptions.filter((s) => LIVE_STATUSES.has(s.status));
  const members = running.filter((s) => s.membership);
  const charged = members.filter((s) => !s.paused && s.monthlyCents > 0);
  const payingCustomers = new Set(charged.map((s) => s.customerId));
  const paused = members.filter((s) => s.paused);
  const hiatusCustomers = new Set(paused.map((s) => s.customerId).filter((c) => !payingCustomers.has(c)));
  const others = running.filter((s) => !s.membership);
  const sum = (list: RevenueSubscription[]) => list.reduce((total, s) => total + s.monthlyCents, 0);
  const now: RevenueNow = {
    payingMembers: payingCustomers.size,
    payingMrrCents: sum(charged),
    hiatusMembers: hiatusCustomers.size,
    hiatusMrrCents: sum(paused),
    otherSubscriptions: others.length,
    otherMrrCents: sum(others),
    stripeMrrCents: sum(running),
    stripeSubscriptions: running.length,
  };

  // --- History: membership spans per customer, and what the invoices say about each moment.
  const membershipSubs = subscriptions.filter((s) => s.membership && ms(s.createdAt) <= nowMs);
  const subIds = new Set(membershipSubs.map((s) => s.id));
  const invoicesBySub = new Map<string, RevenueInvoice[]>();
  for (const invoice of [...invoices].sort((a, b) => ms(a.createdAt) - ms(b.createdAt))) {
    if (!subIds.has(invoice.subscriptionId)) continue;
    invoicesBySub.set(invoice.subscriptionId, [...(invoicesBySub.get(invoice.subscriptionId) ?? []), invoice]);
  }
  const { spans, switches } = buildSpans(membershipSubs);

  const current = easternMonth(nowMs);
  const months: RevenueMonth[] = Array.from({ length: monthCount + 1 }, (_, i) => {
    const month = shiftMonth(current, i);
    const start = monthStartMs(month);
    const payingAtStart = new Set(
      spans.filter((s) => s.start <= start && (s.end === null || s.end > start) && stateAt(s, start, invoicesBySub) === "paying").map((s) => s.customerId)
    ).size;
    const joined = spans.filter((s) => easternMonth(s.start) === month).length;
    const departures: Departure[] = spans
      .filter((s) => s.end !== null && s.end <= nowMs && easternMonth(s.end) === month)
      .sort((a, b) => (a.end as number) - (b.end as number))
      .map((s) => ({ customerId: s.customerId, endedAt: new Date(s.end as number).toISOString(), from: stateAt(s, (s.end as number) - 1, invoicesBySub) }));
    const count = (from: BillingState) => departures.filter((d) => d.from === from).length;
    const leftPaying = count("paying");
    return {
      month,
      partial: i === 0,
      payingAtStart,
      joined,
      leftPaying,
      leftHiatus: count("hiatus"),
      leftFree: count("free"),
      planSwitches: switches.filter((w) => w.at <= nowMs && easternMonth(w.at) === month).length,
      churnRate: payingAtStart > 0 ? leftPaying / payingAtStart : null,
      departures,
    };
  });

  return { now, months };
}
