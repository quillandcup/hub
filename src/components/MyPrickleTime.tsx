"use client";

import { useState } from "react";
import PrickleMinutesChart from "@/components/PrickleMinutesChart";
import type { MinutesByDay } from "@/lib/prickle-minutes";

/**
 * "Your time in prickles": the member's own minutes in the room, from attendance (not what they logged by hand).
 * `today` is the member's own calendar day (YYYY-MM-DD, in their zone), computed on the server.
 */
export default function MyPrickleTime({ minutesByDay, today }: { minutesByDay: MinutesByDay[]; today: string }) {
  const [range, setRange] = useState<"year" | "all">("year");
  const year = today.slice(0, 4);
  const first = minutesByDay[0]?.date ?? today;
  const from = range === "year" ? `${year}-01-01` : first;

  return (
    <section className="bg-white dark:bg-slate-900 rounded-lg border border-slate-200 dark:border-slate-800 p-5 mb-6">
      <h2 className="text-sm font-medium text-slate-600 dark:text-slate-400 uppercase tracking-wide mb-1">
        Your time in prickles
      </h2>
      <p className="text-xs text-slate-500 dark:text-slate-400 mb-3">
        From when you joined to when you left, counted on the day you joined. It doesn&apos;t include time you log by hand.
      </p>
      {minutesByDay.length === 0 ? (
        <p className="text-sm text-slate-600 dark:text-slate-400">Your time will show up here after your first prickle.</p>
      ) : (
        <PrickleMinutesChart
          minutesByDay={minutesByDay}
          from={from}
          to={today}
          extraControls={
            <select
              aria-label="Date range"
              value={range}
              onChange={(e) => setRange(e.target.value as "year" | "all")}
              className="px-2 py-1 text-sm border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800"
            >
              <option value="year">This year ({year})</option>
              <option value="all">All time</option>
            </select>
          }
        />
      )}
    </section>
  );
}
