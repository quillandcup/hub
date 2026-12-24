/**
 * Who joined, left, came back, went on hiatus and came back from it, per Eastern month, counted on people from the
 * Hub's membership timeline (`buildMembershipTimeline`): a member is active while she has a membership stint, a gift
 * or direct-Stripe override, or a cohort of a program that includes membership; on hiatus while a hiatus covers her;
 * otherwise gone. So moving from the membership to a program that includes it is not leaving, a retreat or course
 * payment plan ending is not leaving (it is not membership at all), and a hiatus is not leaving: a hiatus that ends
 * with nothing after it is, at the day it ends.
 *
 * Pure: the timelines are built and read in `src/lib/membership-timelines-batch.ts`. Architecture notes:
 * docs/architecture/REVENUE_INSIGHT.md.
 */
import { ORG_TIMEZONE } from "@/lib/config";
import type { TimelineSegment } from "@/lib/membership-timeline";
import { zonedTimeToUtc } from "@/lib/prickle-schedules";

/** A stretch of no membership this short (a cancellation, then a program or a new subscription days later) is not leaving. */
export const GAP_GRACE_DAYS = 14;
const GRACE_MS = GAP_GRACE_DAYS * 24 * 60 * 60 * 1000;

export type MemberState = "active" | "hiatus" | "gone";

/** One person's timeline. Staff are left out of every count (they are always active, by the Hub's rule). */
export interface PersonTimeline {
  memberId: string;
  staff: boolean;
  segments: readonly TimelineSegment[];
}

/** A stretch in one state, oldest first, with short gaps already bridged. */
export interface Stretch {
  state: "active" | "hiatus";
  start: number;
  end: number | null;
}

export interface Departure {
  memberId: string;
  /** When the membership (or the hiatus it ended in) ended (ISO). */
  at: string;
  /** Active or on hiatus just before. */
  from: "active" | "hiatus";
}

export interface Return {
  memberId: string;
  at: string;
  /** Whole days she was gone. */
  daysAway: number;
}

export interface MovementMonth {
  /** `YYYY-MM`, an Eastern calendar month. */
  month: string;
  /** The month is still running (counts to date). */
  partial: boolean;
  /** Active at Eastern midnight on the first. */
  activeAtStart: number;
  /** On hiatus at Eastern midnight on the first. */
  hiatusAtStart: number;
  /** First time a member. */
  joined: number;
  /** Left: went from active or hiatus to gone. */
  churned: number;
  /** Came back after leaving. */
  cameBack: number;
  wentOnHiatus: number;
  backFromHiatus: number;
  departures: Departure[];
  returns: Return[];
}

export interface TrailingChurn {
  /** The complete months it covers (`YYYY-MM`), oldest first. */
  from: string;
  to: string;
  churned: number;
  /** The average of the active members on the first of each month. */
  averageActive: number;
  /** churned / averageActive, or null with no active members. */
  rate: number | null;
}

export interface MembershipMovement {
  /** The current month first, then the complete months before it. */
  months: MovementMonth[];
  /** Over the 12 complete months before the current one. */
  trailing: TrailingChurn;
  /** How many people stand where now (staff left out). */
  now: { active: number; hiatus: number };
}

const monthFormat = new Intl.DateTimeFormat("en-CA", { timeZone: ORG_TIMEZONE, year: "numeric", month: "2-digit" });

/** The Eastern calendar month (`YYYY-MM`) of an instant. */
export function easternMonth(instant: number | string): string {
  const parts = monthFormat.formatToParts(new Date(instant));
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}`;
}

/** The month `count` months before `month` (`YYYY-MM`). */
export function shiftMonth(month: string, count: number): string {
  const [y, m] = month.split("-").map(Number);
  const index = y * 12 + (m - 1) - count;
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, "0")}`;
}

/** The instant an Eastern day (`YYYY-MM-DD`, or the date part of a timestamp) begins. */
export const easternDayStart = (date: string) => zonedTimeToUtc(date.slice(0, 10), "00:00", ORG_TIMEZONE);

/** The instant of Eastern midnight on the first of the month. */
export const monthStartMs = (month: string) => easternDayStart(`${month}-01`).getTime();

/**
 * A person's stretches of being active or on hiatus, oldest first. A stretch of being gone shorter than
 * `GAP_GRACE_DAYS` between two others is bridged: the earlier stretch runs until the later begins.
 */
