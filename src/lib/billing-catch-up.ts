import type { CatchUpInvoiceRef } from "@/lib/billing-reconciliation";
import { formatCents } from "@/lib/member-transactions";

/**
 * The words around a catch-up invoice: an invoice made by hand that collects the unpaid invoices of earlier months. The
 * schedule only suggests the link; staff confirm it, and can remove it later. Pure: the dialogs and rows use these.
 * Docs: docs/architecture/BILLING_RECONCILIATION.md, "Catch-up invoices".
 */

/** "2026-05-11", "2026-05-11 and 2026-06-11", "2026-05-11, 2026-06-11 and 2026-07-11". */
export function joinDays(invoices: readonly Pick<CatchUpInvoiceRef, "day">[]): string {
  const days = invoices.map((i) => i.day);
  return days.length <= 1 ? (days[0] ?? "") : `${days.slice(0, -1).join(", ")} and ${days.at(-1)}`;
}

const totalOf = (invoices: readonly Pick<CatchUpInvoiceRef, "billedCents">[]) => invoices.reduce((sum, i) => sum + i.billedCents, 0);

/** What the Hub suggests, said once for the table and the member's page. */
export function suggestionText(invoices: readonly CatchUpInvoiceRef[], currency: string): string {
  return `Possibly collects the ${invoices.length === 1 ? "invoice" : "invoices"} of ${joinDays(invoices)}, ${formatCents(totalOf(invoices), currency)} in total.`;
}

/** What a confirmed link says on the catch-up invoice's row. */
export function linkText(invoices: readonly CatchUpInvoiceRef[], currency: string): string {
  return `Confirmed by staff: collects the ${invoices.length === 1 ? "invoice" : "invoices"} of ${joinDays(invoices)}, ${formatCents(totalOf(invoices), currency)} in total.`;
}

/** The confirmation before a suggested link is recorded (`confirmations.md`: a question, what happens, the control's own verb). */
export function confirmLinkSpec(invoices: readonly CatchUpInvoiceRef[], settlingCents: number, settlingDay: string, currency: string) {
  return {
    title: "Link this payment to the unpaid invoices?",
    body: `The ${formatCents(settlingCents, currency)} invoice of ${settlingDay} will count as paying the ${invoices.length === 1 ? "invoice" : "invoices"} of ${joinDays(invoices)}. This is recorded in the Hub only: Stripe is not changed, so void the original ${invoices.length === 1 ? "invoice" : "invoices"} there too, or ${invoices.length === 1 ? "it" : "they"} could still be paid. You can remove the link later.`,
    confirmLabel: "Confirm link",
  };
}

/** The confirmation before a confirmed link is taken away. */
export function removeLinkSpec(invoices: readonly CatchUpInvoiceRef[]) {
  return {
    title: "Remove this link?",
    body: `The ${invoices.length === 1 ? "invoice" : "invoices"} of ${joinDays(invoices)} will show as unpaid again and the payment as unexpected, until someone confirms a link again. Stripe is not changed.`,
    confirmLabel: "Remove link",
  };
}
