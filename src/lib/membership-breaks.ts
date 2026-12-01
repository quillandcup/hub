// Breaks in membership: the stretches a member stopped being an active member (a cancellation or a
// hiatus), and whether they came back. Read from the membership timeline
// (src/lib/membership-timeline.ts), the same reconciliation of Kajabi stints, hiatuses, programs and
// gift / direct Stripe overrides the member page shows, so a hiatus during which the Kajabi
// subscription was also cancelled is one break, not a hiatus plus a resubscription.
//
// The timeline is read through `stretchesOf` (src/lib/membership-movement.ts), as the Revenue & Churn
// page reads it, so the two pages agree: time away shorter than `GAP_GRACE_DAYS` is not a break (a
// card that lapsed and was renewed days later, a hiatus ending a few days before the new purchase),
// and a subscription cancelled a few days after a hiatus ends is leaving at the end of the hiatus.
//
// A break is everything from the end of an active stretch to the start of the next one. It is a
// hiatus break when any part of it was a recorded hiatus, otherwise a cancellation. It ends in one
// of three ways: the member came back (an active stretch follows), they are still on hiatus (it
// ends in a hiatus that hasn't ended), or they are gone (nothing active follows).

import { ORG_TIMEZONE } from "@/lib/config";
import type { TimelineSegment } from "@/lib/membership-timeline";
import { stretchesOf } from "@/lib/membership-movement";

export type BreakKind = "cancellation" | "hiatus";
export type BreakOutcome = "returned" | "on_hiatus" | "gone";
export type MemberState = "active" | "on_hiatus" | "gone";

export interface MembershipBreak {
  kind: BreakKind;
  /** Calendar day (YYYY-MM-DD) the break began. */
  startedOn: string;
  /** Calendar day the member was active again; null unless `outcome` is "returned". */
  returnedOn: string | null;
  outcome: BreakOutcome;
  /** Days from the start to the return, or to `asOf` when they haven't returned. */
  days: number;
}

export interface MemberBreaks {
  /** Whether the member has had at least one active stretch that began by `asOf`. */
  everMember: boolean;
  state: MemberState;
  breaks: MembershipBreak[];
}

const MS_PER_DAY = 24 * 60 * 60 * 1000;

