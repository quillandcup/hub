"use client"

import { useState, useRef } from "react"
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from "recharts"

import type { TopEntry, TypeEntry, HourEntry, DowEntry, MinutesByDay } from "@/lib/community-stats"
import { bucketTotals, type ChartGranularity } from "@/lib/time-buckets"
export type { TopEntry, TypeEntry, HourEntry, DowEntry }

interface Props {
  topHosts: TopEntry[]
  topAttendees: TopEntry[]
  prickleTypes: TypeEntry[]
  hourCoverage: HourEntry[]
  dayOfWeek: DowEntry[]
  minutesByDay: MinutesByDay[]
  /** The page's date range (YYYY-MM-DD), so quiet periods inside it show as 0. */
  from: string
  to: string
  sinceLabel: string
}

const TOOLTIP_STYLE = {
  backgroundColor: "#1e293b",
  border: "none",
  borderRadius: "8px",
  color: "#fff",
  fontSize: "12px",
}

function heatClass(pct: number): string {
  if (pct >= 90) return "bg-plum-600 text-white"
  if (pct >= 75) return "bg-plum-400 text-white"
  if (pct >= 50) return "bg-plum-200 text-slate-700"
  if (pct >= 25) return "bg-plum-100 text-slate-600"
  if (pct > 0)   return "bg-slate-100 text-slate-400"
  return "bg-slate-50 text-slate-300"
}

function formatHour(h: number): string {
  if (h === 0) return "12a"
  if (h < 12) return `${h}a`
  if (h === 12) return "12p"
  return `${h - 12}p`
}

function clockFill(pct: number): string {
  if (pct >= 90) return "#613048" // plum-900
  if (pct >= 75) return "#8b3e64" // plum-700
  if (pct >= 50) return "#b65a88" // plum-500
  if (pct >= 25) return "#dca4c0" // plum-300
  if (pct > 0)   return "#f4e5ed" // plum-100
  return "#f0f4f8"
}

function ClockHeatmap({ hourCoverage }: { hourCoverage: HourEntry[] }) {
  const containerRef = useRef<HTMLDivElement>(null)
  const [tooltip, setTooltip] = useState<{ hour: number; pct: number; x: number; y: number } | null>(null)

  const size = 300
  const cx = size / 2
  const cy = size / 2
  // Outer ring = AM (0–11), inner ring = PM (12–23)
  const amOuter = 116, amInner = 72
  const pmOuter = 68, pmInner = 28
  const labelR = 132

  function polar(r: number, deg: number) {
    const rad = ((deg - 90) * Math.PI) / 180
    return { x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad) }
  }

  function wedge(slot: number, innerR: number, outerR: number): string {
    const gap = 1.5
    const a1 = (slot / 12) * 360 + gap / 2
    const a2 = ((slot + 1) / 12) * 360 - gap / 2
    const p1 = polar(outerR, a1), p2 = polar(outerR, a2)
    const p3 = polar(innerR, a2), p4 = polar(innerR, a1)
    return `M ${p1.x} ${p1.y} A ${outerR} ${outerR} 0 0 1 ${p2.x} ${p2.y} L ${p3.x} ${p3.y} A ${innerR} ${innerR} 0 0 0 ${p4.x} ${p4.y} Z`
  }

  function onEnter(hour: number, pct: number, e: React.MouseEvent) {
    const rect = containerRef.current?.getBoundingClientRect()
    if (!rect) return
    setTooltip({ hour, pct, x: e.clientX - rect.left, y: e.clientY - rect.top })
  }

  function onMove(e: React.MouseEvent) {
    if (!tooltip) return
    const rect = containerRef.current?.getBoundingClientRect()
    if (!rect) return
    setTooltip(t => t ? { ...t, x: e.clientX - rect.left, y: e.clientY - rect.top } : null)
  }

  const cardinals = [
    { slot: 0, label: "12" },
    { slot: 3, label: "3" },
    { slot: 6, label: "6" },
    { slot: 9, label: "9" },
  ]

  return (
    <div ref={containerRef} className="relative flex flex-col items-center gap-2">
      <svg
        width={size}
        height={size}
        viewBox={`0 0 ${size} ${size}`}
        onMouseMove={onMove}
        onMouseLeave={() => setTooltip(null)}
      >
        {/* Ring backgrounds */}
        <circle cx={cx} cy={cy} r={amOuter + 1} fill="currentColor" className="text-slate-100 dark:text-slate-800" />
        <circle cx={cx} cy={cy} r={amInner - 3} fill="currentColor" className="text-white dark:text-slate-900" />
        <circle cx={cx} cy={cy} r={pmOuter} fill="currentColor" className="text-slate-100 dark:text-slate-800" />
        <circle cx={cx} cy={cy} r={pmInner - 2} fill="currentColor" className="text-white dark:text-slate-900" />

        {/* AM wedges — outer ring */}
        {hourCoverage.filter(e => e.hour < 12).map(({ hour, pct }) => (
          <path
            key={hour}
            d={wedge(hour, amInner, amOuter)}
            fill={clockFill(pct)}
            onMouseEnter={(e) => onEnter(hour, pct, e)}
          />
        ))}

        {/* PM wedges — inner ring */}
        {hourCoverage.filter(e => e.hour >= 12).map(({ hour, pct }) => (
          <path
            key={hour}
            d={wedge(hour - 12, pmInner, pmOuter)}
            fill={clockFill(pct)}
            onMouseEnter={(e) => onEnter(hour, pct, e)}
          />
        ))}

        {/* Cardinal tick marks + hour labels */}
        {cardinals.map(({ slot, label }) => {
          const angle = (slot / 12) * 360
          const t1 = polar(amOuter + 1, angle), t2 = polar(amOuter + 8, angle)
          const lp = polar(labelR, angle)
          return (
            <g key={slot}>
              <line x1={t1.x} y1={t1.y} x2={t2.x} y2={t2.y} stroke="currentColor" strokeWidth={1.5} className="text-slate-500 dark:text-slate-400" />
              <text x={lp.x} y={lp.y} textAnchor="middle" dominantBaseline="middle" fontSize={12} fontWeight="600" fill="currentColor" className="text-slate-600 dark:text-slate-400">{label}</text>
            </g>
          )
        })}
      </svg>

      {tooltip && (
        <div
          style={{
            position: "absolute",
            left: tooltip.x + 12,
            top: tooltip.y - 32,
            ...TOOLTIP_STYLE,
            padding: "4px 10px",
            pointerEvents: "none",
            zIndex: 10,
            whiteSpace: "nowrap",
          }}
        >
          {formatHour(tooltip.hour)}: {tooltip.pct}%
        </div>
      )}

      <p className="text-[10px] text-slate-500 dark:text-slate-400">outer ring = AM · inner ring = PM</p>
    </div>
  )
}

