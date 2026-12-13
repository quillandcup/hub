"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import ConfirmDialog from "@/components/ConfirmDialog";
import { confirmCatchUp, removeCatchUpLink } from "@/app/(admin)/admin/hygiene/reconciliation/actions";
import { confirmLinkSpec, linkText, removeLinkSpec, suggestionText } from "@/lib/billing-catch-up";
import type { CatchUpLinkInfo, CatchUpSuggestion } from "@/lib/billing-reconciliation";
import { formatCents, stripeInvoiceUrl } from "@/lib/member-transactions";

const SECONDARY = "rounded border border-slate-300 px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-100 dark:border-slate-600 dark:text-slate-300 dark:hover:bg-slate-800";
const LINK = "text-plum-600 hover:text-plum-700 dark:text-plum-400 dark:hover:text-plum-300 hover:underline";

function Invoices({ invoices, currency }: { invoices: CatchUpSuggestion["invoices"]; currency: string }) {
  return (
    <ul className="text-xs text-slate-600 dark:text-slate-400">
      {invoices.map((i) => (
        <li key={i.invoiceId}>
          <a href={stripeInvoiceUrl(i.invoiceId)} target="_blank" rel="noopener noreferrer" className={LINK}>
            {i.invoiceId}
          </a>{" "}
          · {i.day} · {formatCents(i.billedCents, currency)} · {i.status}
        </li>
      ))}
    </ul>
  );
}

/**
 * A payment that may be an invoice made by hand to collect earlier unpaid months. With a `suggestion` it says what the
 * payment possibly collects and offers "Confirm…" (to those who may: `canConfirm`, decided on the server with `can()`); with a
 * confirmed `link` it says so and offers "Remove link…". Not related? That is the row's Dismiss, with a note. The
 * schedule never changes until someone confirms; both actions record in the Hub only.
 */
export default function CatchUpLink({
  memberId,
  currency,
  suggestion,
  link,
  canConfirm,
  onChanged,
}: {
  memberId: string;
  currency: string;
  suggestion?: CatchUpSuggestion | null;
  link?: CatchUpLinkInfo | null;
  canConfirm: boolean;
  /** Called after a confirmation or a removal went through, for a view that loaded its own data. The server page is refreshed either way. */
  onChanged?: () => void;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  if (!suggestion && !link) return null;

  const done = () => {
    router.refresh();
    onChanged?.();
  };
  const shown = suggestion?.invoices ?? link?.invoices ?? [];
  const spec = suggestion ? confirmLinkSpec(suggestion.invoices, suggestion.settlingCents, suggestion.settlingDay, currency) : removeLinkSpec(link?.invoices ?? []);

  return (
    <div className="space-y-1" data-testid="catch-up">
      <p className="text-sm text-slate-800 dark:text-slate-200">{suggestion ? suggestionText(suggestion.invoices, currency) : linkText(link?.invoices ?? [], currency)}</p>
      <Invoices invoices={shown} currency={currency} />
      {suggestion && <p className="text-xs text-slate-500 dark:text-slate-400">The Hub suggests this because the total matches exactly; Stripe records no link. If it is not related, dismiss the row with a note.</p>}
      {canConfirm && (
        <div>
          <button type="button" onClick={() => setOpen(true)} className={suggestion ? SECONDARY : LINK}>
            {suggestion ? "Confirm…" : "Remove link…"}
          </button>
        </div>
      )}
      <ConfirmDialog
        open={open}
        onClose={() => setOpen(false)}
        title={spec.title}
        body={spec.body}
        confirmLabel={spec.confirmLabel}
        onConfirm={async () => {
          const result = suggestion ? await confirmCatchUp({ memberId, settlingInvoiceId: suggestion.settlingInvoiceId }) : await removeCatchUpLink({ settlingInvoiceId: link?.settlingInvoiceId ?? "" });
          if (!result.ok) return result.error;
          done();
        }}
      />
    </div>
  );
}
