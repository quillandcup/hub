import {
  easternDay,
  transactionsOf,
  type PurchaseSchedule,
  type ReconCharge,
  type ReconInvoice,
  type ReconMember,
  type ReconSubscription,
  type RowCause,
  type ScheduleRow,
  type ScheduleTransaction,
} from "@/lib/billing-reconciliation";

/**
 * Billing reconciliation for the Stripe products that are neither the membership nor a Kajabi purchase: a payment
 * plan staff made by hand in Stripe (a retreat balance), a one-off invoice. Nothing is expected of them, so there is
 * no schedule to line up; what needs a look is money Stripe asked for and never got: invoices still `open` after the
 * day they were due. One block per subscription (or per product, for invoices with no subscription), one row per
 * block, rolled up like the membership's unpaid runs. Pure: the loader reads the inputs and leaves out the invoices
 * the membership and the Kajabi purchases already show. Docs: docs/architecture/BILLING_RECONCILIATION.md.
 *
 * Days are Eastern days (`ORG_TIMEZONE`, through `easternDay`), never the server's: an invoice is overdue from the
 * Eastern day after the one it was due on, and "unpaid for N days" counts Eastern calendar days to `today`.
 */

export interface OtherProductsInput {
  /** Today as an Eastern day (YYYY-MM-DD). */
  today: string;
  members: ReconMember[];
  /** The invoices of other products: not the membership, not claimed by a Kajabi purchase. */
  invoices: ReconInvoice[];
  charges: ReconCharge[];
  subscriptions: ReconSubscription[];
  /** Stripe product names by product id (`bronze.stripe_products`). */
  productNames: ReadonlyMap<string, string>;
}