function ChartCard({
  title,
  subtitle,
  children,
}: {
  title: string
  subtitle?: string
  children: React.ReactNode
}) {
  return (
    <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-6">
      <h2 className="text-lg font-bold mb-0.5">{title}</h2>
      {subtitle && (
        <p className="text-xs text-slate-600 dark:text-slate-400 mb-4">{subtitle}</p>
      )}
      {children}
    </div>
  )
}

function PrickleTypeTooltip({ active, payload }: { active?: boolean; payload?: { payload: TypeEntry }[] }) {
  if (!active || !payload?.length) return null
  const d = payload[0].payload
  return (
    <div style={{ ...TOOLTIP_STYLE, padding: "6px 12px" }}>
      <div>Avg Attendance: {d.avgAttendance}</div>
      <div>Sessions: {d.sessions}</div>
    </div>
  )
}

function HorizontalBars({
  data,
  dataKey,
  color,
  nameKey = "name",
  labelWidth = 130,
  height = 280,
  tooltipLabel,
  customTooltip,
}: {
  data: object[]
  dataKey: string
  color: string
  nameKey?: string
  labelWidth?: number
  height?: number
  tooltipLabel: string
  customTooltip?: (props: any) => React.ReactNode
}) {
  return (
    <ResponsiveContainer width="100%" height={height}>
      <BarChart layout="vertical" data={data} margin={{ left: 10, right: 24, top: 4, bottom: 4 }}>
        <CartesianGrid
          strokeDasharray="3 3"
          horizontal={false}
          stroke="currentColor"
          className="text-slate-200 dark:text-slate-700"
        />
        <XAxis type="number" tick={{ fontSize: 11 }} />
        <YAxis
          type="category"
          dataKey={nameKey}
          width={labelWidth}
          tick={{ fontSize: 11 }}
          tickFormatter={(v: string) => (v.length > 18 ? v.slice(0, 17) + "…" : v)}
        />
        {customTooltip
          ? <Tooltip content={customTooltip} />
          : <Tooltip contentStyle={TOOLTIP_STYLE} />}
        <Bar dataKey={dataKey} fill={color} radius={[0, 4, 4, 0]} name={tooltipLabel} />
      </BarChart>
    </ResponsiveContainer>
  )
}

const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

function bucketLabel(granularity: ChartGranularity) {
  return (iso: unknown) => {
    if (typeof iso !== "string") return ""
    const [, m, d] = iso.split("-")
    return granularity === "month" ? (MONTH_NAMES[Number(m) - 1] ?? "") : `${Number(m)}/${Number(d)}`
  }
}

