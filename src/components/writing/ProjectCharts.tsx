"use client";

import { useMemo, useState } from "react";
import { AreaChart, Area, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from "recharts";
import { computeCumulativeSeries, entriesAsDeltas, MEASURE_LABELS, type WritingMeasure } from "@/lib/writing-projects";
import { bucketTotals, type ChartGranularity } from "@/lib/time-buckets";
import type { EntryRow } from "@/app/(member)/projects/actions";
import HintTip from "@/components/Tooltip";

const HEATMAP_WEEKS = 12;
const DAY_MS = 24 * 60 * 60 * 1000;

type ChartView = "total" | ChartGranularity;
type ChartRange = "all" | "year";

const VIEW_LABELS: Record<ChartView, string> = {
  total: "Running total",
  day: "Added per day",
  week: "Added per week",
  month: "Added per month",
};

const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Today's date (YYYY-MM-DD) in the viewer's own zone. */
function todayIso(): string {
  return new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}

function formatBarLabel(granularity: ChartGranularity) {
  return (dateStr: unknown) => {
    if (typeof dateStr !== "string") return "";
    if (granularity === "month") return MONTH_NAMES[Number(dateStr.split("-")[1]) - 1] ?? "";
    return formatDateLabel(dateStr);
  };
}

function formatDateLabel(dateStr: unknown) {
  if (typeof dateStr !== "string") return "";
  const [, m, d] = dateStr.split("-");
  return `${Number(m)}/${Number(d)}`;
}

/** Sunday-start grid of the last HEATMAP_WEEKS weeks, ending on the most recent Saturday on/after `today`. */
function buildHeatmapWeeks(totalsByDate: Map<string, number>, today: Date): { date: string; total: number }[][] {
  const end = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()));
  const daysToSaturday = 6 - end.getUTCDay();
  end.setUTCDate(end.getUTCDate() + daysToSaturday);

  const weeks: { date: string; total: number }[][] = [];
  for (let w = HEATMAP_WEEKS - 1; w >= 0; w--) {
    const week: { date: string; total: number }[] = [];
    for (let d = 0; d < 7; d++) {
      const dayMs = end.getTime() - w * 7 * DAY_MS - (6 - d) * DAY_MS;
      const iso = new Date(dayMs).toISOString().slice(0, 10);
      week.push({ date: iso, total: totalsByDate.get(iso) ?? 0 });
    }
    weeks.push(week);
  }
  return weeks;
}

function heatmapColor(total: number, max: number): string {
  if (total <= 0) return "bg-slate-100 dark:bg-slate-800";
  const ratio = max > 0 ? total / max : 0;
  if (ratio > 0.75) return "bg-plum-700";
  if (ratio > 0.5) return "bg-plum-600";
  if (ratio > 0.25) return "bg-plum-400";
  return "bg-plum-200 dark:bg-plum-900";
}

interface ProjectChartsProps {
  entries: EntryRow[];
  /** The project's starting balance per measure: a set total replaces the whole total, balance included. */
  startingBalances?: Partial<Record<WritingMeasure, number>>;
}