const SEND_INVOICE = "send_invoice";
const money = (cents: number) => `$${(cents / 100).toFixed(2)}`;
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const dayDiff = (a: string, b: string) => Math.round((Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86_400_000);

/** The Eastern day an invoice is due: its `due_date`, else the day it was created (Stripe charges those at once). */
export const dueDayOf = (invoice: ReconInvoice): string => easternDay(invoice.dueAt ?? invoice.createdAt);

/** Still open after the Eastern day it was due. Paid, void, draft and uncollectible (written off) invoices are not. */
export const isOverdue = (invoice: ReconInvoice, today: string): boolean => invoice.status === "open" && dueDayOf(invoice) < today;

/** The sentence for one block's overdue invoices: how many, what is owed, how long the oldest has waited, and how Stripe collects. */
export function overdueReason(invoices: ReconInvoice[], today: string, collectionMethod: string | null): string {
  const oldest = invoices[0];
  const total = invoices.reduce((sum, i) => sum + i.amountDueCents, 0);
  const sent = easternDay(oldest.createdAt);
  const age = plural(Math.max(0, dayDiff(today, sent)), "day", "days");
  const head =
    invoices.length === 1
      ? `${money(total)} invoiced on ${sent}, due ${dueDayOf(oldest)}, is still unpaid after ${age}.`
      : `${invoices.length} invoices are overdue, ${money(total)} owed in all. The oldest was invoiced on ${sent}, due ${dueDayOf(oldest)}, and has been unpaid for ${age}.`;
  if (collectionMethod === SEND_INVOICE) return `${head} Stripe emails ${invoices.length === 1 ? "this invoice" : "these invoices"} and never charges a card, so nothing collects ${invoices.length === 1 ? "it" : "them"} unless the member pays.`;
  const tries = Math.max(...invoices.map((i) => i.attemptCount));
  return tries > 0 ? `${head} Stripe tried the card ${plural(tries, "time", "times")}.` : head;
}

/**
 * The one row for a block's overdue invoices (oldest first): what is owed in all, since the oldest's due day, with the
 * reason from `overdueReason`. Also used for the overdue invoices of a Stripe product linked to an event
 * (`src/lib/billing-purchases.ts`, with the cause `event`). The caller sets the key.
 */
export function overdueRow(invoices: ReconInvoice[], transactions: ScheduleTransaction[], today: string, collectionMethod: string | null, cause: RowCause = null): Omit<ScheduleRow, "key"> {
  const due = dueDayOf(invoices[0]);
  return {
    expectedDate: due,
    expectedAmountCents: invoices.reduce((sum, i) => sum + i.amountDueCents, 0),
    month: due.slice(0, 7),
    status: "invoice_overdue",
    reason: overdueReason(invoices, today, collectionMethod),
    // Money owed whatever the member's Hub status: a cancelled member still owes a retreat balance.
    needsAttention: true,
    cause,
    transactions,
    currency: invoices[0].currency ?? "usd",
  };
}

/** Every member's other-product blocks with an overdue invoice. Blocks with nothing overdue are left out: the flat list has them. */
export function buildOtherProductSchedules(input: OtherProductsInput): PurchaseSchedule[] {
  const subById = new Map(input.subscriptions.map((s) => [s.stripeSubscriptionId, s]));
  const chargesByInvoice = new Map<string, ReconCharge[]>();
  for (const c of input.charges) if (c.stripeInvoiceId) chargesByInvoice.set(c.stripeInvoiceId, [...(chargesByInvoice.get(c.stripeInvoiceId) ?? []), c]);
  const chargeById = new Map(input.charges.map((c) => [c.stripeChargeId, c]));
  const memberOfCustomer = new Map<string, ReconMember>();
  for (const m of input.members) for (const c of m.stripeCustomerIds) memberOfCustomer.set(c, m);

  // One block per member and subscription, or per member and product for invoices with no subscription.
  const blocks = new Map<string, { member: ReconMember; subscription: ReconSubscription | null; productId: string | null; invoices: ReconInvoice[] }>();
  for (const invoice of input.invoices) {
    if (!isOverdue(invoice, input.today)) continue;
    const member = memberOfCustomer.get(invoice.stripeCustomerId);
    if (!member) continue;
    const subscription = invoice.stripeSubscriptionId ? (subById.get(invoice.stripeSubscriptionId) ?? null) : null;
    const which = invoice.stripeSubscriptionId ?? `product:${invoice.stripeProductId ?? "none"}`;
    const key = `${member.id}:other:${which}`;
    const block = blocks.get(key) ?? { member, subscription, productId: invoice.stripeProductId, invoices: [] };
    block.invoices.push(invoice);
    blocks.set(key, block);
  }

  const schedules: PurchaseSchedule[] = [];
  for (const [key, block] of blocks) {
    const invoices = block.invoices.slice().sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.stripeInvoiceId.localeCompare(b.stripeInvoiceId));
    const oldest = invoices[0];
    const collectionMethod = block.subscription?.collectionMethod ?? oldest.collectionMethod ?? null;
    const transactions = transactionsOf(invoices, chargesByInvoice, chargeById, subById).map((t) => ({ ...t, collectionMethod: t.collectionMethod ?? collectionMethod }));
    const name = (block.productId ? input.productNames.get(block.productId) : undefined) ?? "Other Stripe product";
    // Keyed like the membership's unpaid runs: the block and the month the oldest overdue invoice was due.
    const row: ScheduleRow = { ...overdueRow(invoices, transactions, input.today, collectionMethod), key: `${key}:${dueDayOf(oldest).slice(0, 7)}` };
    const sub = block.subscription;
    const started = sub ? easternDay(sub.createdAt) : easternDay(oldest.createdAt);
    schedules.push({
      purchaseType: "other",
      label: name,
      key,
      memberId: block.member.id,
      start: started,
      end: sub?.canceledAt ? easternDay(sub.canceledAt) : null,
      rows: [row],
      notes: [sub ? "A Stripe subscription that is not membership billing and no Kajabi purchase claims. Its paid invoices are in the flat list." : "Invoices with no subscription, for a product that is not membership billing. Paid ones are in the flat list."],
      purchase: {
        purchaseId: null,
        offerName: name,
        priceText: sub ? `${money(oldest.amountDueCents)} per invoice${collectionMethod === SEND_INVOICE ? ", invoices emailed" : ""}` : null,
        day: started,
        amountCents: oldest.amountDueCents,
        quantity: null,
        granted: false,
        status: sub ? (sub.canceledAt || sub.status === "canceled" ? "canceled" : sub.paused ? "paused" : sub.status === "past_due" ? "past due" : "active") : "open",
      },
    });
  }
  return schedules.sort((a, b) => a.memberId.localeCompare(b.memberId) || (a.key ?? "").localeCompare(b.key ?? ""));
}
