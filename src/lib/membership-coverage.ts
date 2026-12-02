/**
 * Membership that no Kajabi stint backs, from the two first-class sources that replaced the old status overrides
 * (`member_status_overrides`, dropped in 20271206100000):
 *
 * - **Sponsored access** (`sponsored_access`, kind comped, gifted or scholarship): a membership period someone else paid
 *   for. The member is a member for every Eastern day of the period, both ends included.
 * - **A membership subscription made directly in Stripe**: a subscription whose item is a membership product
 *   (`MEMBERSHIP_PRODUCT_NAMES`, the products the billing reconciliation reads) and that Kajabi did not create (no
 *   Kajabi metadata: `hasKajabiMetadata`). Kajabi's own subscriptions are already its purchases, so they are its stints and
 *   are not counted twice. Such a subscription covers from the Eastern day it was created; while it is live (active,
 *   trialing or past due: `LIVE_STRIPE_STATUSES`) and not paused it is open-ended, so its member is active today. A paused
 *   one covers up to today and no further (a member on a paused subscription is not active; a hiatus says why), and an
 *   ended one up to the day it ended.
 *
 * - **Membership granted in Kajabi** (`src/lib/granted-membership.ts`): a holder of a membership offer with no purchase
 *   of it (Kajabi's purchases list leaves out what staff grant), from the grant day, open while the grant stands.
 *
 * The members processing (`/api/process/members`, `reprocess_members_atomic`), the membership timeline and tenure, the
 * Hedgieversaries and the Revenue & Churn counts all read these windows, so "active" means the same thing everywhere.
 * docs/architecture/BILLING_RECONCILIATION.md, "Sponsored access" and "Membership paid directly in Stripe".
 */
import { hasKajabiMetadata } from "@/lib/kajabi-charge-metadata";
import { subscriptionItems } from "@/lib/event-stripe-products";
import { LIVE_STRIPE_STATUSES } from "@/lib/stripe-customer-link";
import { addDays, orgYmd } from "@/lib/org-week";
import type { SponsoredAccess } from "@/lib/sponsored-access";

/**
 * A stretch of membership no Kajabi stint backs. `start` is the first Eastern day covered; `end` the first day NOT
 * covered (exclusive), null while open. `label` says where it comes from ("Comped", "Paid in Stripe").
 */
export interface CoverageWindow {
  start: string;
  end: string | null;
  label: string;
  /** Where it comes from. */
  source: "sponsored" | "direct_stripe" | "granted";
}

/** What is read of a Stripe subscription: the bronze row's columns the rule needs. */
export interface CoverageSubscription {
  stripe_customer_id: string;
  status: string | null;
  created_at_stripe: string | null;
  canceled_at: string | null;
  pause_collection?: unknown;
  data: unknown;
}

const KIND_WORD = { comped: "Comped", gifted: "Gifted", scholarship: "Scholarship" } as const;
export const DIRECT_STRIPE_LABEL = "Paid in Stripe";

const record = (data: unknown): Record<string, unknown> => (data && typeof data === "object" && !Array.isArray(data) ? (data as Record<string, unknown>) : {});

/** Whether the subscription's collection is paused (the column, or the raw record's `pause_collection`). */
export function isPausedSubscription(sub: Pick<CoverageSubscription, "pause_collection" | "data">): boolean {
  const pause = sub.pause_collection ?? record(sub.data).pause_collection;
  return pause !== null && pause !== undefined && typeof pause === "object";
}

/** A membership subscription that Kajabi did not create: one of its items is a membership product, and it carries no Kajabi metadata. */
export function isDirectStripeMembership(sub: Pick<CoverageSubscription, "data">, membershipProductIds: ReadonlySet<string>): boolean {
  if (hasKajabiMetadata(sub.data)) return false;
  return subscriptionItems(sub.data).some((item) => item.productId !== null && membershipProductIds.has(item.productId));
}

/** A direct Stripe membership subscription that makes its member active today: live and not paused. */
export function isLiveDirectStripeMembership(sub: CoverageSubscription, membershipProductIds: ReadonlySet<string>): boolean {
  return isDirectStripeMembership(sub, membershipProductIds) && LIVE_STRIPE_STATUSES.has(sub.status ?? "") && !isPausedSubscription(sub);
}

/** When the subscription ended, from the raw record (`ended_at`, Unix seconds), else when it was canceled. */
function endedAt(sub: CoverageSubscription): string | null {
  const ended = record(sub.data).ended_at;
  if (typeof ended === "number") return new Date(ended * 1000).toISOString();
  return sub.canceled_at;
}

/**
 * The window a direct Stripe membership subscription covers, as of the Eastern day `today`; null for any other
 * subscription, or one that covers no whole day.
 */
export function directStripeWindow(sub: CoverageSubscription, membershipProductIds: ReadonlySet<string>, today: string): CoverageWindow | null {
  if (!sub.created_at_stripe || !isDirectStripeMembership(sub, membershipProductIds)) return null;
  const start = orgYmd(new Date(sub.created_at_stripe));
  const live = LIVE_STRIPE_STATUSES.has(sub.status ?? "");
  let end: string | null;
  if (live && !isPausedSubscription(sub)) end = null;
  else if (live) end = today;
  else {
    const ended = endedAt(sub);
    end = ended ? orgYmd(new Date(ended)) : null;
    if (end === null) return null;
  }
  if (end !== null && end <= start) return null;
  return { start, end, label: DIRECT_STRIPE_LABEL, source: "direct_stripe" };
}

/** Every direct Stripe membership window, per Stripe customer. */
export function directStripeWindowsByCustomer(
  subscriptions: readonly CoverageSubscription[],
  membershipProductIds: ReadonlySet<string>,
  today: string
): Map<string, CoverageWindow[]> {
  const byCustomer = new Map<string, CoverageWindow[]>();
  for (const sub of subscriptions) {
    const window = directStripeWindow(sub, membershipProductIds, today);
    if (window) byCustomer.set(sub.stripe_customer_id, [...(byCustomer.get(sub.stripe_customer_id) ?? []), window]);
  }
  return byCustomer;
}

/** The label of a sponsored membership period: who paid, and what it was in exchange for ("Comped, in exchange for hosting"). */
export function sponsoredLabel(row: Pick<SponsoredAccess, "kind" | "inExchangeFor">): string {
  const word = KIND_WORD[row.kind] ?? "Comped";
  return row.inExchangeFor ? `${word}, in exchange for ${row.inExchangeFor}` : word;
}

/** The membership periods of sponsored access as windows (purchases are not membership and are left out). */
export function sponsoredMembershipWindows(rows: readonly SponsoredAccess[]): CoverageWindow[] {
  return rows.flatMap((row) =>
    row.covers === "membership" && row.startsOn ? [{ start: row.startsOn, end: row.endsOn ? addDays(row.endsOn, 1) : null, label: sponsoredLabel(row), source: "sponsored" as const }] : []
  );
}

/** Whether a window covers the Eastern day. */
export function coversDay(window: Pick<CoverageWindow, "start" | "end">, day: string): boolean {
  return window.start <= day && (window.end === null || day < window.end);
}
