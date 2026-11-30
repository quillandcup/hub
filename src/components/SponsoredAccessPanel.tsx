"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import ConfirmDialog from "@/components/ConfirmDialog";
import Modal from "@/components/Modal";
import SponsoredAccessForm from "@/components/SponsoredAccessForm";
import { deleteSponsoredAccess, endSponsoredAccess } from "@/app/(admin)/admin/members/[id]/sponsored-access-actions";
import { COVERS_LABELS, SPONSOR_LABELS, periodText, type SponsorablePurchase, type SponsoredAccessView } from "@/lib/sponsored-access";

const LINK = "text-sm text-plum-600 hover:underline dark:text-plum-400 disabled:opacity-50";
const SECONDARY = "rounded border border-slate-300 px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-100 dark:border-slate-600 dark:text-slate-300 dark:hover:bg-slate-800";
const MUTED = "text-xs text-slate-600 dark:text-slate-400";

/** What a row covers, in words: "Membership, 2026-06-01 to 2026-08-31" or "Event: Fall Retreat, bought 2026-03-05". */
export function coversText(row: SponsoredAccessView): string {
  if (row.covers === "membership") return `Membership, ${periodText(row)}`;
  return `${COVERS_LABELS[row.covers]}: ${row.purchaseLabel ?? (row.kajabiPurchaseId ? `Kajabi purchase ${row.kajabiPurchaseId}` : "an event with no purchase on record")}`;
}

/** Who paid, in words: "Complimentary (Quill & Cup)" or "Gift from Ada E.". */
export function paidByText(row: SponsoredAccessView): string {
  if (row.sponsor === "member") return `Gift from ${row.giverName ?? "a member who is no longer on record"}`;
  return SPONSOR_LABELS[row.sponsor];
}

/**
 * The "Sponsored access" section of a member's Transactions tab: who paid for their access when they did not, each row a
 * membership period or one purchase. Anyone who may read it sees the list; who may write (`canEdit`, decided on the server
 * with `can()`) also adds, changes, ends a period today and deletes (with a confirmation, since the billing reconciliation
 * then expects payments again).
 */
export default function SponsoredAccessPanel({
  memberId,
  memberName,
  rows,
  purchases = [],
  canEdit = false,
  today,
  onChanged,
}: {
  memberId: string;
  memberName?: string;
  rows: SponsoredAccessView[];
  purchases?: SponsorablePurchase[];
  canEdit?: boolean;
  /** Today as an Eastern day, to say which periods are current. */
  today: string;
  /** Called after a change went through, so the tab reads its data again. */
  onChanged?: () => void;
}) {
  const router = useRouter();
  const [editing, setEditing] = useState<SponsoredAccessView | "new" | null>(null);
  const [deleting, setDeleting] = useState<SponsoredAccessView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const changed = () => {
    router.refresh();
    onChanged?.();
  };

  const end = (row: SponsoredAccessView) => {
    setError(null);
    startTransition(async () => {
      const result = await endSponsoredAccess(row.id);
      if (result.ok) changed();
      else setError(result.error);
    });
  };

  const current = (row: SponsoredAccessView) => row.covers === "membership" && row.startsOn !== null && row.startsOn <= today && (row.endsOn === null || row.endsOn >= today);

  return (
    <section className="bg-white dark:bg-slate-900 rounded-lg shadow p-6 space-y-3" aria-labelledby="sponsored-access-heading">
      <div className="flex flex-wrap items-center gap-3">
        <h2 id="sponsored-access-heading" className="text-lg font-semibold">
          Sponsored access
        </h2>
        {canEdit && (
          <button type="button" onClick={() => setEditing("new")} className={`ml-auto ${SECONDARY}`}>
            Add sponsored access
          </button>
        )}
      </div>
      <p className="text-sm text-slate-600 dark:text-slate-400">
        Who paid when the member did not: complimentary from Quill &amp; Cup, or a gift from another member. The billing reconciliation expects no payment for what is covered here.
      </p>
      {rows.length === 0 ? (
        <p className="text-sm text-slate-600 dark:text-slate-400">Nothing recorded. The member pays for their own access.</p>
      ) : (
        <ul className="divide-y divide-slate-200 dark:divide-slate-700">
          {rows.map((row) => (
            <li key={row.id} className="py-2 space-y-1">
              <p className="text-sm text-slate-900 dark:text-slate-100">
                <span className="font-medium">{coversText(row)}</span>
                {current(row) && <span className="ml-2 inline-block rounded bg-green-100 px-2 py-0.5 text-xs font-medium text-green-800 dark:bg-green-900/40 dark:text-green-300">Current</span>}
              </p>
              <p className="text-sm text-slate-700 dark:text-slate-300">
                {paidByText(row)}
                {row.inExchangeFor ? `, in exchange for ${row.inExchangeFor}` : ""}
              </p>
              {row.note && <p className={MUTED}>{row.note}</p>}
              {canEdit && (
                <div className="flex flex-wrap gap-3">
                  <button type="button" onClick={() => setEditing(row)} className={LINK} aria-label={`Edit ${coversText(row)}`}>
                    Edit
                  </button>
                  {current(row) && (
                    <button type="button" onClick={() => end(row)} disabled={pending} className={LINK} aria-label={`End ${coversText(row)} today`}>
                      End today
                    </button>
                  )}
                  <button type="button" onClick={() => setDeleting(row)} className={LINK} aria-label={`Delete ${coversText(row)}`}>
                    Delete
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {error && (
        <p role="alert" className="text-sm text-red-700 dark:text-red-400">
          {error}
        </p>
      )}
      <Modal isOpen={editing !== null} onClose={() => setEditing(null)} title={editing === "new" ? "Add sponsored access" : "Change sponsored access"} maxWidth="md">
        {editing !== null && (
          <SponsoredAccessForm
            memberId={memberId}
            memberName={memberName}
            existing={editing === "new" ? null : editing}
            purchases={purchases}
            onCancel={() => setEditing(null)}
            onSaved={() => {
              setEditing(null);
              changed();
            }}
          />
        )}
      </Modal>
      <ConfirmDialog
        open={deleting !== null}
        onClose={() => setDeleting(null)}
        title="Delete this sponsored access?"
        body={
          <p>
            {deleting ? `${coversText(deleting)} (${paidByText(deleting)}). ` : ""}The billing reconciliation will expect the member to pay for it again. This can&apos;t be undone; to stop a period that was right until now, end it instead.
          </p>
        }
        confirmLabel="Delete"
        tone="danger"
        onConfirm={async () => {
          if (!deleting) return;
          const result = await deleteSponsoredAccess(deleting.id);
          if (!result.ok) return result.error;
          changed();
        }}
      />
    </section>
  );
}
