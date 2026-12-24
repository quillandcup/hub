"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { SortableTh } from "@/components/SortableTh";
import { useDataTable } from "@/lib/hooks/useDataTable";
import type { SortValue } from "@/lib/hooks/useTableSort";
import { DataTablePager } from "@/components/DataTablePager";
import TableKeyboardNav from "@/components/TableKeyboardNav";
import ConfirmDialog from "@/components/ConfirmDialog";
import MemberSearch from "@/components/MemberSearch";
import Tooltip from "@/components/Tooltip";
import { getMemberDisplayName } from "@/lib/member-display-name";
import { formatCents } from "@/lib/member-transactions";
import { formatDate } from "@/lib/formatters";
import { ORG_TIMEZONE } from "@/lib/config";
import { DECISION_NOTE_MAX, NOT_MEMBER_REASONS, NOT_MEMBER_REASON_LABELS, type NotMemberReason } from "@/lib/stripe-customer-decisions";
import { NO_EMAIL_NOTE, type HandledStripeCustomer, type UnmatchedStripeCustomer } from "@/lib/unmatched-stripe-customers";
import { mapStripeCustomerToMember, markStripeCustomerNotMember, undoStripeCustomerDecision } from "./actions";

export interface SearchableMember {
  id: string;
  name: string;
  displayName: string | null;
  email: string;
}

type SortColumn = "customer" | "paid" | "first" | "last";

function getSortValue(row: UnmatchedStripeCustomer, column: SortColumn): SortValue {
  switch (column) {
    case "customer":
      return (row.name ?? row.email ?? row.stripeCustomerId).toLowerCase();
    case "paid":
      return row.paidCents;
    case "first":
      return row.firstPaidAt;
    case "last":
      return row.lastPaidAt;
  }
}

const day = (iso: string | null) => (iso ? formatDate(iso, ORG_TIMEZONE) : "—");

const FIELD = "w-full rounded border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100";
const LINK = "text-sm text-plum-600 hover:underline dark:text-plum-400";

/** The customer as Stripe has it: name, email (or why there is none), the id and, in plain words, what the customer is. */
function CustomerCell({ row }: { row: Pick<UnmatchedStripeCustomer, "name" | "email" | "stripeCustomerId" | "activity"> }) {
  return (
    <>
      <div className="text-sm font-medium text-slate-900 dark:text-slate-100">{row.name ?? "No name in Stripe"}</div>
      <div className="text-xs text-slate-600 dark:text-slate-400">{row.email ?? NO_EMAIL_NOTE}</div>
      <div className="text-xs text-slate-500 dark:text-slate-400 font-mono">{row.stripeCustomerId}</div>
      <div className="mt-1 text-xs font-medium text-slate-700 dark:text-slate-300" data-testid="customer-activity">
        {row.activity}
      </div>
    </>
  );
}

/** One row's "Map to member": a suggestion or a member search, then the button that records it (an email alias, or the customer id when it has no email). */
function MapToMember({ row, members, onDecided }: { row: UnmatchedStripeCustomer; members: SearchableMember[]; onDecided: (id: string) => void }) {
  const [chosen, setChosen] = useState<{ id: string; label: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const save = () => {
    if (!chosen) return;
    setError(null);
    startTransition(async () => {
      const result = await mapStripeCustomerToMember(row.stripeCustomerId, chosen.id);
      if ("error" in result) setError(result.error);
      else onDecided(row.stripeCustomerId);
    });
  };
  return (
    <div className="space-y-1.5 min-w-64">
      {row.suggestions.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {row.suggestions.map((s) => (
            <Tooltip key={s.memberId} content={s.email}>
              <button
                type="button"
                onClick={() => setChosen({ id: s.memberId, label: s.displayName })}
                className="px-2 py-1 text-xs bg-plum-50 dark:bg-plum-900/20 text-plum-700 dark:text-plum-300 border border-plum-200 dark:border-plum-800 rounded-full hover:bg-plum-100 dark:hover:bg-plum-900/40"
              >
                {s.displayName}
              </button>
            </Tooltip>
          ))}
        </div>
      )}
      <MemberSearch
        members={members}
        selectedMemberId={chosen?.id ?? null}
        selectedMemberName={chosen?.label ?? null}
        onSelect={(m) => setChosen(m ? { id: m.id, label: getMemberDisplayName({ name: m.name, display_name: m.displayName }) } : null)}
        placeholder="Find the member…"
      />
      {chosen && (
        <button type="button" onClick={save} disabled={pending} className="px-3 py-1.5 text-sm bg-plum-600 hover:bg-plum-700 disabled:opacity-50 text-white rounded">
          {pending ? "Mapping…" : `Map to ${chosen.label}`}
        </button>
      )}
      {!row.email && (
        <p className="text-xs text-slate-500 dark:text-slate-400">No email to add as an alias, so this links the Stripe customer itself to the member.</p>
      )}
      {error && (
        <p role="alert" className="text-xs text-red-600 dark:text-red-400">
          {error}
        </p>
      )}
    </div>
  );
}

