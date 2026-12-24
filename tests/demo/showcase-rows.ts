/**
 * Row builders for the showcase seed: Kajabi (Bronze) rows from a member's stints, and the Stripe (Bronze) billing
 * of the showcase member. Pure: they take "now" and return plain objects, so the shapes and the edge cases (a
 * member who cancelled and came back, billing paused by a hiatus, a failed payment that was retried) are tested
 * without a database. The seed writes them; the app's own `/api/process/members` turns them into members, status
 * and membership history, the way production does.
 */

/** The community member the showcase screens are about (the host persona). */
export const SHOWCASE_MEMBER_EMAIL = "hazel.hosting@example.com";

import { INSTAGRAM_CUSTOM_FIELD_HANDLE } from "@/lib/kajabi/profile-fields";
import { COMMUNITY } from "@/lib/data/profiles/community";
import type { ShowcaseMember } from "./showcase-cast";

const DAY = 86_400_000;

/** An instant `daysAgo` days before `now` (negative: after), at the same time of day. */
export function daysAgoIso(now: Date, daysAgo: number): string {
  return new Date(now.getTime() - daysAgo * DAY).toISOString();
}

/** The membership offer every showcase purchase is for: a subscription, no trial, named the way production names it. */
export const MEMBERSHIP_OFFER = { id: "demo-offer-membership", name: "Quill & Cup Membership" } as const;

/** What the monthly membership costs in the demo, in cents. */
export const MEMBERSHIP_PRICE_CENTS = 2900;

export interface KajabiStint {
  /** Days before today the membership began. */
  startDaysAgo: number;
  /** Days before today it ended; null while it is still running. */
  endDaysAgo: number | null;
}

export interface KajabiInput {
  key: string;
  name: string;
  email: string;
  bio: string;
  tags: string[];
  /** The handle in the contact's "Instagram Handle" field. */
  instagram?: string;
  /** Days before today the contact was created. */
  createdDaysAgo: number;
  /** Membership stints, oldest first. Empty for a lead. */
  stints: KajabiStint[];
  /** The contact and customer rows already exist (the demo member's, with her profile links): write only the purchases. */
  purchasesOnly?: boolean;
  /** Overrides for the Kajabi ids, when other code already wrote the contact and customer. */
  contactId?: string;
  customerId?: string;
}

export interface KajabiRows {
  offers: Record<string, unknown>[];
  contacts: Record<string, unknown>[];
  customers: Record<string, unknown>[];
  purchases: Record<string, unknown>[];
}

export const contactIdFor = (m: Pick<KajabiInput, "key" | "contactId">) => m.contactId ?? `demo-contact-${m.key}`;
export const customerIdFor = (m: Pick<KajabiInput, "key" | "customerId">) => m.customerId ?? `demo-customer-${m.key}`;

/** The Kajabi side of a set of members: the offer, a contact for everyone, a customer and purchases for everyone who ever subscribed. */
export function kajabiRows(inputs: KajabiInput[], now: Date): KajabiRows {
  const importedAt = now.toISOString();
  const rows: KajabiRows = {
    offers: [
      {
        kajabi_offer_id: MEMBERSHIP_OFFER.id,
        name: MEMBERSHIP_OFFER.name,
        status: "active",
        trial_period_days: null,
        data: { id: MEMBERSHIP_OFFER.id, attributes: { subscription: true, title: MEMBERSHIP_OFFER.name } },
        imported_at: importedAt,
      },
    ],
    contacts: [],
    customers: [],
    purchases: [],
  };

  for (const m of inputs) {
    const contactId = contactIdFor(m);
    const customerId = customerIdFor(m);
    if (!m.purchasesOnly) {
      rows.contacts.push({
        kajabi_contact_id: contactId,
        email: m.email,
        name: m.name,
        created_at_kajabi: daysAgoIso(now, m.createdDaysAgo),
        updated_at_kajabi: importedAt,
        data: { id: contactId, attributes: { email: m.email, ...(m.instagram ? { [INSTAGRAM_CUSTOM_FIELD_HANDLE]: m.instagram } : {}) }, tags: m.tags },
        imported_at: importedAt,
      });
      if (m.stints.length > 0) {
        rows.customers.push({
          kajabi_customer_id: customerId,
          email: m.email,
          name: m.name,
          created_at_kajabi: daysAgoIso(now, m.stints[0].startDaysAgo),
          updated_at_kajabi: importedAt,
          data: { id: customerId, attributes: { email: m.email, public_bio: m.bio } },
          imported_at: importedAt,
        });
      }
    }
    m.stints.forEach((stint, n) => {
      const started = daysAgoIso(now, stint.startDaysAgo);
      rows.purchases.push({
        kajabi_purchase_id: `demo-purchase-${m.key}-${n + 1}`,
        kajabi_customer_id: customerId,
        kajabi_offer_id: MEMBERSHIP_OFFER.id,
        amount_in_cents: MEMBERSHIP_PRICE_CENTS,
        currency: "usd",
        status: stint.endDaysAgo === null ? "active" : "canceled",
        created_at_kajabi: started,
        effective_start_at: started,
        deactivated_at: stint.endDaysAgo === null ? null : daysAgoIso(now, stint.endDaysAgo),
        data: { id: `demo-purchase-${m.key}-${n + 1}` },
        imported_at: importedAt,
      });
    });
  }
  return rows;
}

