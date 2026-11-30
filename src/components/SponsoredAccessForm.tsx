"use client";

import { useEffect, useState, useTransition } from "react";
import DatePicker from "@/components/DatePicker";
import Kbd from "@/components/Kbd";
import MemberSearch from "@/components/MemberSearch";
import { addSponsoredAccess, updateSponsoredAccess } from "@/app/(admin)/admin/members/[id]/sponsored-access-actions";
import {
  IN_EXCHANGE_FOR_MAX,
  OFFERED_SPONSORS,
  SPONSOR_LABELS,
  SPONSORED_NOTE_MAX,
  COVERS_LABELS,
  cleanSponsoredInput,
  sponsoredInputError,
  type Sponsor,
  type SponsorablePurchase,
  type SponsoredAccessInput,
  type SponsoredAccessView,
} from "@/lib/sponsored-access";

const FIELD = "w-full rounded border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100";
const LABEL = "block text-sm font-medium text-slate-800 dark:text-slate-200";
const HINT = "mt-1 block text-xs font-normal text-slate-600 dark:text-slate-400";
const PRIMARY = "rounded bg-plum-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-plum-700 disabled:opacity-50";
const SECONDARY = "rounded border border-slate-300 px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-100 dark:border-slate-600 dark:text-slate-300 dark:hover:bg-slate-800";

type PickerMember = { id: string; name: string; displayName?: string | null; email: string };

/** "membership", or the index of a purchase in `purchases`, as the select's value. */
const MEMBERSHIP = "membership";

export interface SponsoredAccessFormProps {
  memberId: string;
  /** Shown on top: "For Ada E.". */
  memberName?: string;
  /** The row being changed; absent to add one. */
  existing?: SponsoredAccessView | null;
  /** Starting values for a new row (the reconciliation's "Cover with a sponsored period…" fills the dates). */
  prefill?: Partial<SponsoredAccessInput>;
  /** The member's purchases a row can cover; with none, only a membership period can be recorded. */
  purchases?: SponsorablePurchase[];
  onSaved: () => void;
  onCancel: () => void;
}

/**
 * Records who paid for a member's access when they did not: a membership period (first day, last day or open-ended) or one
 * of their purchases, complimentary from Quill & Cup or a gift from another member picked with the member picker (never
 * typed), with what it was in exchange for and a note. The rules are `sponsoredInputError`, checked here and again by the
 * server action. Docs: docs/architecture/BILLING_RECONCILIATION.md, "Sponsored access".
 */