/** "Not a member": the reason and a note, then the decision. It can be undone from Handled customers. */
function NotAMember({ row, onDecided }: { row: UnmatchedStripeCustomer; onDecided: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState<NotMemberReason>(row.payments === 0 ? "deleted_no_activity" : "one_off_buyer");
  const [note, setNote] = useState("");
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={LINK}>
        Not a member
      </button>
      <ConfirmDialog
        open={open}
        onClose={() => setOpen(false)}
        title="Mark as not a member?"
        confirmLabel="Not a member"
        body={
          <div className="space-y-3">
            <p>It leaves this list and the Data Health count. It stays under Handled customers with your reason, and you can undo it there.</p>
            <label className="block font-medium text-slate-800 dark:text-slate-200">
              Why is it not a member?
              <select value={reason} onChange={(e) => setReason(e.target.value as NotMemberReason)} className={`${FIELD} mt-1 font-normal`}>
                {NOT_MEMBER_REASONS.map((r) => (
                  <option key={r} value={r}>
                    {NOT_MEMBER_REASON_LABELS[r]}
                  </option>
                ))}
              </select>
            </label>
            <label className="block font-medium text-slate-800 dark:text-slate-200">
              Note
              <textarea
                value={note}
                onChange={(e) => setNote(e.target.value)}
                maxLength={DECISION_NOTE_MAX}
                rows={3}
                className={`${FIELD} mt-1 font-normal`}
                placeholder={reason === "other" ? "What is this? A note is needed for Something else." : "Anything the next person should know"}
              />
            </label>
          </div>
        }
        onConfirm={async () => {
          const result = await markStripeCustomerNotMember({ stripeCustomerId: row.stripeCustomerId, reason, note });
          if ("error" in result) return result.error;
          onDecided(row.stripeCustomerId);
        }}
      />
    </>
  );
}

