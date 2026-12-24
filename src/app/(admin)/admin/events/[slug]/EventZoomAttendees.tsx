"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import type { EventZoomAttendance } from "@/lib/event-zoom-attendance";

/**
 * "Attended on Zoom, not on the roster": the members recorded in the event's Zoom room who are not
 * attendees yet, to add in one go. Nothing is written until staff click; the add is the same one
 * the buyers list uses (the attendees route), so a member already on the roster is skipped.
 * Hidden when the event has no Zoom attendance (an in-person retreat).
 */
export default function EventZoomAttendees({ eventId, onAttendeesChanged }: { eventId: string; onAttendeesChanged: () => Promise<void> | void }) {
  const [found, setFound] = useState<EventZoomAttendance | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/admin/events/${eventId}/zoom-attendees`);
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || "Failed to load the Zoom attendees");
      const data = body as EventZoomAttendance;
      setFound(data);
      // The host is listed but starts unchecked: they run the session, they are not a guest.
      setSelected(new Set(data.attendees.filter((a) => !a.is_host).map((a) => a.member_id)));
    } catch (err: any) {
      setError(err.message);
    }
  }, [eventId]);

  useEffect(() => {
    load();
  }, [load]);

  const toggle = (memberId: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(memberId)) next.delete(memberId);
      else next.add(memberId);
      return next;
    });

  const addSelected = async () => {
    if (selected.size === 0) return;
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      const results = await Promise.all(
        Array.from(selected).map((memberId) =>
          fetch(`/api/admin/events/${eventId}/attendees`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ memberId }),
          })
        )
      );
      const failed = results.filter((r) => !r.ok).length;
      const added = results.length - failed;
      await onAttendeesChanged();
      await load();
      setResult(`Added ${added} ${added === 1 ? "member" : "members"} to the roster${failed > 0 ? `, ${failed} could not be added` : ""}.`);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  if (!found?.hasZoomAttendance) return error ? <p className="mt-4 text-sm text-red-600">{error}</p> : null;

  return (
    <div className="mt-4">
      {error && <p className="text-sm text-red-600 mb-2">{error}</p>}
      {result && <p role="status" className="text-sm text-green-700 dark:text-green-400 mb-2">{result}</p>}
      {found.attendees.length === 0 ? (
        <p className="text-sm text-gray-600 dark:text-slate-400">Everyone who attended on Zoom is already on the roster.</p>
      ) : (
        <div>
          <h3 className="text-sm font-semibold mb-1">Attended on Zoom, not on the roster ({found.attendees.length})</h3>
          <ul className="divide-y divide-gray-200 dark:divide-slate-800">
            {found.attendees.map((a) => (
              <li key={a.member_id} className="flex items-start gap-2 py-1.5 text-sm">
                <input type="checkbox" aria-label={`Add ${a.member_name}`} checked={selected.has(a.member_id)} onChange={() => toggle(a.member_id)} className="mt-1" />
                <span className="min-w-0 flex-1">
                  <Link href={`/admin/members/${a.member_id}`} className="font-medium text-plum-600 dark:text-plum-400 hover:underline">
                    {a.member_name}
                  </Link>
                  {a.member_real_name && <span className="ml-2 text-xs text-slate-500 dark:text-slate-400">{a.member_real_name}</span>}
                  <span className="block text-xs text-slate-500 dark:text-slate-400">
                    {[a.bought_ticket ? "Bought a ticket" : "No ticket recorded", `${a.minutes} min on Zoom`, a.member_status, a.is_host ? "Hosts this session: not chosen by default" : null].filter(Boolean).join(" · ")}
                  </span>
                </span>
              </li>
            ))}
          </ul>
          <button
            type="button"
            onClick={addSelected}
            disabled={busy || selected.size === 0}
            className="mt-2 px-3 py-1.5 bg-plum-600 text-white rounded hover:bg-plum-700 text-sm disabled:opacity-50"
          >
            {busy ? "Adding..." : `Add ${selected.size} from Zoom`}
          </button>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            {`Members who were in the Zoom room for at least ${found.minMinutes} minutes${found.briefly > 0 ? ` (${found.briefly} stayed less and are not listed)` : ""}. Buyers are added as purchased tickets; the others with no ticket recorded, which you can set on the attendee afterwards. Adding also gives the event's badge, if it has one.`}
          </p>
        </div>
      )}
    </div>
  );
}