const easternDay = new Intl.DateTimeFormat("en-CA", {
  timeZone: ORG_TIMEZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** The Eastern calendar day (YYYY-MM-DD) of an instant. */
export function calendarDay(d: Date | number): string {
  return easternDay.format(d);
}

function daysBetween(fromYmd: string, toYmd: string): number {
  return Math.round((Date.parse(`${toYmd}T00:00:00Z`) - Date.parse(`${fromYmd}T00:00:00Z`)) / MS_PER_DAY);
}

/** The breaks in one member's timeline (segments in any order), as of `asOf`. */
export function findBreaks(segments: readonly TimelineSegment[], asOf: Date): MemberBreaks {
  const now = asOf.getTime();
  const today = calendarDay(now);
  // Only what has begun by now: a planned hiatus or a future stint is not history yet.
  const stretches = stretchesOf(segments).filter((s) => s.start <= now);
  const firstActive = stretches.findIndex((s) => s.state === "active");
  if (firstActive === -1) return { everMember: false, state: "gone", breaks: [] };

  const breaks: MembershipBreak[] = [];
  const add = (startMs: number, kind: BreakKind, returnedAt: number | null, onHiatus: boolean) => {
    const startedOn = calendarDay(startMs);
    const returnedOn = returnedAt === null ? null : calendarDay(returnedAt);
    const outcome: BreakOutcome = returnedAt !== null ? "returned" : onHiatus ? "on_hiatus" : "gone";
    breaks.push({ kind, startedOn, returnedOn, outcome, days: Math.max(0, daysBetween(startedOn, returnedOn ?? today)) });
  };

  // An open break: when the last active stretch ended, and whether a hiatus was part of it since.
  let open: { start: number; hiatus: boolean } | null = null;
  for (const s of stretches.slice(firstActive)) {
    if (s.state === "active") {
      if (open) add(open.start, open.hiatus ? "hiatus" : "cancellation", s.start, false);
      open = s.end !== null && s.end <= now ? { start: s.end, hiatus: false } : null;
    } else {
      if (!open) open = { start: s.start, hiatus: true };
      open.hiatus = true;
      // A hiatus still running: the break is open and they are on hiatus.
      if (s.end === null || s.end > now) {
        add(open.start, "hiatus", null, true);
        open = null;
        break;
      }
    }
  }
  if (open) add(open.start, open.hiatus ? "hiatus" : "cancellation", null, false);

  const last = breaks[breaks.length - 1];
  const state: MemberState = !last || last.outcome === "returned" ? "active" : last.outcome === "on_hiatus" ? "on_hiatus" : "gone";
  return { everMember: true, state, breaks };
}

/** Time away as "12 days", "1 month", "5 months": whole months from 30 days on. */
export function formatAway(days: number): string {
  if (days < 30) return `${days} day${days === 1 ? "" : "s"}`;
  const months = Math.round(days / 30);
  return `${months} month${months === 1 ? "" : "s"}`;
}

export interface BreakStats {
  /** Everyone who has ever been a member. */
  everMembers: number;
  /** Members today (active or on hiatus). */
  currentMembers: number;
  /** Members who have ever had a break of this kind. */
  membersWithBreak: number;
  /** Current members who have ever had one. */
  currentMembersWithBreak: number;
  /** Members with at least one such break that is over (they came back or are gone; not still on hiatus). */
  membersWithSettledBreak: number;
  /** Of those, members who came back from one at least once. */
  membersWhoReturned: number;
  /** Members who came back from one and are gone today. */
  returnedThenGone: number;
  /** Members who have had more than one. */
  membersWithRepeatBreaks: number;
  /** Members on hiatus today (hiatus stats only; 0 for cancellations). */
  onHiatusNow: number;
  /** Median days away, over breaks that ended in a return. Null when none did. */
  medianDaysAway: number | null;
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

/** Counts over every member's breaks, for one kind of break or (no kind) both together. */
export function summarizeBreaks(members: MemberBreaks[], kind?: BreakKind): BreakStats {
  const stats: BreakStats = {
    everMembers: 0,
    currentMembers: 0,
    membersWithBreak: 0,
    currentMembersWithBreak: 0,
    membersWithSettledBreak: 0,
    membersWhoReturned: 0,
    returnedThenGone: 0,
    membersWithRepeatBreaks: 0,
    onHiatusNow: 0,
    medianDaysAway: null,
  };
  const daysAway: number[] = [];
  for (const m of members) {
    if (!m.everMember) continue;
    stats.everMembers++;
    const current = m.state !== "gone";
    if (current) stats.currentMembers++;
    const breaks = kind ? m.breaks.filter((b) => b.kind === kind) : m.breaks;
    if (breaks.length === 0) continue;
    stats.membersWithBreak++;
    if (current) stats.currentMembersWithBreak++;
    if (breaks.length > 1) stats.membersWithRepeatBreaks++;
    if (breaks.some((b) => b.outcome !== "on_hiatus")) stats.membersWithSettledBreak++;
    const returned = breaks.some((b) => b.outcome === "returned");
    if (returned) stats.membersWhoReturned++;
    if (returned && m.state === "gone") stats.returnedThenGone++;
    if (breaks.some((b) => b.outcome === "on_hiatus")) stats.onHiatusNow++;
    for (const b of breaks) if (b.outcome === "returned") daysAway.push(b.days);
  }
  stats.medianDaysAway = median(daysAway);
  return stats;
}

export interface BreakMonth {
  /** YYYY-MM */
  month: string;
  /** "Mar 2026" */
  label: string;
  started: number;
  returned: number;
}

const monthLabel = new Intl.DateTimeFormat("en-US", { month: "short", year: "numeric", timeZone: "UTC" });

/**
 * Breaks of one kind that began, and returns from them, per month (Eastern calendar months),
 * from the first month with either through the month of `asOf`. Empty when there are none.
 */
export function breaksByMonth(members: MemberBreaks[], kind: BreakKind, asOf: Date): BreakMonth[] {
  const started = new Map<string, number>();
  const returned = new Map<string, number>();
  for (const m of members) {
    for (const b of m.breaks) {
      if (b.kind !== kind) continue;
      const s = b.startedOn.slice(0, 7);
      started.set(s, (started.get(s) ?? 0) + 1);
      if (b.returnedOn) {
        const r = b.returnedOn.slice(0, 7);
        returned.set(r, (returned.get(r) ?? 0) + 1);
      }
    }
  }
  const months = [...started.keys(), ...returned.keys()].sort();
  if (months.length === 0) return [];

  const out: BreakMonth[] = [];
  const last = calendarDay(asOf).slice(0, 7);
  let [y, mo] = months[0].split("-").map(Number);
  for (;;) {
    const month = `${y}-${String(mo).padStart(2, "0")}`;
    if (month > last && month > months[months.length - 1]) break;
    out.push({
      month,
      label: monthLabel.format(new Date(Date.UTC(y, mo - 1, 1))),
      started: started.get(month) ?? 0,
      returned: returned.get(month) ?? 0,
    });
    mo++;
    if (mo > 12) {
      mo = 1;
      y++;
    }
  }
  return out;
}
