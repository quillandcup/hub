"use client";

import { BannerList, BellPanel } from "@/components/InAppNotifications";
import type { InAppNotification } from "@/lib/channels/in-app";

const noop = () => {};

/**
 * "In the Hub": the notification as the member's header shows it. The bell is the app's own open bell (`BellPanel`) and the banner its own
 * strip (`BannerList`), given the row the channel would store; both count "5m ago" from the pinned `now`, not the clock. A banner
 * appears only for a time-sensitive message that is still unread, as in the app.
 */
export default function InAppFrame({ notification, now }: { notification: InAppNotification; now: string }) {
  const at = new Date(now);
  return (
    <div className="flex w-[640px] max-w-full flex-col gap-6">
      {notification.banner && (
        <section aria-label="The banner under the header">
          <h2 className="mb-2 text-sm font-semibold text-slate-700 dark:text-slate-300">Banner under the header, while it is time-sensitive</h2>
          <div className="overflow-hidden rounded-lg border border-slate-300 dark:border-slate-700">
            <BannerList notifications={[notification]} error={null} markRead={noop} />
          </div>
        </section>
      )}
      <section aria-label="The bell">
        <h2 className="mb-2 text-sm font-semibold text-slate-700 dark:text-slate-300">In the bell, and the inbox</h2>
        <BellPanel notifications={[notification]} unreadCount={1} onOpen={noop} onMarkAllRead={noop} onSeeAll={noop} now={at} />
      </section>
    </div>
  );
}