/** The customers staff already decided about, collapsed, each with who decided and why and an undo. Nothing leaves the page silently. */
function HandledCustomers({ handled }: { handled: HandledStripeCustomer[] }) {
  const router = useRouter();
  const [undone, setUndone] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const visible = handled.filter((h) => !undone.has(h.stripeCustomerId));
  if (visible.length === 0) return null;
  const undo = (id: string) => {
    setError(null);
    startTransition(async () => {
      const result = await undoStripeCustomerDecision(id);
      if ("error" in result) {
        setError(result.error);
        return;
      }
      setUndone((prev) => new Set(prev).add(id));
      router.refresh();
    });
  };
  return (
    <details className="border-t border-slate-200 dark:border-slate-800" data-testid="handled-customers">
      <summary className="cursor-pointer px-6 py-3 text-sm font-medium text-slate-700 dark:text-slate-300">Handled customers ({visible.length})</summary>
      {error && (
        <p role="alert" className="px-6 pb-2 text-xs text-red-600 dark:text-red-400">
          {error}
        </p>
      )}
      <div className="overflow-x-auto">
        <table className="w-full">
          <thead className="bg-slate-50 dark:bg-slate-800">
            <tr>
              <th className="px-6 py-3 text-left text-xs font-medium text-slate-500 dark:text-slate-400 uppercase">Stripe customer</th>
              <th className="px-6 py-3 text-left text-xs font-medium text-slate-500 dark:text-slate-400 uppercase">Decision</th>
              <th className="px-6 py-3 text-left text-xs font-medium text-slate-500 dark:text-slate-400 uppercase">Decided</th>
              <th className="px-6 py-3" />
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200 dark:divide-slate-700">
            {visible.map((h) => (
              <tr key={h.stripeCustomerId} className="align-top">
                <td className="px-6 py-3">
                  <CustomerCell row={h} />
                </td>
                <td className="px-6 py-3 text-sm text-slate-800 dark:text-slate-200">
                  {h.kind === "member" ? <>Linked to {h.memberName ?? "a member"}</> : <>Not a member: {h.reason ? NOT_MEMBER_REASON_LABELS[h.reason] : "other"}</>}
                  {h.note && <div className="text-xs text-slate-600 dark:text-slate-400">{h.note}</div>}
                </td>
                <td className="px-6 py-3 text-sm text-slate-600 dark:text-slate-400 whitespace-nowrap">
                  {h.decidedBy ?? "Staff"}
                  <div className="text-xs">{day(h.decidedAt)}</div>
                </td>
                <td className="px-6 py-3 text-right">
                  <button type="button" onClick={() => undo(h.stripeCustomerId)} disabled={pending} className={LINK}>
                    Undo
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

export default function UnmatchedStripeTable({
  rows,
  members,
  handled = [],
}: {
  rows: UnmatchedStripeCustomer[];
  members: SearchableMember[];
  handled?: HandledStripeCustomer[];
}) {
  const router = useRouter();
  const [decided, setDecided] = useState<Set<string>>(new Set());
  const visible = rows.filter((r) => !decided.has(r.stripeCustomerId));
  const onDecided = (id: string) => {
    setDecided((prev) => new Set(prev).add(id));
    router.refresh();
  };
  const table = useDataTable<UnmatchedStripeCustomer, SortColumn>({
    rows: visible,
    search: (r) => [r.name, r.email, ...r.bought].filter(Boolean).join(" "),
    getSortValue,
    defaultSort: { column: "paid", direction: "desc" },
  });
  const { sortColumn, sortDirection, handleSort } = table;
  const th = (label: string, column: SortColumn) => (
    <SortableTh label={label} active={sortColumn === column} direction={sortDirection} onClick={() => handleSort(column)} />
  );

  if (visible.length === 0) {
    return (
      <>
        <div className="px-6 py-8 text-center text-sm text-green-700 dark:text-green-400 font-medium">Every Stripe customer who paid matches a member or was set aside.</div>
        <HandledCustomers handled={handled} />
      </>
    );
  }

  return (
    <>
      <div className="overflow-x-auto">
        <TableKeyboardNav table={table} label="Unmatched Stripe customers">
          <table className="w-full">
            <thead className="bg-slate-50 dark:bg-slate-800">
              <tr>
                {th("Stripe customer", "customer")}
                {th("Paid", "paid")}
                {th("First payment", "first")}
                {th("Last payment", "last")}
                <th className="px-6 py-3 text-left text-xs font-medium text-slate-500 dark:text-slate-400 uppercase">Bought</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-slate-500 dark:text-slate-400 uppercase">Decide</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-700">
              {table.rows.map((row) => (
                <tr key={row.stripeCustomerId} className="align-top hover:bg-slate-50 dark:hover:bg-slate-800">
                  <td className="px-6 py-3">
                    <CustomerCell row={row} />
                  </td>
                  <td className="px-6 py-3 text-sm text-slate-900 dark:text-slate-100 whitespace-nowrap">{formatCents(row.paidCents, "usd")}</td>
                  <td className="px-6 py-3 text-sm text-slate-600 dark:text-slate-400 whitespace-nowrap">{day(row.firstPaidAt)}</td>
                  <td className="px-6 py-3 text-sm text-slate-600 dark:text-slate-400 whitespace-nowrap">{day(row.lastPaidAt)}</td>
                  <td className="px-6 py-3 text-sm text-slate-600 dark:text-slate-400">{row.bought.length > 0 ? row.bought.join(", ") : "—"}</td>
                  <td className="px-6 py-3 space-y-2">
                    <MapToMember row={row} members={members} onDecided={onDecided} />
                    <NotAMember row={row} onDecided={onDecided} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <DataTablePager table={table} itemLabel="customers" />
        </TableKeyboardNav>
      </div>
      <HandledCustomers handled={handled} />
    </>
  );
}
