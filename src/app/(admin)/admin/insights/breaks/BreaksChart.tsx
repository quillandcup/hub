"use client";

import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer } from "recharts";
import type { BreakMonth } from "@/lib/membership-breaks";

const STARTED_COLOR = "#94a3b8";
const RETURNED_COLOR = "#b65a88";

/** Breaks that began and returns from them, per month, from the first month with either. */
export default function BreaksChart({
  data,
  startedLabel,
  returnedLabel,
}: {
  data: BreakMonth[];
  startedLabel: string;
  returnedLabel: string;
}) {
  if (data.length === 0) {
    return (
      <div className="h-48 flex items-center justify-center text-slate-500 dark:text-slate-400 text-sm">
        Nothing to chart yet
      </div>
    );
  }

  return (
    <ResponsiveContainer width="100%" height={260}>
      <BarChart data={data} margin={{ top: 8, right: 16, left: 0, bottom: 0 }}>
        <CartesianGrid strokeDasharray="3 3" stroke="currentColor" strokeOpacity={0.1} />
        <XAxis
          dataKey="label"
          tick={{ fontSize: 11, fill: "currentColor" }}
          tickLine={false}
          axisLine={false}
          interval="preserveStartEnd"
        />
        <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: "currentColor" }} tickLine={false} axisLine={false} width={28} />
        <Tooltip
          content={({ active, payload, label }) => {
            if (!active || !payload?.length) return null;
            return (
              <div className="bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg px-3 py-2 shadow text-sm">
                <div className="font-medium text-slate-700 dark:text-slate-200">{label}</div>
                {payload.map((p) => (
                  <div key={String(p.dataKey)} className="text-slate-600 dark:text-slate-300">
                    {p.name}: {p.value as number}
                  </div>
                ))}
              </div>
            );
          }}
        />
        <Legend wrapperStyle={{ fontSize: 12 }} />
        <Bar dataKey="started" name={startedLabel} fill={STARTED_COLOR} radius={[3, 3, 0, 0]} />
        <Bar dataKey="returned" name={returnedLabel} fill={RETURNED_COLOR} radius={[3, 3, 0, 0]} />
      </BarChart>
    </ResponsiveContainer>
  );
}
