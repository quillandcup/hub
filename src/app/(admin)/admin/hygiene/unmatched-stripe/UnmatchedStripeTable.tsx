"use client";

import { useState, useTransition } from "react";
import { SortableTh } from "@/components/SortableTh";
import { useDataTable } from "@/lib/hooks/useDataTable";
import type { SortValue } from "@/lib/hooks/useTableSort";
import { DataTablePager } from "@/components/DataTablePager";
import TableKeyboardNav from "@/components/TableKeyboardNav";
import MemberSearch from "@/components/MemberSearch";
import Tooltip from "@/components/Tooltip";
import { getMemberDisplayName } from "@/lib/member-display-name";
import { formatCents } from "@/lib/member-transactions";
import { formatDate } from "@/lib/formatters";
import { ORG_TIMEZONE } from "@/lib/config";
import type { UnmatchedStripeCustomer } from "@/lib/unmatched-stripe-customers";
import { mapStripeCustomerToMember } from "./actions";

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

/** One row's "Map to member": a suggestion or a member search, then the button that writes the alias. */
function MapToMember({ row, members, onMapped }: { row: UnmatchedStripeCustomer; members: SearchableMember[]; onMapped: (id: string) => void }) {
  const [chosen, setChosen] = useState<{ id: string; label: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const save = () => {
    if (!chosen) return;
    setError(null);
    startTransition(async () => {
      const result = await mapStripeCustomerToMember(row.stripeCustomerId, chosen.id);
      if ("error" in result) setError(result.error);
      else onMapped(row.stripeCustomerId);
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
        <button
          type="button"
          onClick={save}
          disabled={pending || !row.email}
          className="px-3 py-1.5 text-sm bg-plum-600 hover:bg-plum-700 disabled:opacity-50 text-white rounded"
        >
          {pending ? "Mapping…" : `Map to ${chosen.label}`}
        </button>
      )}
      {error && (
        <p role="alert" className="text-xs text-red-600 dark:text-red-400">
          {error}
        </p>
      )}
    </div>
  );
}

export default function UnmatchedStripeTable({ rows, members }: { rows: UnmatchedStripeCustomer[]; members: SearchableMember[] }) {
  const [mapped, setMapped] = useState<Set<string>>(new Set());
  const visible = rows.filter((r) => !mapped.has(r.stripeCustomerId));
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
      <div className="px-6 py-8 text-center text-sm text-green-700 dark:text-green-400 font-medium">
        Every Stripe customer who paid matches a member.
      </div>
    );
  }

  return (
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
              <th className="px-6 py-3 text-left text-xs font-medium text-slate-500 dark:text-slate-400 uppercase">Map to member</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200 dark:divide-slate-700">
            {table.rows.map((row) => (
              <tr key={row.stripeCustomerId} className="align-top hover:bg-slate-50 dark:hover:bg-slate-800">
                <td className="px-6 py-3">
                  <div className="text-sm font-medium text-slate-900 dark:text-slate-100">{row.name ?? "No name in Stripe"}</div>
                  <div className="text-xs text-slate-600 dark:text-slate-400">{row.email ?? "No email in Stripe"}</div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 font-mono">{row.stripeCustomerId}</div>
                </td>
                <td className="px-6 py-3 text-sm text-slate-900 dark:text-slate-100 whitespace-nowrap">
                  {formatCents(row.paidCents, "usd")}
                  <div className="text-xs text-slate-500 dark:text-slate-400">
                    {row.payments === 0 ? "subscription, no payment yet" : `${row.payments} ${row.payments === 1 ? "payment" : "payments"}`}
                  </div>
                </td>
                <td className="px-6 py-3 text-sm text-slate-600 dark:text-slate-400 whitespace-nowrap">{day(row.firstPaidAt)}</td>
                <td className="px-6 py-3 text-sm text-slate-600 dark:text-slate-400 whitespace-nowrap">{day(row.lastPaidAt)}</td>
                <td className="px-6 py-3 text-sm text-slate-600 dark:text-slate-400">{row.bought.length > 0 ? row.bought.join(", ") : "—"}</td>
                <td className="px-6 py-3">
                  {row.email ? (
                    <MapToMember row={row} members={members} onMapped={(id) => setMapped((prev) => new Set(prev).add(id))} />
                  ) : (
                    <p className="text-xs text-slate-500 dark:text-slate-400">Add an email to the customer in Stripe first: the mapping is an email alias.</p>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <DataTablePager table={table} itemLabel="customers" />
      </TableKeyboardNav>
    </div>
  );
}