const SELECT_CLASS =
  "px-2 py-1 text-sm border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800"

/** Minutes members spent in prickles, as bars per day, week or month across the page's date range. */
export function TimeInPricklesCard({
  minutesByDay,
  from,
  to,
}: {
  minutesByDay: MinutesByDay[]
  from: string
  to: string
}) {
  const [granularity, setGranularity] = useState<ChartGranularity>("month")
  const [which, setWhich] = useState<"all" | "writing">("all")

  const data = bucketTotals(
    minutesByDay.map((d) => ({ entryDate: d.date, amount: d[which] })),
    granularity,
    from,
    to
  ).map((b) => ({ ...b, total: Math.round(b.total) }))
  const totalMinutes = data.reduce((sum, b) => sum + b.total, 0)

  return (
    <ChartCard
      title="⏳ Time in Prickles"
      subtitle={`${Math.round(totalMinutes / 60).toLocaleString()} hours in this date range, counted on the day each member joined`}
    >
      <div className="flex flex-wrap gap-2 mb-3">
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
      </div>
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
    </ChartCard>
  )
}

export default function CommunityStatsCharts({
  topHosts,
  topAttendees,
  prickleTypes,
  hourCoverage,
  dayOfWeek,
  minutesByDay,
  from,
  to,
  sinceLabel,
}: Props) {
  return (
    <div className="space-y-6">
      <TimeInPricklesCard minutesByDay={minutesByDay} from={from} to={to} />

      {/* Row 1: Top Hosts + Top Attendees */}
      <div className="@container">
        <div className="grid grid-cols-1 @cards:grid-cols-2 gap-6">
        <ChartCard title="🏆 Top Hosts" subtitle={`Prickles hosted since ${sinceLabel}`}>
          <HorizontalBars
            data={topHosts}
            dataKey="count"
            color="#b65a88"
            tooltipLabel="Hosted"
          />
        </ChartCard>

        <ChartCard title="🌟 Most Active Members" subtitle={`Unique prickles attended since ${sinceLabel}`}>
          <HorizontalBars
            data={topAttendees}
            dataKey="count"
            color="#8b5cf6"
            tooltipLabel="Prickles Attended"
          />
        </ChartCard>
      </div>
      </div>

      {/* Row 2: Prickle Types + Day of Week */}
      <div className="@container">
        <div className="grid grid-cols-1 @cards:grid-cols-2 gap-6">
        <ChartCard
          title="📚 Prickle Types by Avg Attendance"
          subtitle="Average members per session (min 3 sessions)"
        >
          <HorizontalBars
            data={prickleTypes}
            dataKey="avgAttendance"
            color="#10b981"
            labelWidth={155}
            height={320}
            tooltipLabel="Avg Attendance"
            customTooltip={PrickleTypeTooltip}
          />
        </ChartCard>

        <ChartCard title="📅 Writing by Day of Week" subtitle={`Attended prickles per day, since ${sinceLabel}`}>
          <ResponsiveContainer width="100%" height={320}>
            <BarChart data={dayOfWeek} margin={{ left: 0, right: 10, top: 4, bottom: 4 }}>
              <CartesianGrid
                strokeDasharray="3 3"
                stroke="currentColor"
                className="text-slate-200 dark:text-slate-700"
              />
              <XAxis dataKey="day" tick={{ fontSize: 12 }} />
              <YAxis tick={{ fontSize: 11 }} />
              <Tooltip contentStyle={TOOLTIP_STYLE} />
              <Bar dataKey="count" fill="#f59e0b" radius={[4, 4, 0, 0]} name="Prickles" />
            </BarChart>
          </ResponsiveContainer>
        </ChartCard>
      </div>
      </div>

      {/* Hour of Day clock heatmap */}
      <ChartCard
        title="🕐 Writing Throughout the Day (ET)"
        subtitle={`% of days since ${sinceLabel} with at least one attended prickle at each hour`}
      >
        <ClockHeatmap hourCoverage={hourCoverage} />
        <div className="flex items-center justify-center gap-2 mt-2 text-xs text-slate-500 dark:text-slate-400">
          <span>Less</span>
          {["#f0f4f8", "#f4e5ed", "#dca4c0", "#b65a88", "#8b3e64", "#613048"].map((c) => (
            <div key={c} className="w-4 h-4 rounded border border-slate-200 dark:border-slate-700" style={{ backgroundColor: c }} />
          ))}
          <span>More</span>
        </div>
      </ChartCard>
    </div>
  )
}