/** The stints a showcase cast member had: one running stint, a stint that ended, or two with a gap between. */
export function stintsFor(m: {
  kind: string;
  joinedDaysAgo: number;
  endedDaysAgo?: number;
  resubscribed?: { firstEndedDaysAgo: number; backDaysAgo: number };
}): KajabiStint[] {
  if (m.kind === "lead") return [];
  if (m.kind === "cancelled") return [{ startDaysAgo: m.joinedDaysAgo, endDaysAgo: m.endedDaysAgo ?? 0 }];
  if (m.resubscribed) {
    return [
      { startDaysAgo: m.joinedDaysAgo, endDaysAgo: m.resubscribed.firstEndedDaysAgo },
      { startDaysAgo: m.resubscribed.backDaysAgo, endDaysAgo: null },
    ];
  }
  return [{ startDaysAgo: m.joinedDaysAgo, endDaysAgo: null }];
}

/**
 * The showcase member's life with the community, in days before today: a first membership that she cancelled, a
 * six-month program cohort that carried her (membership included), a new membership, and a hiatus in the middle
 * of it. The admin member page shows each of them on the timeline.
 */
export const SHOWCASE_TIMELINE = {
  contactDaysAgo: 820,
  firstStint: { startDaysAgo: 800, endDaysAgo: 560 },
  cohort: { startsDaysAgo: 545, endsDaysAgo: 365, program: "Finish Your Draft Program", name: "Spring cohort" },
  secondStint: { startDaysAgo: 340, endDaysAgo: null },
  hiatus: { startedDaysAgo: 150, endedDaysAgo: 115, reason: "Family time" },
} as const;

export interface StripeRows {
  customer: Record<string, unknown>;
  product: Record<string, unknown>;
  subscriptions: Record<string, unknown>[];
  invoices: Record<string, unknown>[];
  charges: Record<string, unknown>[];
}

export interface BillingSpec {
  customerId: string;
  email: string;
  name: string;
  stints: KajabiStint[];
  /** Days (before today) billing was paused, as [from, to] pairs: no invoice is made inside one. */
  pausedDaysAgo: [number, number][];
  /** One-off payments that belong to no invoice (a program fee in instalments). */
  oneOffs: { daysAgo: number; cents: number; description: string }[];
  /** Which invoice (counting from the oldest, 0 based) failed first and was paid on a retry, and which was partly refunded. */
  failedThenPaidIndex: number;
  partlyRefundedIndex: number;
  refundedCents: number;
}

const PRODUCT_ID = "prod_demomembership";
/** Stripe creates the next invoice a month later; the demo uses 30 days so the numbers are easy to check. */
export const BILLING_INTERVAL_DAYS = 30;

/** How many monthly invoices a stint produces by `now`, outside the paused spans. Exposed for tests. */
export function invoiceDays(stint: KajabiStint, paused: [number, number][]): number[] {
  const end = stint.endDaysAgo ?? 0;
  const out: number[] = [];
  for (let d = stint.startDaysAgo; d > end; d -= BILLING_INTERVAL_DAYS) {
    if (paused.some(([from, to]) => d <= from && d >= to)) continue;
    out.push(d);
  }
  return out;
}

