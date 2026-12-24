"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import LifecycleButton from "@/components/LifecycleButton";
import Icon from "@/components/Icon";
import { formatZoomMeetingId } from "@/lib/zoom-pins";

type Result = { success: true; changed: boolean; reprocessError?: string } | { error: string };

export interface PinnedZoomLink {
  /** Zoom's meeting id, digits only. */
  zoomMeetingId: string;
}


/**
 * Which Zoom link belongs to this prickle. Attendance matching otherwise counts any Zoom meeting that runs while the prickle does;
 * with a pin, a meeting on the pinned link counts only for the prickles it is pinned to, and this prickle counts only meetings on
 * its pinned links (src/lib/zoom-pins.ts). Pinning and removing rebuild the attendance they touch.
 */
export default function ZoomLinkPin({
  items,
  onPin,
  onUnpin,
}: {
  items: PinnedZoomLink[];
  onPin: (input: string) => Promise<Result>;
  onUnpin: (zoomMeetingId: string) => Promise<Result>;
}) {
  const router = useRouter();
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const run = async (work: () => Promise<Result>, done: string) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const result = await work();
      if ("error" in result) {
        setError(result.error);
        return false;
      }
      if (result.reprocessError) setError(`Saved, but attendance wasn't rebuilt (${result.reprocessError}). Run attendance processing for this prickle's dates.`);
      else setNotice(result.changed ? done : "Nothing changed.");
      router.refresh();
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong");
      return false;
    } finally {
      setBusy(false);
    }
  };

  const pin = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!input.trim()) return;
    if (await run(() => onPin(input), "Pinned. Attendance for this prickle was rebuilt.")) setInput("");
  };

  return (
    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-4">
      <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 mb-1">Zoom link for this prickle</h2>
      <p className="text-xs text-slate-500 dark:text-slate-400 mb-3">
        {items.length === 0
          ? "Not pinned: any Zoom meeting running at the same time counts as attendance. Pin the link this prickle runs on when another room runs at the same time."
          : "Only meetings on the pinned links count as attendance here, and those links count only for the prickles they are pinned to."}
      </p>
      {items.length > 0 && (
        <ul className="space-y-2 mb-3">
          {items.map((item) => (
            <li key={item.zoomMeetingId} className="flex items-center justify-between gap-4 text-sm">
              <span className="flex items-center gap-2 text-slate-700 dark:text-slate-300">
                <Icon name="link" className="h-4 w-4" />
                <span className="font-mono">{formatZoomMeetingId(item.zoomMeetingId)}</span>
              </span>
              <LifecycleButton
                action="delete"
                noun="Zoom link"
                title={formatZoomMeetingId(item.zoomMeetingId)}
                detail="Attendance for the time it covers is rebuilt, and meetings at the same time count by time again."
                variant="icon"
                disabled={busy}
                className="p-1 text-slate-500 hover:text-red-600 disabled:opacity-50"
                onRun={() => void run(() => onUnpin(item.zoomMeetingId), "Removed. Attendance for this prickle was rebuilt.")}
              />
            </li>
          ))}
        </ul>
      )}
      <form onSubmit={pin} className="flex gap-2">
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          aria-label="Zoom link or meeting ID"
          placeholder="Paste a Zoom link or meeting ID"
          className="w-full px-3 py-2 border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-sm"
        />
        <button type="submit" disabled={busy || !input.trim()} className="px-3 py-2 text-sm bg-plum-600 text-white rounded-lg hover:bg-plum-700 disabled:opacity-50 whitespace-nowrap">
          {busy ? "Saving..." : "Pin link"}
        </button>
      </form>
      {notice && <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">{notice}</p>}
      {error && <p className="mt-2 text-sm text-red-600 dark:text-red-400">{error}</p>}
    </div>
  );
}
