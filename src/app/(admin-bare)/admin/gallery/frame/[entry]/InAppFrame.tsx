"use client";

import { BannerList, BellPanel } from "@/components/InAppNotifications";
import InboxTable, { INBOX_CARD_CLASS } from "@/app/(member)/notifications/InboxTable";
import { useRowSelection } from "@/lib/hooks/useRowSelection";
import type { InAppNotification } from "@/lib/channels/in-app";
import type { GalleryInAppSurfaceId } from "@/lib/gallery/notification-channels";

const noop = () => {};
const sortProps = (column: string) => ({ active: column === "created_at", direction: "desc" as const, onClick: noop });

/**
 * "In the Hub": the notification on the surface chosen, each the app's own component given the row the channel would store, counting
 * "5m ago" from the pinned `now`, not the clock. The banner (`BannerList`) is the strip under the header and appears only for a
 * time-sensitive message that is still unread, as in the app; the bell (`BellPanel`) is the open dropdown; the notification center is
 * the message as a row of the Notifications page (`InboxTable`, the table that page draws).
 */
export default function InAppFrame({ notification, now, surface }: { notification: InAppNotification; now: string; surface: GalleryInAppSurfaceId }) {
  const at = new Date(now);
  const selection = useRowSelection([notification.id]);
  if (surface === "banner") {
    return (
      <section aria-label="The banner under the header" className="w-[56rem] max-w-full">
        {notification.banner ? (
          <div className="overflow-hidden rounded-lg border border-slate-300 dark:border-slate-700">
            <BannerList notifications={[notification]} error={null} markRead={noop} />
          </div>
        ) : (
          <p className="rounded-lg border border-slate-300 px-4 py-3 text-sm text-slate-700 dark:border-slate-700 dark:text-slate-300">
            This message is not time-sensitive, so it does not get a banner. It is in the bell and the notification center.
          </p>
        )}
      </section>
    );
  }
  if (surface === "center") {
    return (
      <section aria-label="The notification center" className="w-[56rem] max-w-full">
        <h2 className="mb-3 text-2xl font-bold text-slate-900 dark:text-slate-100">Notifications</h2>
        <div className={INBOX_CARD_CLASS}>
          <InboxTable rows={[notification]} editing={false} selection={selection} sortProps={sortProps} emptyText="No notifications yet." onOpen={noop} onToggleRead={noop} now={at} />
        </div>
      </section>
    );
  }
  return (
    <section aria-label="The bell">
      <BellPanel notifications={[notification]} unreadCount={1} onOpen={noop} onMarkAllRead={noop} onSeeAll={noop} now={at} />
    </section>
  );
}
