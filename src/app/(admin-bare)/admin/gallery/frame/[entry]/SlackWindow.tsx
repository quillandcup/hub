import type { ReactNode } from "react";
import type { GalleryTheme } from "@/lib/gallery/view-state";

/**
 * The window (or, on a phone, the app's screen) Slack content is drawn in: a title bar, the content and the message box. Drawn for the
 * gallery only, so it is plausible rather than Slack's own. `SlackFrame` puts a bot's direct message in it, `LinkCards` a pasted link.
 */
export default function SlackWindow({ title, subtitle, theme, phone, children }: { title: string; subtitle: string; theme: GalleryTheme; phone: boolean; children: ReactNode }) {
  const dark = theme === "dark";
  const surface = dark ? "bg-[#1a1d21] text-[#d1d2d3]" : "bg-white text-[#1d1c1d]";
  const bar = dark ? "bg-[#222529] border-[#383b40]" : "bg-[#f8f8f8] border-[#dddddd]";
  const muted = dark ? "text-[#ababad]" : "text-[#616061]";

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
            {title}
            <small className={`block text-xs font-normal ${muted}`}>{subtitle}</small>
          </div>
        </div>
        <div className="flex-1 px-3 py-3.5 text-[15px]">{children}</div>
        <div className={`mx-3 mb-4 mt-2 rounded-xl px-3.5 py-3 text-[15px] ${muted} ${dark ? "bg-[#222529]" : "bg-[#f2f2f2]"}`}>Message {title}</div>
      </div>
    );
  }
  // The window leaves room under the message (min-h) for an open drop-down list, up to 240px tall, which hangs below the box it opens from.
  return (
    <div className={`w-[720px] max-w-full rounded-[10px] border ${surface} ${dark ? "border-[#383b40]" : "border-[#dddddd]"}`}>
      <div className={`flex items-center gap-2.5 rounded-t-[9px] border-b px-5 py-3 font-bold ${bar}`}>
        {title}
        <small className={`font-normal ${muted}`}>{subtitle}</small>
      </div>
      <div className="min-h-[26rem] px-5 pb-6 pt-[18px]">{children}</div>
    </div>
  );
}
