"use client";

import Link from "next/link";
import { SortableTh } from "@/components/SortableTh";
import { useDataTable } from "@/lib/hooks/useDataTable";
import type { SortValue } from "@/lib/hooks/useTableSort";
import { DataTablePager } from "@/components/DataTablePager";
import TableKeyboardNav from "@/components/TableKeyboardNav";
import type { MemberWithBreaks } from "@/lib/membership-breaks-data";
import { formatAway, type BreakKind, type MembershipBreak, type MemberState } from "@/lib/membership-breaks";

const dayFormat = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

/** A calendar day (YYYY-MM-DD) as "Mar 3, 2026". */
function formatDay(ymd: string): string {
  return dayFormat.format(new Date(`${ymd}T00:00:00Z`));
}

const STATE_CHIP: Record<MemberState, { label: string; className: string }> = {
  active: { label: "active", className: "bg-green-100 dark:bg-green-900/30 text-green-700 dark:text-green-400" },
  on_hiatus: { label: "on hiatus", className: "bg-amber-100 dark:bg-amber-900/30 text-amber-800 dark:text-amber-300" },
  gone: { label: "left", className: "bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-400" },
};

/** One break as a line: when it began, and how it ended. */
export function describeBreak(kind: BreakKind, b: MembershipBreak): string {
  const began = `${kind === "hiatus" ? "Hiatus from" : "Cancelled"} ${formatDay(b.startedOn)}`;
  if (b.outcome === "returned" && b.returnedOn) return `${began} → back ${formatDay(b.returnedOn)} (${formatAway(b.days)})`;
  if (b.outcome === "on_hiatus") return `On hiatus since ${formatDay(b.startedOn)} (${formatAway(b.days)} so far)`;
  return `${began}, not back`;
}

type SortColumn = "member" | "times" | "latest";

function getSortValue(member: MemberWithBreaks, column: SortColumn): SortValue {
  switch (column) {
    case "member":
      return member.memberName.toLowerCase();
    case "times":
      return member.breaks.length;
    case "latest":
      return member.breaks[member.breaks.length - 1]?.startedOn ?? null;
  }
}

export default function BreakMembersTable({ kind, members }: { kind: BreakKind; members: MemberWithBreaks[] }) {
  const table = useDataTable<MemberWithBreaks, SortColumn>({
    rows: members,
    getSortValue,
    defaultSort: { column: "latest", direction: "desc" },
  });
  const { sortColumn, sortDirection, handleSort } = table;

  return (
    <div className="overflow-x-auto">
      <TableKeyboardNav table={table} label="Members">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 dark:bg-slate-800/50">
            <tr className="border-b border-slate-100 dark:border-slate-800">
              <SortableTh label="Member" active={sortColumn === "member"} direction={sortDirection} onClick={() => handleSort("member")} />
              <SortableTh label="Times" align="right" active={sortColumn === "times"} direction={sortDirection} onClick={() => handleSort("times")} />
              <SortableTh label="History (latest first)" active={sortColumn === "latest"} direction={sortDirection} onClick={() => handleSort("latest")} />
            </tr>
          </thead>
          <tbody>
            {table.rows.map((member) => {
              const chip = STATE_CHIP[member.state];
              return (
                <tr key={member.memberId} className="border-b border-slate-100 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/50">
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-2">
                      <Link href={`/admin/members/${member.memberId}`} className="font-medium text-plum-600 dark:text-plum-400 hover:underline">
                        {member.memberName}
                      </Link>
                      <span className={`inline-flex items-center px-1.5 py-0.5 rounded text-xs font-medium ${chip.className}`}>{chip.label}</span>
                    </div>
                    {member.memberRealName && (
                      <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">{member.memberRealName}</div>
                    )}
                  </td>
                  <td className="px-4 py-3 text-right text-sm font-medium text-slate-700 dark:text-slate-300">{member.breaks.length}</td>
                  <td className="px-4 py-3">
                    <div className="space-y-1">
                      {[...member.breaks].reverse().map((b) => (
                        <div key={b.startedOn} className="text-sm text-slate-600 dark:text-slate-400">
                          {describeBreak(kind, b)}
                        </div>
                      ))}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <DataTablePager table={table} itemLabel="members" />
      </TableKeyboardNav>
    </div>
  );
}