export default function SponsoredAccessForm({ memberId, memberName, existing, prefill, purchases = [], onSaved, onCancel }: SponsoredAccessFormProps) {
  const start = existing ?? prefill ?? {};
  const purchaseIndex = (covers: string | undefined, kajabiPurchaseId: string | null | undefined, eventId: string | null | undefined) => {
    if (!covers || covers === MEMBERSHIP) return MEMBERSHIP;
    const i = purchases.findIndex((p) => (kajabiPurchaseId && p.kajabiPurchaseId === kajabiPurchaseId) || (!kajabiPurchaseId && eventId && p.eventId === eventId));
    return i >= 0 ? String(i) : MEMBERSHIP;
  };
  const [what, setWhat] = useState(purchaseIndex(start.covers, start.kajabiPurchaseId, start.eventId));
  const [startsOn, setStartsOn] = useState(start.startsOn ?? "");
  const [endsOn, setEndsOn] = useState(start.endsOn ?? "");
  const [sponsor, setSponsor] = useState<Sponsor>(start.sponsor ?? "quill_and_cup");
  const [giverId, setGiverId] = useState<string | null>(start.giverMemberId ?? null);
  const [giverName, setGiverName] = useState<string | null>(existing?.giverName ?? null);
  const [inExchangeFor, setInExchangeFor] = useState(start.inExchangeFor ?? "");
  const [note, setNote] = useState(start.note ?? "");
  const [members, setMembers] = useState<PickerMember[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  // The giver picker needs the member list only once a gift is chosen.
  useEffect(() => {
    if (sponsor !== "member" || members.length > 0) return;
    let current = true;
    fetch("/api/members")
      .then((res) => res.json())
      .then((body) => current && setMembers((body.members ?? []).filter((m: PickerMember) => m.id !== memberId)))
      .catch(() => {});
    return () => {
      current = false;
    };
  }, [sponsor, members.length, memberId]);

  const purchase = what === MEMBERSHIP ? null : (purchases[Number(what)] ?? null);
  const input = (): SponsoredAccessInput =>
    cleanSponsoredInput({
      covers: purchase ? purchase.covers : "membership",
      startsOn,
      endsOn,
      kajabiPurchaseId: purchase?.kajabiPurchaseId ?? null,
      eventId: purchase?.eventId ?? null,
      sponsor,
      giverMemberId: giverId,
      inExchangeFor,
      note,
    });

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    const value = input();
    const problem = sponsoredInputError(value, memberId);
    if (problem) {
      setError(problem);
      return;
    }
    setError(null);
    startTransition(async () => {
      const result = existing ? await updateSponsoredAccess(existing.id, value) : await addSponsoredAccess(memberId, value);
      if (result.ok) onSaved();
      else setError(result.error);
    });
  };

  return (
    <form onSubmit={submit} noValidate className="space-y-4" aria-label="Sponsored access">
      {memberName && (
        <p className="text-sm text-slate-600 dark:text-slate-400">
          For <span className="font-medium text-slate-900 dark:text-slate-100">{memberName}</span>. The billing reconciliation expects no payment for what this covers.
        </p>
      )}
      <label className={LABEL}>
        What it covers
        <select value={what} onChange={(e) => setWhat(e.target.value)} className={`${FIELD} mt-1`}>
          <option value={MEMBERSHIP}>Membership, for a period</option>
          {purchases.map((p, i) => (
            <option key={`${p.kajabiPurchaseId ?? ""}:${p.eventId ?? ""}`} value={String(i)}>
              {COVERS_LABELS[p.covers]}: {p.label}
            </option>
          ))}
        </select>
      </label>
      {what === MEMBERSHIP && (
        <div className="flex flex-wrap gap-4">
          <DatePicker id="sponsored-starts-on" label="First day covered" value={startsOn} onChange={setStartsOn} />
          <div>
            <DatePicker id="sponsored-ends-on" label="Last day covered" value={endsOn} onChange={setEndsOn} min={startsOn || undefined} />
            <span className={HINT}>Leave it empty while it goes on.</span>
          </div>
        </div>
      )}
      <label className={LABEL}>
        Who paid
        <select value={sponsor} onChange={(e) => setSponsor(e.target.value as Sponsor)} className={`${FIELD} mt-1`}>
          {OFFERED_SPONSORS.map((s) => (
            <option key={s} value={s}>
              {SPONSOR_LABELS[s]}
            </option>
          ))}
        </select>
      </label>
      {sponsor === "member" && (
        <div>
          <span className={LABEL} id="sponsored-giver-label">
            Given by
          </span>
          <div className="mt-1" aria-labelledby="sponsored-giver-label">
            <MemberSearch
              members={members}
              selectedMemberId={giverId}
              selectedMemberName={giverName}
              onSelect={(m) => {
                setGiverId(m?.id ?? null);
                setGiverName(m ? m.displayName || m.name : null);
              }}
              placeholder="Search for the member who gave it..."
            />
          </div>
        </div>
      )}
      <label className={LABEL}>
        In exchange for
        <input
          type="text"
          value={inExchangeFor}
          onChange={(e) => setInExchangeFor(e.target.value)}
          maxLength={IN_EXCHANGE_FOR_MAX}
          className={`${FIELD} mt-1`}
          placeholder="Hosting the spring retreat, editing a member's book…"
        />
      </label>
      <label className={LABEL}>
        Note
        <textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={SPONSORED_NOTE_MAX} rows={2} className={`${FIELD} mt-1`} placeholder="Anything the next person should know" />
      </label>
      {error && (
        <p role="alert" className="text-sm text-red-700 dark:text-red-400">
          {error}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <button type="button" onClick={onCancel} className={SECONDARY}>
          Cancel
        </button>
        <button type="submit" disabled={pending} aria-keyshortcuts="Control+Enter Meta+Enter" className={`${PRIMARY} inline-flex items-center gap-2`}>
          {pending ? "Saving…" : "Save"}
          <Kbd keys={["mod", "enter"]} onAccent />
        </button>
      </div>
    </form>
  );
}