export default function ProjectCharts({ entries, startingBalances = {} }: ProjectChartsProps) {
  const measuresWithEntries = useMemo(() => {
    const counts = new Map<WritingMeasure, number>();
    for (const e of entries) counts.set(e.measure, (counts.get(e.measure) ?? 0) + 1);
    return [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([m]) => m);
  }, [entries]);

  const [measure, setMeasure] = useState<WritingMeasure | null>(measuresWithEntries[0] ?? null);
  const activeMeasure = measure ?? measuresWithEntries[0] ?? null;

  const measureEntries = useMemo(
    () => entries.filter((e) => e.measure === activeMeasure),
    [entries, activeMeasure]
  );

  const startingBalance = activeMeasure ? startingBalances[activeMeasure] ?? 0 : 0;
  const series = useMemo(() => computeCumulativeSeries(measureEntries, startingBalance), [measureEntries, startingBalance]);

  // What each day added: a set total counts the difference from the total before it, not its whole value.
  const totalsByDate = useMemo(() => {
    const totals = new Map<string, number>();
    for (const e of entriesAsDeltas(measureEntries, startingBalance)) {
      totals.set(e.entryDate, (totals.get(e.entryDate) ?? 0) + e.amount);
    }
    return totals;
  }, [measureEntries, startingBalance]);

  const [view, setView] = useState<ChartView>("total");
  const [range, setRange] = useState<ChartRange>("all");
  const today = todayIso();
  const year = today.slice(0, 4);

  const deltas = useMemo(() => entriesAsDeltas(measureEntries, startingBalance), [measureEntries, startingBalance]);

  const rangeFrom = range === "year" ? `${year}-01-01` : (deltas[0]?.entryDate ?? today);
  const rangeTo = range === "year" && view === "month" ? `${year}-12-31` : today;

  const barData = useMemo(
    () => (view === "total" ? [] : bucketTotals(deltas, view, rangeFrom, rangeTo)),
    [deltas, view, rangeFrom, rangeTo]
  );

  const lineData = useMemo(() => {
    if (range === "all") return series;
    const from = `${year}-01-01`;
    const before = [...series].reverse().find((p) => p.entryDate < from)?.total ?? startingBalance;
    const inYear = series.filter((p) => p.entryDate >= from);
    return inYear[0]?.entryDate === from ? inYear : [{ entryDate: from, total: before }, ...inYear];
  }, [series, range, year, startingBalance]);

  const heatmapWeeks = useMemo(() => buildHeatmapWeeks(totalsByDate, new Date()), [totalsByDate]);
  const maxDayTotal = Math.max(0, ...[...totalsByDate.values()]);

  if (!activeMeasure) return null;

  return (
    <div className="bg-white dark:bg-slate-900 rounded-lg border border-slate-200 dark:border-slate-800 p-5">
      <div className="flex items-center justify-between mb-4">
        <h2 className="text-sm font-medium text-slate-600 dark:text-slate-400 uppercase tracking-wide">Stats</h2>
        {measuresWithEntries.length > 1 && (
          <select
            value={activeMeasure}
            onChange={(e) => setMeasure(e.target.value as WritingMeasure)}
            className="px-2 py-1 text-sm border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800"
          >
            {measuresWithEntries.map((m) => (
              <option key={m} value={m}>
                {MEASURE_LABELS[m]}
              </option>
            ))}
          </select>
        )}
      </div>

      <div className="flex flex-wrap gap-2 mb-3">
        <select
          aria-label="Chart type"
          value={view}
          onChange={(e) => setView(e.target.value as ChartView)}
          className="px-2 py-1 text-sm border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800"
        >
          {(Object.keys(VIEW_LABELS) as ChartView[]).map((v) => (
            <option key={v} value={v}>
              {VIEW_LABELS[v]}
            </option>
          ))}
        </select>
        <select
          aria-label="Date range"
          value={range}
          onChange={(e) => setRange(e.target.value as ChartRange)}
          className="px-2 py-1 text-sm border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800"
        >
          <option value="all">All time</option>
          <option value="year">This year ({year})</option>
        </select>
      </div>

      {view === "total" ? (
      <ResponsiveContainer width="100%" height={200}>
          <AreaChart data={lineData}>
            <CartesianGrid strokeDasharray="3 3" className="stroke-slate-200 dark:stroke-slate-700" />
            <XAxis dataKey="entryDate" tickFormatter={formatDateLabel} className="text-xs fill-slate-600 dark:fill-slate-400" />
            <YAxis className="text-xs fill-slate-600 dark:fill-slate-400" />
            <Tooltip
              labelFormatter={formatDateLabel}
              formatter={(value) => [`${Number(value).toLocaleString()} ${MEASURE_LABELS[activeMeasure].toLowerCase()}`, "Total"]}
              contentStyle={{
                backgroundColor: "var(--tooltip-bg, #1e293b)",
                border: "none",
                borderRadius: "8px",
                color: "var(--tooltip-text, #fff)",
              }}
            />
            <Area type="monotone" dataKey="total" stroke="#b65a88" fill="#b65a88" fillOpacity={0.5} name="Total" />
          </AreaChart>
        </ResponsiveContainer>
      ) : (
        <ResponsiveContainer width="100%" height={200}>
          <BarChart data={barData}>
            <CartesianGrid strokeDasharray="3 3" className="stroke-slate-200 dark:stroke-slate-700" />
            <XAxis dataKey="start" tickFormatter={formatBarLabel(view)} className="text-xs fill-slate-600 dark:fill-slate-400" />
            <YAxis className="text-xs fill-slate-600 dark:fill-slate-400" />
            <Tooltip
              labelFormatter={formatBarLabel(view)}
              formatter={(value) => [`${Number(value).toLocaleString()} ${MEASURE_LABELS[activeMeasure].toLowerCase()}`, "Added"]}
              contentStyle={{
                backgroundColor: "var(--tooltip-bg, #1e293b)",
                border: "none",
                borderRadius: "8px",
                color: "var(--tooltip-text, #fff)",
              }}
            />
            <Bar dataKey="total" fill="#b65a88" name="Added" radius={[3, 3, 0, 0]} />
          </BarChart>
        </ResponsiveContainer>
      )}

      <div className="mt-6 flex flex-col items-center">
        <div className="flex gap-1.5">
          {heatmapWeeks.map((week, wi) => (
            <div key={wi} className="flex flex-col gap-1.5">
              {week.map((day) => (
                <HintTip key={day.date} content={`${day.date}: ${day.total.toLocaleString()} ${MEASURE_LABELS[activeMeasure].toLowerCase()}`}>
                  <div
                    className={`w-5 h-5 rounded-sm ${heatmapColor(day.total, maxDayTotal)}`}
                  />
                </HintTip>
              ))}
            </div>
          ))}
        </div>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-2">Last {HEATMAP_WEEKS} weeks</p>
      </div>
    </div>
  );
}
