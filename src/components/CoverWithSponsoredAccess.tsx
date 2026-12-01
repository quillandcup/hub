"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Modal from "@/components/Modal";
import SponsoredAccessForm from "@/components/SponsoredAccessForm";
import type { SponsorablePurchase, SponsoredAccessInput } from "@/lib/sponsored-access";

const SECONDARY = "rounded border border-slate-300 px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-100 dark:border-slate-600 dark:text-slate-300 dark:hover:bg-slate-800";

/**
 * "Cover with sponsored access…" on a billing reconciliation row that needs a look: opens the sponsored access form
 * prefilled with the member and the row's first unpaid day (open-ended until staff set the last day), so a month given
 * for free is recorded where it is noticed. Beside "Mark as…", which it leaves as it is. Shown only to who may write
 * sponsored access (`members.sponsored_access.write`, decided on the server).
 */
export default function CoverWithSponsoredAccess({
  memberId,
  memberName,
  prefill,
  purchases,
  label = "Cover with sponsored access…",
  onSaved,
}: {
  memberId: string;
  memberName: string;
  prefill: Partial<SponsoredAccessInput>;
  purchases?: SponsorablePurchase[];
  label?: string;
  /** Called after it was saved, for a view that loaded its own data. The server page is refreshed either way. */
  onSaved?: () => void;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={SECONDARY}>
        {label}
      </button>
      <Modal isOpen={open} onClose={() => setOpen(false)} title="Add sponsored access" maxWidth="md">
        {open && (
          <SponsoredAccessForm
            memberId={memberId}
            memberName={memberName}
            prefill={prefill}
            purchases={purchases}
            onCancel={() => setOpen(false)}
            onSaved={() => {
              setOpen(false);
              router.refresh();
              onSaved?.();
            }}
          />
        )}
      </Modal>
    </>
  );
}
