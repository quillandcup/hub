"use client";

import Link from "next/link";
import { SortableTh } from "@/components/SortableTh";
import Tooltip from "@/components/Tooltip";
import { useTimeZone } from "@/components/Timezone";
import { formatRelativeTime } from "@/lib/formatters";
import { externalLinkProps } from "@/lib/notification-links";
import { notificationKindLabel, type InboxSortColumn } from "@/lib/notifications/inbox";
import type { InAppNotification } from "@/lib/channels/in-app";
import type { SortDirection } from "@/lib/hooks/useTableSort";
import type { RowSelection } from "@/lib/hooks/useRowSelection";

/** The card the inbox's table sits in (the page and the Demo gallery both wrap it in this). */
export const INBOX_CARD_CLASS = "overflow-hidden rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900";

/**
 * The inbox's table of notifications, from what it is given: the page's rows and its sort and selection state in the app
 * (`NotificationInbox`), a fixed list in the Demo gallery, so both draw the same rows.
 */
export default function InboxTable({
  rows,
  editing,
  selection,
  sortProps,
  emptyText,
  onOpen,
  onToggleRead,
  now,
}: {
  rows: InAppNotification[];
  /** Whether the selection checkboxes show ("Edit multiple"). */
  editing: boolean;
  selection: RowSelection;
  sortProps: (column: InboxSortColumn) => { active: boolean; direction: SortDirection; onClick: () => void };
  emptyText: string;
  onOpen: (n: InAppNotification) => void;
  onToggleRead: (n: InAppNotification) => void;
  /** The moment "5m ago" is counted to; the real clock unless the Demo gallery pins it. */
  now?: Date;
}) {
  const timeZone = useTimeZone();
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="bg-slate-50 dark:bg-slate-800">
          <tr>
            {editing && (
              <th className="w-10 px-4 py-3">
                <input
                  type="checkbox"
                  checked={selection.allSelected}
                  ref={(el) => {
                    if (el) el.indeterminate = selection.someSelected;
                  }}
                  onChange={selection.toggleAll}
                  disabled={rows.length === 0}
                  className="cursor-pointer accent-plum-600"
                  aria-label="Select all on this page"
                />
              </th>
            )}
            <th className="w-8 px-2 py-3">
              <span className="sr-only">Unread</span>
            </th>
            <th className="px-6 py-3 text-left text-xs font-medium uppercase tracking-wider text-slate-600 dark:text-slate-400">Notification</th>
            <SortableTh label="Type" {...sortProps("kind")} />
            <SortableTh label="Received" {...sortProps("created_at")} />
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
          {rows.length === 0 ? (
            <tr>
              <td colSpan={editing ? 5 : 4} className="px-6 py-8 text-center text-slate-600 dark:text-slate-400">
                {emptyText}
              </td>
            </tr>
          ) : (
            rows.map((n) => (
              <tr key={n.id} className={`${n.read ? "" : "bg-plum-50/60 dark:bg-plum-950/60"}`}>
                {editing && (
                  <td className="px-4 py-3">
                    <input
                      type="checkbox"
                      checked={selection.isSelected(n.id)}
                      onChange={() => selection.toggle(n.id)}
                      className="cursor-pointer accent-plum-600"
                      aria-label={`Select: ${n.text}`}
                    />
                  </td>
                )}
                <td className="px-2 py-3">{!n.read && <span role="img" aria-label="Unread" className="block h-2 w-2 rounded-full bg-plum-600" />}</td>
                <td className="px-6 py-3">
                  {n.url ? (
                    <Link
                      href={n.url}
                      {...externalLinkProps(n.url)}
                      onClick={() => onOpen(n)}
                      className={`hover:underline ${n.read ? "text-slate-600 dark:text-slate-400" : "font-medium text-slate-900 dark:text-slate-100"}`}
                    >
                      {n.text}
                    </Link>
                  ) : (
                    <span className={n.read ? "text-slate-600 dark:text-slate-400" : "font-medium text-slate-900 dark:text-slate-100"}>{n.text}</span>
                  )}
                  <button type="button" onClick={() => onToggleRead(n)} className="ml-2 text-xs text-plum-600 hover:underline dark:text-plum-400">
                    {n.read ? "Mark unread" : "Mark read"}
                  </button>
                </td>
                <td className="whitespace-nowrap px-6 py-3 text-slate-600 dark:text-slate-400">{notificationKindLabel(n.kind)}</td>
                <td className="whitespace-nowrap px-6 py-3 text-slate-600 dark:text-slate-400">
                  <Tooltip content={new Date(n.createdAt).toLocaleString()}>
                    <time dateTime={n.createdAt} suppressHydrationWarning>
                      {formatRelativeTime(n.createdAt, timeZone, now)}
                    </time>
                  </Tooltip>
                </td>
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}
