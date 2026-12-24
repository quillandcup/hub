"use client";

import { useState } from "react";
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from "recharts";
import { bucketTotals, type ChartGranularity } from "@/lib/time-buckets";
import type { MinutesByDay } from "@/lib/prickle-minutes";

const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const SELECT_CLASS =
  "px-2 py-1 text-sm border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800";

const TOOLTIP_STYLE = {
  backgroundColor: "#1e293b",
  border: "none",
  borderRadius: "8px",
  color: "#fff",
  fontSize: "12px",
};

function bucketLabel(granularity: ChartGranularity) {
  return (iso: unknown) => {
    if (typeof iso !== "string") return "";
    const [, m, d] = iso.split("-");
    return granularity === "month" ? (MONTH_NAMES[Number(m) - 1] ?? "") : `${Number(m)}/${Number(d)}`;
  };
}

/**
 * Minutes in prickles as bars per day, week or month between `from` and `to` (YYYY-MM-DD), quiet periods as 0,
 * for all prickles or only writing ones. `extraControls` sit beside the two menus (a date range, say).
 */
export default function PrickleMinutesChart({
  minutesByDay,
  from,
  to,
  extraControls,
  defaultGranularity = "month",
}: {
  minutesByDay: MinutesByDay[];
  from: string;
  to: string;
  extraControls?: React.ReactNode;
  defaultGranularity?: ChartGranularity;
}) {
  const [granularity, setGranularity] = useState<ChartGranularity>(defaultGranularity);
  const [which, setWhich] = useState<"all" | "writing">("all");

  const data = bucketTotals(
    minutesByDay.map((d) => ({ entryDate: d.date, amount: d[which] })),
    granularity,
    from,
    to
  ).map((b) => ({ ...b, total: Math.round(b.total) }));
  const totalMinutes = data.reduce((sum, b) => sum + b.total, 0);

  return (
    <div>
      <div className="flex flex-wrap items-center gap-2 mb-3">
        <select
          aria-label="Group by"
          value={granularity}
          onChange={(e) => setGranularity(e.target.value as ChartGranularity)}
          className={SELECT_CLASS}
        >
          <option value="day">Per day</option>
          <option value="week">Per week</option>
          <option value="month">Per month</option>
        </select>
        <select
          aria-label="Which prickles"
          value={which}
          onChange={(e) => setWhich(e.target.value as "all" | "writing")}
          className={SELECT_CLASS}
        >
          <option value="all">All prickles</option>
          <option value="writing">Writing prickles only</option>
        </select>
        {extraControls}
      </div>
      <p className="text-sm text-slate-600 dark:text-slate-400 mb-2">
        {Math.round(totalMinutes / 60).toLocaleString()} hours ({totalMinutes.toLocaleString()} minutes) in this range
      </p>
      <ResponsiveContainer width="100%" height={260}>
        <BarChart data={data} margin={{ left: 0, right: 10, top: 4, bottom: 4 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="currentColor" className="text-slate-200 dark:text-slate-700" />
          <XAxis dataKey="start" tickFormatter={bucketLabel(granularity)} tick={{ fontSize: 12 }} />
          <YAxis tick={{ fontSize: 11 }} />
          <Tooltip
            contentStyle={TOOLTIP_STYLE}
            labelFormatter={bucketLabel(granularity)}
            formatter={(value) => [`${Number(value).toLocaleString()} min`, "Time"]}
          />
          <Bar dataKey="total" fill="#b65a88" radius={[4, 4, 0, 0]} name="Minutes" />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