export function stretchesOf(segments: readonly TimelineSegment[]): Stretch[] {
  const sorted = [...segments].filter((s) => s.state !== "gap").sort((a, b) => a.startDate.getTime() - b.startDate.getTime());
  const out: Stretch[] = [];
  for (const seg of sorted) {
    const stretch: Stretch = { state: seg.state as "active" | "hiatus", start: seg.startDate.getTime(), end: seg.endDate ? seg.endDate.getTime() : null };
    const prev = out[out.length - 1];
    if (prev && prev.end !== null && stretch.start - prev.end < GRACE_MS) {
      prev.end = stretch.start;
      if (prev.state === stretch.state) {
        prev.end = stretch.end;
        continue;
      }
    }
    out.push(stretch);
  }
  // A subscription cancelled a few days after the hiatus it was paused for ends leaves a short active stretch with
  // nothing after it: that is leaving at the end of the hiatus, not coming back from it.
  return out.filter((s, i) => {
    const prev = out[i - 1];
    const next = out[i + 1];
    const short = s.end !== null && s.end - s.start < GRACE_MS;
    return !(s.state === "active" && short && prev?.state === "hiatus" && prev.end === s.start && (!next || next.start > (s.end as number)));
  });
}

/** Where a person stands at an instant, from her stretches. */
export const stateAt = (stretches: readonly Stretch[], at: number): MemberState =>
  stretches.find((s) => s.start <= at && (s.end === null || s.end > at))?.state ?? "gone";

const DAY_MS = 24 * 60 * 60 * 1000;

/** Each month's movements, the current month first, and the trailing 12-month churn. */
export function computeMembershipMovement(input: { people: readonly PersonTimeline[]; nowMs: number; months?: number }): MembershipMovement {
  const { nowMs } = input;
  const monthCount = Math.max(input.months ?? 12, 12);
  const people = input.people.filter((p) => !p.staff).map((p) => ({ memberId: p.memberId, stretches: stretchesOf(p.segments) }));

  type Event = { kind: "joined" | "churned" | "cameBack" | "wentOnHiatus" | "backFromHiatus"; memberId: string; at: number; from?: "active" | "hiatus"; daysAway?: number };
  const events: Event[] = [];
  for (const { memberId, stretches } of people) {
    stretches.forEach((s, i) => {
      const prev = stretches[i - 1];
      if (!prev) events.push({ kind: "joined", memberId, at: s.start });
      else if (prev.end !== null && prev.end < s.start) events.push({ kind: "cameBack", memberId, at: s.start, daysAway: Math.round((s.start - prev.end) / DAY_MS) });
      else if (prev.state === "active" && s.state === "hiatus") events.push({ kind: "wentOnHiatus", memberId, at: s.start });
      else if (prev.state === "hiatus" && s.state === "active") events.push({ kind: "backFromHiatus", memberId, at: s.start });
      const next = stretches[i + 1];
      if (s.end !== null && (!next || next.start > s.end)) events.push({ kind: "churned", memberId, at: s.end, from: s.state });
    });
  }
  const happened = events.filter((e) => e.at <= nowMs);

  const current = easternMonth(nowMs);
  const months: MovementMonth[] = Array.from({ length: monthCount + 1 }, (_, i) => {
    const month = shiftMonth(current, i);
    const start = monthStartMs(month);
    const states = people.map((p) => stateAt(p.stretches, start));
    const inMonth = happened.filter((e) => easternMonth(e.at) === month).sort((a, b) => a.at - b.at);
    const count = (kind: Event["kind"]) => inMonth.filter((e) => e.kind === kind).length;
    return {
      month,
      partial: i === 0,
      activeAtStart: states.filter((s) => s === "active").length,
      hiatusAtStart: states.filter((s) => s === "hiatus").length,
      joined: count("joined"),
      churned: count("churned"),
      cameBack: count("cameBack"),
      wentOnHiatus: count("wentOnHiatus"),
      backFromHiatus: count("backFromHiatus"),
      departures: inMonth.filter((e) => e.kind === "churned").map((e) => ({ memberId: e.memberId, at: new Date(e.at).toISOString(), from: e.from as "active" | "hiatus" })),
      returns: inMonth.filter((e) => e.kind === "cameBack").map((e) => ({ memberId: e.memberId, at: new Date(e.at).toISOString(), daysAway: e.daysAway as number })),
    };
  });

  const complete = months.slice(1, 13);
  const churned = complete.reduce((n, m) => n + m.churned, 0);
  const averageActive = complete.length > 0 ? complete.reduce((n, m) => n + m.activeAtStart, 0) / complete.length : 0;
  const nowStates = people.map((p) => stateAt(p.stretches, nowMs));
  return {
    months,
    trailing: {
      from: complete[complete.length - 1].month,
      to: complete[0].month,
      churned,
      averageActive,
      rate: averageActive > 0 ? churned / averageActive : null,
    },
    now: { active: nowStates.filter((s) => s === "active").length, hiatus: nowStates.filter((s) => s === "hiatus").length },
  };
}