/** The Stripe copy of one member's billing: invoices and the charges that paid them, in the shapes the importer stores. */
export function stripeRows(spec: BillingSpec, now: Date): StripeRows {
  const importedAt = now.toISOString();
  const subscriptions: Record<string, unknown>[] = [];
  const invoices: Record<string, unknown>[] = [];
  const charges: Record<string, unknown>[] = [];

  let invoiceNumber = 0;
  spec.stints.forEach((stint, s) => {
    const subscriptionId = `sub_demo${s + 1}`;
    const created = daysAgoIso(now, stint.startDaysAgo);
    subscriptions.push({
      stripe_subscription_id: subscriptionId,
      stripe_customer_id: spec.customerId,
      status: stint.endDaysAgo === null ? "active" : "canceled",
      current_period_start: stint.endDaysAgo === null ? daysAgoIso(now, BILLING_INTERVAL_DAYS / 2) : null,
      current_period_end: stint.endDaysAgo === null ? daysAgoIso(now, -BILLING_INTERVAL_DAYS / 2) : null,
      canceled_at: stint.endDaysAgo === null ? null : daysAgoIso(now, stint.endDaysAgo),
      created_at_stripe: created,
      data: { id: subscriptionId },
      imported_at: importedAt,
    });

    invoiceDays(stint, spec.pausedDaysAgo).forEach((daysAgo, k) => {
      const index = invoiceNumber++;
      const id = `in_demo${String(index + 1).padStart(3, "0")}`;
      const chargeId = `ch_demo${String(index + 1).padStart(3, "0")}`;
      const at = daysAgoIso(now, daysAgo);
      const retried = index === spec.failedThenPaidIndex;
      const paidAt = retried ? daysAgoIso(now, daysAgo - 3) : at;
      invoices.push({
        stripe_invoice_id: id,
        stripe_customer_id: spec.customerId,
        stripe_subscription_id: subscriptionId,
        status: "paid",
        billing_reason: k === 0 ? "subscription_create" : "subscription_cycle",
        collection_method: "charge_automatically",
        currency: "usd",
        amount_due: MEMBERSHIP_PRICE_CENTS,
        amount_paid: MEMBERSHIP_PRICE_CENTS,
        amount_remaining: 0,
        attempt_count: retried ? 2 : 1,
        created_at_stripe: at,
        period_start: at,
        period_end: daysAgoIso(now, daysAgo - BILLING_INTERVAL_DAYS),
        paid_at: paidAt,
        stripe_charge_id: chargeId,
        stripe_product_id: PRODUCT_ID,
        description: null,
        paid_out_of_band: false,
        imported_at: importedAt,
      });
      if (retried) {
        // The first try was declined; the card worked three days later.
        charges.push({
          stripe_charge_id: `${chargeId}x`,
          stripe_customer_id: spec.customerId,
          stripe_invoice_id: id,
          amount: MEMBERSHIP_PRICE_CENTS,
          amount_refunded: 0,
          currency: "usd",
          status: "failed",
          paid: false,
          refunded: false,
          disputed: false,
          created_at_stripe: at,
          failure_code: "card_declined",
          description: null,
          imported_at: importedAt,
        });
      }
      const refunded = index === spec.partlyRefundedIndex ? spec.refundedCents : 0;
      charges.push({
        stripe_charge_id: chargeId,
        stripe_customer_id: spec.customerId,
        stripe_invoice_id: id,
        amount: MEMBERSHIP_PRICE_CENTS,
        amount_refunded: refunded,
        currency: "usd",
        status: "succeeded",
        paid: true,
        refunded: false,
        disputed: false,
        created_at_stripe: paidAt,
        failure_code: null,
        description: null,
        imported_at: importedAt,
      });
    });
  });

  spec.oneOffs.forEach((payment, i) => {
    charges.push({
      stripe_charge_id: `ch_demopay${i + 1}`,
      stripe_customer_id: spec.customerId,
      stripe_invoice_id: null,
      amount: payment.cents,
      amount_refunded: 0,
      currency: "usd",
      status: "succeeded",
      paid: true,
      refunded: false,
      disputed: false,
      created_at_stripe: daysAgoIso(now, payment.daysAgo),
      failure_code: null,
      description: payment.description,
      imported_at: importedAt,
    });
  });

  return {
    customer: {
      stripe_customer_id: spec.customerId,
      email: spec.email,
      name: spec.name,
      created_at_stripe: daysAgoIso(now, spec.stints[0]?.startDaysAgo ?? 0),
      data: { id: spec.customerId },
      imported_at: importedAt,
    },
    product: { stripe_product_id: PRODUCT_ID, name: MEMBERSHIP_OFFER.name, active: true, data: { id: PRODUCT_ID }, imported_at: importedAt },
    subscriptions,
    invoices,
    charges,
  };
}

/** The demo member's Kajabi ids, written by `seedKajabiContact` (with her profile links). */
export const DEMO_MEMBER = { email: "maya.example@example.com", contactId: "demo-kajabi-maya", customerId: "demo-kajabi-maya-customer" } as const;
const ADMIN_EMAIL = COMMUNITY.people.find((p) => p.role === "admin")?.email ?? "";

/** The Kajabi inputs of everyone in the demo: the profile's members (but not the admin, who is staff) and the showcase cast. */
export function kajabiInputs(cast: ShowcaseMember[]): KajabiInput[] {
  const community: KajabiInput[] = COMMUNITY.people
    .filter((p) => p.email !== ADMIN_EMAIL)
    .map((p) => {
      const isDemoMember = p.email === DEMO_MEMBER.email;
      const isShowcase = p.email === SHOWCASE_MEMBER_EMAIL;
      const stints: KajabiStint[] = isShowcase
        ? [SHOWCASE_TIMELINE.firstStint, SHOWCASE_TIMELINE.secondStint]
        : [{ startDaysAgo: p.joinedDaysAgo ?? 30, endDaysAgo: null }];
      return {
        key: p.key,
        name: p.name,
        email: p.email,
        bio: p.bio ?? "",
        tags: [],
        createdDaysAgo: isShowcase ? SHOWCASE_TIMELINE.contactDaysAgo : (p.joinedDaysAgo ?? 30),
        stints,
        ...(isDemoMember ? { purchasesOnly: true, contactId: DEMO_MEMBER.contactId, customerId: DEMO_MEMBER.customerId } : {}),
      };
    });
  const extras: KajabiInput[] = cast.map((m) => ({
    key: m.key,
    name: m.name,
    email: m.email,
    bio: m.bio,
    tags: m.tags,
    instagram: m.instagram,
    createdDaysAgo: m.kind === "lead" ? m.joinedDaysAgo : m.joinedDaysAgo + 1,
    stints: stintsFor(m),
  }));
  return [...community, ...extras];
}

