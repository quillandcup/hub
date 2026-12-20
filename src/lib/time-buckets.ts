/**
 * Totals per day, week or month for a bar chart, with explicit zeros for quiet periods.
 * Shared by a member's project Stats and the admin Community Stats.
 */
export type ChartGranularity = "day" | "week" | "month";

export interface BucketedTotal {
  /** ISO date of the first day of the period (a Sunday for weeks, the 1st for months). */
  start: string;
  total: number;
}

function addDaysIso(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function periodStart(iso: string, granularity: ChartGranularity): string {
  if (granularity === "day") return iso;
  if (granularity === "month") return `${iso.slice(0, 7)}-01`;
  return addDaysIso(iso, -new Date(`${iso}T00:00:00Z`).getUTCDay());
}

function nextPeriodStart(start: string, granularity: ChartGranularity): string {
  if (granularity === "day") return addDaysIso(start, 1);
  if (granularity === "week") return addDaysIso(start, 7);
  const d = new Date(`${start}T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + 1);
  return d.toISOString().slice(0, 10);
}

/**
 * What was added in each day, week (Sunday start) or month between `from` and `to` (inclusive ISO dates),
 * with an explicit 0 for periods that had no entries, so a chart shows the quiet stretches too.
 * Callers pass deltas (see entriesAsDeltas), so a set total counts only what it added. Entries outside
 * the range are ignored.
 */
export function bucketTotals(
  deltas: { entryDate: string; amount: number }[],
  granularity: ChartGranularity,
  from: string,
  to: string
): BucketedTotal[] {
  const totals = new Map<string, number>();
  for (const e of deltas) {
    if (e.entryDate < from || e.entryDate > to) continue;
    const key = periodStart(e.entryDate, granularity);
    totals.set(key, (totals.get(key) ?? 0) + e.amount);
  }
  const out: BucketedTotal[] = [];
  for (let s = periodStart(from, granularity); s <= to; s = nextPeriodStart(s, granularity)) {
    out.push({ start: s, total: totals.get(s) ?? 0 });
  }
  return out;
}
