import { ORG_TIMEZONE } from "@/lib/config";

const TZ = ORG_TIMEZONE;

// Built once: `toLocaleString(locale, options)` builds a new Intl.DateTimeFormat on every call, which
// made the Slack engagement page (a few calls for each of ~50k rows) run past its 60s limit.
const hourFormat = new Intl.DateTimeFormat("en-US", { hour: "numeric", hour12: false, timeZone: TZ })
const dateFormat = new Intl.DateTimeFormat("en-CA", { timeZone: TZ })
const longWeekdayFormat = new Intl.DateTimeFormat("en-US", { weekday: "long", timeZone: TZ })
const shortWeekdayFormat = new Intl.DateTimeFormat("en-US", { weekday: "short", timeZone: TZ })

export function etHour(iso: string): number {
  const h = parseInt(hourFormat.format(new Date(iso)))
  return h === 24 ? 0 : h
}

export function etDate(iso: string): string {
  return dateFormat.format(new Date(iso))
}

export function etDow(iso: string): string {
  return longWeekdayFormat.format(new Date(iso))
}

export function etIsWeekday(iso: string): boolean {
  const d = shortWeekdayFormat.format(new Date(iso))
  return d !== "Sat" && d !== "Sun"
}

export type PrickleRow = {
  id: string
  start_time: string
  members: { name: string } | null
  prickle_types: { name: string; normalized_name: string; /** What the type is for (`writing`, `work`, `social`, `mixed`). */ purpose?: string } | null
}

export type AttRow = {
  member_id: string
  prickle_id: string
  join_time: string
  leave_time: string
  members: { name: string } | null
}

export type TopEntry = { name: string; count: number }
export type TypeEntry = {
  name: string
  sessions: number
  totalAttendance: number
  avgAttendance: number
}
export type HourEntry = { hour: number; pct: number }
export type DowEntry = { day: string; count: number }

export function computeTopHosts(prickles: PrickleRow[], limit = 10): TopEntry[] {
  const counts = new Map<string, number>()
  for (const p of prickles) {
    const name = p.members?.name
    if (name) counts.set(name, (counts.get(name) ?? 0) + 1)
  }
  return Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([name, count]) => ({ name, count }))
}

export function computeTopAttendees(attendance: AttRow[], limit = 10): TopEntry[] {
  const pricklesByMember = new Map<string, Set<string>>()
  const nameByMember = new Map<string, string>()
  for (const a of attendance) {
    const name = a.members?.name
    if (!name) continue
    nameByMember.set(a.member_id, name)
    const s = pricklesByMember.get(a.member_id) ?? new Set<string>()
    s.add(a.prickle_id)
    pricklesByMember.set(a.member_id, s)
  }
  return Array.from(pricklesByMember.entries())
    .sort((a, b) => b[1].size - a[1].size)
    .slice(0, limit)
    .map(([id, s]) => ({ name: nameByMember.get(id)!, count: s.size }))
}

export function computePrickleTypes(
  prickles: PrickleRow[],
  attendanceByPrickle: Map<string, number>,
  minSessions = 3,
  limit = 12
): TypeEntry[] {
  const sessions = new Map<string, number>()
  const totalAtt = new Map<string, number>()
  for (const p of prickles) {
    const name = p.prickle_types?.name
    const normalized = p.prickle_types?.normalized_name
    if (!name || normalized === "progress") continue
    sessions.set(name, (sessions.get(name) ?? 0) + 1)
    totalAtt.set(name, (totalAtt.get(name) ?? 0) + (attendanceByPrickle.get(p.id) ?? 0))
  }
  return Array.from(sessions.entries())
    .filter(([, s]) => s >= minSessions)
    .map(([name, s]) => ({
      name,
      sessions: s,
      totalAttendance: totalAtt.get(name) ?? 0,
      avgAttendance: Math.round(((totalAtt.get(name) ?? 0) / s) * 10) / 10,
    }))
    .sort((a, b) => b.avgAttendance - a.avgAttendance)
    .slice(0, limit)
}

export function computeHourCoverage(attendedPrickles: PrickleRow[]): HourEntry[] {
  const hourDays = new Map<number, Set<string>>()
  const allDates = new Set<string>()
  for (const p of attendedPrickles) {
    const date = etDate(p.start_time)
    const hour = etHour(p.start_time)
    allDates.add(date)
    const s = hourDays.get(hour) ?? new Set<string>()
    s.add(date)
    hourDays.set(hour, s)
  }
  return Array.from({ length: 24 }, (_, h) => ({
    hour: h,
    pct:
      allDates.size > 0
        ? Math.round(((hourDays.get(h)?.size ?? 0) / allDates.size) * 100)
        : 0,
  }))
}

const DOW_ORDER = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]

export function computeDayOfWeek(attendedPrickles: PrickleRow[]): DowEntry[] {
  const counts = new Map<string, number>()
  for (const p of attendedPrickles) {
    const d = etDow(p.start_time)
    counts.set(d, (counts.get(d) ?? 0) + 1)
  }
  return DOW_ORDER.map((day) => ({
    day: day.slice(0, 3),
    count: counts.get(day) ?? 0,
  }))
}

export interface HeroStats {
  totalHours: number
  uniqueAttendees: number
  weekdayCoverage: number
}

export function computeHeroStats(
  attendedPrickles: PrickleRow[],
  attendance: AttRow[]
): HeroStats {
  let totalHoursRaw = 0
  for (const a of attendance) {
    totalHoursRaw +=
      (new Date(a.leave_time).getTime() - new Date(a.join_time).getTime()) / (1000 * 60 * 60)
  }

  const uniqueAttendees = new Set(attendance.map((a) => a.member_id)).size

  const weekdayDates = new Set<string>()
  const sevenAmDates = new Set<string>()
  for (const p of attendedPrickles) {
    if (!etIsWeekday(p.start_time)) continue
    const date = etDate(p.start_time)
    weekdayDates.add(date)
    if (etHour(p.start_time) === 7) sevenAmDates.add(date)
  }
  const weekdayCoverage =
    weekdayDates.size > 0
      ? Math.round((sevenAmDates.size / weekdayDates.size) * 100)
      : 0

  return { totalHours: Math.round(totalHoursRaw), uniqueAttendees, weekdayCoverage }
}


export type MinutesByDay = { date: string; writing: number; all: number }

/**
 * Minutes members spent in prickles, per Eastern day of when they joined: `all` counts every prickle,
 * `writing` only those whose type is for writing. Time with no valid duration (a missing or reversed
 * join/leave) counts as 0, and a prickle with no type counts toward `all` only.
 */
export function computeMinutesByDay(prickles: PrickleRow[], attendance: AttRow[]): MinutesByDay[] {
  const writingIds = new Set(prickles.filter((p) => p.prickle_types?.purpose === "writing").map((p) => p.id))
  const byDay = new Map<string, MinutesByDay>()
  for (const a of attendance) {
    const minutes = (new Date(a.leave_time).getTime() - new Date(a.join_time).getTime()) / 60000
    if (!Number.isFinite(minutes) || minutes <= 0) continue
    const date = etDate(a.join_time)
    const day = byDay.get(date) ?? { date, writing: 0, all: 0 }
    day.all += minutes
    if (writingIds.has(a.prickle_id)) day.writing += minutes
    byDay.set(date, day)
  }
  return [...byDay.values()].sort((x, y) => (x.date < y.date ? -1 : 1))
}
