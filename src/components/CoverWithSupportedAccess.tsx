"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Modal from "@/components/Modal";
import SupportedAccessForm from "@/components/SupportedAccessForm";
import type { SupportablePurchase, SupportedAccessInput } from "@/lib/supported-access";

const SECONDARY = "rounded border border-slate-300 px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-100 dark:border-slate-600 dark:text-slate-300 dark:hover:bg-slate-800";

/**
 * "Cover with supported access…" on a billing reconciliation row that needs a look: opens the supported access form
 * prefilled with the member and the row's first unpaid day (open-ended until staff set the last day), so a month given
 * for free is recorded where it is noticed. Beside "Mark as…", which it leaves as it is. Shown only to who may write
 * supported access (`members.supported_access.write`, decided on the server).
 */
export default function CoverWithSupportedAccess({
  memberId,
  memberName,
  prefill,
  purchases,
  label = "Cover with supported access…",
  onSaved,
}: {
  memberId: string;
  memberName: string;
  prefill: Partial<SupportedAccessInput>;
  purchases?: SupportablePurchase[];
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
      <Modal isOpen={open} onClose={() => setOpen(false)} title="Add supported access" maxWidth="md">
        {open && (
          <SupportedAccessForm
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
