"use client";

import { useSyncExternalStore, type ComponentProps } from "react";
import { Message } from "slack-blocks-to-jsx";
import "slack-blocks-to-jsx/dist/style.css";
import "./slack-select.css";
import type { GalleryTheme } from "@/lib/gallery/view-state";

type Blocks = ComponentProps<typeof Message>["blocks"];

/**
 * A Slack direct message from the bot, drawn from the blocks the Slack channel posts (`slackBlocks()`), by the same renderer the
 * demo scenes use. The window around it (or the phone) is drawn here, not Slack's own. The library formats the time in the
 * browser's zone, so the message is drawn once the page is in the browser, never on the server (the two would disagree). `home` draws the
 * app's Home tab (the blocks the app publishes there) instead of a direct message: the same window with its Home, Messages and About tabs.
 */
export default function SlackFrame({ blocks, name, logo, sentAt, theme, phone, home = false }: { blocks: unknown[]; name: string; logo: string; sentAt: string; theme: GalleryTheme; phone: boolean; home?: boolean }) {
  const hydrated = useSyncExternalStore(
    () => () => {},
    () => true,
    () => false,
  );
  const dark = theme === "dark";
  const message = hydrated ? <Message blocks={blocks as Blocks} name={name} logo={logo} time={new Date(sentAt)} theme={theme} /> : null;
  const surface = dark ? "bg-[#1a1d21] text-[#d1d2d3]" : "bg-white text-[#1d1c1d]";
  const bar = dark ? "bg-[#222529] border-[#383b40]" : "bg-[#f8f8f8] border-[#dddddd]";
  const muted = dark ? "text-[#ababad]" : "text-[#616061]";

  const tabs = (
    <div className={`flex gap-[18px] border-b px-5 text-sm ${dark ? "border-[#383b40]" : "border-[#dddddd]"}`} aria-hidden="true">
      {["Home", "Messages", "About"].map((t) => (
        <span key={t} className={`-mb-px border-b-[3px] py-2.5 ${t === "Home" ? `font-bold ${dark ? "border-[#d1d2d3]" : "border-[#4a154b]"}` : `border-transparent ${muted}`}`}>
          {t}
        </span>
      ))}
    </div>
  );

  if (phone) {
    return (
      <div className={`flex min-h-[46rem] w-[390px] max-w-full flex-col overflow-hidden rounded-[2.75rem] border-[10px] border-[#101114] ${surface}`}>
        <div className={`flex justify-between px-7 pb-1.5 pt-3.5 text-[15px] font-semibold ${bar}`} aria-hidden="true">
          <span>10:42</span>
          <span>5G</span>
        </div>
        <div className={`flex items-center gap-2.5 border-b px-3.5 pb-2.5 pt-2 ${bar}`}>
          <span className={`text-2xl ${muted}`} aria-hidden="true">
            ‹
          </span>
          <div className="text-[17px] font-bold leading-tight">
            {name}
            <small className={`block text-xs font-normal ${muted}`}>App</small>
          </div>
        </div>
        {home && tabs}
        <div className="flex-1 px-3 py-3.5 text-[15px]">{message}</div>
        {!home && <div className={`mx-3 mb-4 mt-2 rounded-xl px-3.5 py-3 text-[15px] ${muted} ${dark ? "bg-[#222529]" : "bg-[#f2f2f2]"}`}>Message {name}</div>}
      </div>
    );
  }
  // A message's window leaves room under it (min-h) for an open drop-down list, up to 240px tall, which hangs below the box it opens from.
  return (
    <div className={`w-[720px] max-w-full rounded-[10px] border ${surface} ${dark ? "border-[#383b40]" : "border-[#dddddd]"}`}>
      <div className={`flex items-center gap-2.5 rounded-t-[9px] border-b px-5 py-3 font-bold ${bar}`}>
        {name}
        {!home && <small className={`font-normal ${muted}`}>Direct message</small>}
      </div>
      {home && tabs}
      <div className={`px-5 pb-6 pt-[18px] ${home ? "" : "min-h-[26rem]"}`}>{message}</div>
    </div>
  );
}
