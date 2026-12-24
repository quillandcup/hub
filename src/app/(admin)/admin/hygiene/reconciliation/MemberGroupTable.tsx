"use client";

import Link from "next/link";
import { DataTablePager } from "@/components/DataTablePager";
import { DataTableSearch } from "@/components/DataTableSearch";
import { SortableTh } from "@/components/SortableTh";
import type { BreakdownRow } from "@/lib/active-member-breakdown";
import { useDataTable } from "@/lib/hooks/useDataTable";

type Column = "name" | "reason" | "endsOn";

const getSortValue = (row: BreakdownRow, column: Column) => (column === "name" ? row.name : column === "reason" ? row.reason : (row.endsOn ?? ""));

/** One group's members: each by name, linked to their admin member page, with what puts them in the group. */
export default function MemberGroupTable({ rows, endsLabel }: { rows: BreakdownRow[]; endsLabel: string }) {
  const table = useDataTable<BreakdownRow, Column>({
    rows,
    getSortValue,
    search: (row) => `${row.name} ${row.reason}`,
    defaultSort: { column: "name", direction: "asc" },
  });
  if (rows.length === 0) return <p className="text-sm text-slate-500 dark:text-slate-400">Nobody is in this group.</p>;
  return (
    <div className="space-y-3">
      <DataTableSearch table={table} label="Search this group" />
      <div className="overflow-x-auto bg-white dark:bg-slate-900 rounded-lg border border-slate-200 dark:border-slate-800">
        <table className="w-full text-sm" data-testid="member-group-rows">
          <thead className="bg-slate-50 dark:bg-slate-800/50 text-left">
            <tr>
              <SortableTh label="Member" {...table.sortProps("name")} />
              <SortableTh label="Why they are here" {...table.sortProps("reason")} />
              <SortableTh label={endsLabel} {...table.sortProps("endsOn")} />
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {table.rows.map((row) => (
              <tr key={row.memberId}>
                <th scope="row" className="px-6 py-3 text-left font-medium">
                  <Link href={`/admin/members/${row.memberId}`} className="text-plum-600 hover:text-plum-700 dark:text-plum-400 hover:underline">
                    {row.name}
                  </Link>
                </th>
                <td className="px-6 py-3 text-slate-700 dark:text-slate-300">{row.reason}</td>
                <td className="px-6 py-3 tabular-nums text-slate-600 dark:text-slate-400">{row.endsOn ?? "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <DataTablePager table={table} itemLabel="members" />
    </div>
  );
}
