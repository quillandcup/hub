/**
 * The showcase calendar: three months of prickles instead of four weeks, with the Progress Prickle run by
 * several hosts in several slots, so the prickle insights (by slot, by host) have something to compare. Pure and
 * deterministic. The events are Bronze calendar items like the rest of the demo's; the app's own calendar and
 * attendance processing turn them into prickles and who came.
 */
import { hash01, hostOf } from "./attendance";
import type { DemoEvent } from "./personas";

/** How far back the showcase calendar reaches (the base demo has 28 days). */
export const SHOWCASE_DAYS_BACK = 91;
/** The prickle type the insights compare. */
export const SHOWCASE_TYPE = "Progress Prickle";
/** Its address in the insights (the type's normalized name). */
export const SHOWCASE_KIND = "progress";

/** Progress Prickle slots the base pattern has no place for: a Tuesday evening and a Thursday lunch hour. */
const EXTRA_SLOTS = [
  { weekday: 2, startLocal: "19:00", minutes: 60, host: "Rosa Demo" },
  { weekday: 4, startLocal: "12:30", minutes: 45, host: "Sadie Sample" },
] as const;

/** Who runs a slot in a past week (weeks back from today, 0 = this week): the usual host, and now and then someone else. */
function pastHost(weekday: number, startLocal: string, weeksBack: number, usual: string | null): string | null {
  if (weekday === 1 && startLocal === "09:00") return weeksBack % 4 === 2 ? "Thea Mockup" : usual;
  if (weekday === 3 && startLocal === "09:00") return weeksBack % 3 === 1 ? "Aria Fictional" : usual;
  if (weekday === 5 && startLocal === "10:00") return weeksBack % 2 === 1 ? "Willa Placeholder" : usual;
  return usual;
}

const withHost = (summary: string, host: string | null) => (host ? `${summary.split(" w/")[0]} w/${host}` : summary);

/** Rotating hosts of the added Tuesday slot. */
const TUESDAY_HOSTS = ["Rosa Demo", "Willa Placeholder", "Aria Fictional"] as const;

/**
 * Prickles round the clock, the way the real community's calendar covers it (members write in every time zone): early
 * risers, mid-morning, lunch, the afternoon, a busy evening and a thin night, on several weekdays and the weekend.
 * `weekdays` are 0 (Sunday) to 6. Some hours are left empty on purpose (2, 3 and 4 in the morning), so the Community
 * Stats clock shows a true coverage story and not a solid block. The hour is the hour the prickle starts, which is what
 * that clock counts. A slot that would run into an event the day already has is skipped.
 */
export interface ClockSlot {
  hour: number;
  weekdays: number[];
  type: string;
  minutes: number;
  /** Minutes past the hour. */
  minute?: number;
}

/** Something else the calendar already holds on a day (an Events item, a retreat): a round-the-clock prickle is not put on top of it. */
export interface Busy {
  dayOffset: number;
  startLocal: string;
  minutes: number;
}

/** The days and hours an Events item takes: a multi-day item holds each of its days whole. */
export function busyFrom(items: { dayOffset: number; startLocal: string; minutes?: number; days?: number }[]): Busy[] {
  return items.flatMap((e) =>
    e.days ? Array.from({ length: e.days }, (_, i) => ({ dayOffset: e.dayOffset + i, startLocal: "00:00", minutes: 24 * 60 })) : [{ dayOffset: e.dayOffset, startLocal: e.startLocal, minutes: e.minutes ?? 60 }],
  );
}

export const CLOCK_SLOTS: ClockSlot[] = [
  { hour: 0, weekdays: [0, 2, 4], type: "Midnight Crew", minutes: 60 },
  { hour: 1, weekdays: [6], type: "Midnight Crew", minutes: 60 },
  { hour: 5, weekdays: [1, 2, 3, 4, 5], type: "Pomodoro", minutes: 45 },
  { hour: 6, weekdays: [1, 2, 3, 4, 5, 6], type: "Heads Down Prickle", minutes: 60 },
  { hour: 7, weekdays: [1, 2, 3, 4, 5], type: "Sprint Prickle", minutes: 45 },
  { hour: 7, weekdays: [0, 6], type: "Daydream Prickle", minutes: 60 },
  { hour: 8, weekdays: [0, 1, 3, 5, 6], type: "Open Table", minutes: 60 },
  { hour: 9, weekdays: [2, 4, 5], type: "Plot or Plan Prickle", minutes: 60 },
  { hour: 9, weekdays: [0, 6], type: "Daydream Prickle", minutes: 60 },
  { hour: 10, weekdays: [0, 2, 4], type: "Craft & Chat Prickle", minutes: 60 },
  { hour: 10, weekdays: [1, 3], type: "Open Table", minutes: 60 },
  { hour: 11, weekdays: [1, 3, 5], type: "Heads Down Prickle", minutes: 60 },
  { hour: 11, weekdays: [2, 4, 6], type: "Craft & Chat Prickle", minutes: 60 },
  { hour: 11, weekdays: [0], type: "Social Media Sunday Prickle", minutes: 60 },
  { hour: 12, weekdays: [1, 2, 3, 5, 6], type: "Pomodoro", minutes: 45 },
  { hour: 13, weekdays: [2, 4, 6], type: "Heads Down Prickle", minutes: 60 },
  { hour: 14, weekdays: [0, 1, 3, 5], type: "Sprint Prickle", minutes: 45 },
  { hour: 15, weekdays: [1, 3, 5], type: "Daydream Prickle", minutes: 60 },
  { hour: 16, weekdays: [0, 2, 4, 6], type: "Open Table", minutes: 60 },
  { hour: 17, weekdays: [1, 2, 3, 4], type: "Plot or Plan Prickle", minutes: 60 },
  { hour: 17, weekdays: [5], type: "Feel Good Friday Prickle", minutes: 60 },
  { hour: 18, weekdays: [0, 1, 3, 5], type: "Open Table", minutes: 60 },
  { hour: 19, weekdays: [1, 3, 5, 6], type: "Sprint Prickle", minutes: 45 },
  { hour: 20, weekdays: [0, 1, 2, 3, 4, 5], type: "Sprint Prickle", minutes: 45 },
  { hour: 21, weekdays: [0, 1, 2, 3, 4], type: "Plot or Plan Prickle", minutes: 60 },
  { hour: 22, weekdays: [0, 1, 3], type: "Heads Down Prickle", minutes: 60 },
  { hour: 23, weekdays: [2, 4, 5, 6], type: "Midnight Crew", minutes: 60 },
];

/** A calendar key for a round-the-clock prickle: `dc` (not `d`), then the day offset and start time. */
export const clockKey = (dayOffset: number, startLocal: string) => `dc${dayOffset}-${startLocal.replace(":", "")}`;
export const isClockKey = (key: string) => /^dc-?\d+-\d{4}$/.test(key);

const toMinutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
const mod = (n: number, m: number) => ((n % m) + m) % m;

/** Three hosts take turns at a slot, week by week (the slot's place in the table picks which three of the pool). */
export function clockHost(pool: readonly string[], slotIndex: number, weekIndex: number): string {
  return pool[(slotIndex * 3 + mod(weekIndex, 3)) % pool.length];
}

/**
 * The base demo's events, with the three older months added and the Progress Prickle's hosts and slots varied.
 * Upcoming events stay as the base has them, plus the two added slots, so the schedule members see keeps its
 * regular hosts.
 */
export function showcaseEvents(
  weekdayOfToday: number,
  base: DemoEvent[],
  pattern: { weekday: number; startLocal: string; minutes: number; summary: string }[],
  hostPool: readonly string[] = [],
  busy: Busy[] = [],
): DemoEvent[] {
  const events = new Map(base.map((e) => [e.key, e]));
  const weekdayAt = (offset: number) => (((weekdayOfToday + offset) % 7) + 7) % 7;

  for (let dayOffset = -SHOWCASE_DAYS_BACK; dayOffset <= 14; dayOffset++) {
    const weekday = weekdayAt(dayOffset);
    const weeksBack = Math.floor(-dayOffset / 7);
    // Older months: the same weekly pattern as the base.
    if (dayOffset < -28) {
      for (const slot of pattern.filter((w) => w.weekday === weekday)) {
        const key = `d${dayOffset}-${slot.startLocal.replace(":", "")}`;
        events.set(key, { key, summary: slot.summary, dayOffset, startLocal: slot.startLocal, minutes: slot.minutes });
      }
    }
    // Hosts vary in the past only.
    if (dayOffset < 0) {
      for (const [key, event] of events) {
        if (event.dayOffset !== dayOffset || !event.summary.startsWith(SHOWCASE_TYPE)) continue;
        const host = pastHost(weekday, event.startLocal, weeksBack, hostOf(event.summary));
        events.set(key, { ...event, summary: withHost(event.summary, host) });
      }
    }
    for (const slot of EXTRA_SLOTS.filter((s) => s.weekday === weekday)) {
      const key = `d${dayOffset}-${slot.startLocal.replace(":", "")}`;
      const host = slot.weekday === 2 ? (dayOffset < 0 ? TUESDAY_HOSTS[weeksBack % TUESDAY_HOSTS.length] : slot.host) : weeksBack % 2 === 1 && dayOffset < 0 ? "Juniper Test" : slot.host;
      events.set(key, { key, summary: `${SHOWCASE_TYPE} w/${host}`, dayOffset, startLocal: slot.startLocal, minutes: slot.minutes });
    }
  }

  // The round-the-clock prickles, each fitted around what its day already holds.
  if (hostPool.length > 0) {
    const byDay = new Map<number, DemoEvent[]>();
    for (const e of events.values()) byDay.set(e.dayOffset, [...(byDay.get(e.dayOffset) ?? []), e]);
    for (const b of busy) byDay.set(b.dayOffset, [...(byDay.get(b.dayOffset) ?? []), { key: "busy", summary: "", ...b }]);
    CLOCK_SLOTS.forEach((slot, slotIndex) => {
      const startLocal = `${String(slot.hour).padStart(2, "0")}:${String(slot.minute ?? 0).padStart(2, "0")}`;
      for (let dayOffset = -SHOWCASE_DAYS_BACK; dayOffset <= 14; dayOffset++) {
        if (!slot.weekdays.includes(weekdayAt(dayOffset))) continue;
        const day = byDay.get(dayOffset) ?? [];
        const start = toMinutes(startLocal);
        const end = start + slot.minutes;
        // Touching is fine; running into another prickle is not.
        if (day.some((e) => toMinutes(e.startLocal) < end && toMinutes(e.startLocal) + e.minutes > start)) continue;
        const host = clockHost(hostPool, slotIndex, Math.floor(-dayOffset / 7));
        const event: DemoEvent = { key: clockKey(dayOffset, startLocal), summary: `${slot.type} w/${host}`, dayOffset, startLocal, minutes: slot.minutes };
        events.set(event.key, event);
        day.push(event);
        byDay.set(dayOffset, day);
      }
    });
  }
  return [...events.values()].sort((a, b) => a.dayOffset - b.dayOffset || a.startLocal.localeCompare(b.startLocal));
}

/** Hosts people like to come to (a multiplier on how likely anyone is to turn up). */
const HOST_DRAW: Record<string, number> = {
  "Hazel Hosting": 1.25,
  "Julia Sample": 1.0,
  "Rosa Demo": 0.9,
  "Willa Placeholder": 1.15,
  "Aria Fictional": 0.7,
  "Sadie Sample": 0.85,
  "Thea Mockup": 1.05,
  "Juniper Test": 0.8,
};
/** Slots people like (by start time). */
const SLOT_DRAW: Record<string, number> = { "0900": 1.3, "1000": 0.85, "1900": 1.1, "1230": 0.55 };

/**
 * How much likelier than usual someone is to come to this prickle: the Progress Prickle's slot, its host and a
 * slow climb over the three months. Every other prickle is as it always was (1).
 */
export function turnoutFactor(key: string, summary: string): number {
  if (isClockKey(key)) return clockTurnout(key, summary);
  if (!summary.startsWith(SHOWCASE_TYPE)) return 1;
  const parsed = /^d(-?\d+)-(\d{4})$/.exec(key);
  if (!parsed) return 1;
  const dayOffset = Number(parsed[1]);
  const slot = SLOT_DRAW[parsed[2]] ?? 1;
  const host = HOST_DRAW[hostOf(summary) ?? ""] ?? 1;
  // 0.8 three months ago, 1.15 now, plus a little noise per prickle so no two weeks look the same.
  const climb = 0.8 + 0.35 * (1 - Math.min(Math.abs(dayOffset), SHOWCASE_DAYS_BACK) / SHOWCASE_DAYS_BACK);
  const noise = 0.8 + hash01(`${key}|noise`) * 0.4;
  return slot * host * climb * noise;
}

/** How busy each hour of the day is (a multiplier): quiet overnight, busy mid-morning and evening. */
export const HOUR_DRAW: readonly number[] = [0.35, 0.2, 0.1, 0.1, 0.1, 0.45, 0.8, 1.3, 1.7, 2.0, 2.0, 1.5, 1.2, 0.9, 0.9, 0.8, 0.8, 1.0, 1.3, 1.9, 2.0, 1.5, 0.9, 0.5];
/** The share of members' usual rate that applies to a round-the-clock prickle (there are many more of them than the base ones). */
export const CLOCK_RATE_SCALE = 0.25;
/** Nobody comes to more of the round-the-clock prickles than this chance each, however regular they are. */
export const CLOCK_RATE_CAP = 0.12;

function clockTurnout(key: string, summary: string): number {
  const parsed = /^dc(-?\d+)-(\d{2})\d{2}$/.exec(key);
  if (!parsed) return 1;
  const dayOffset = Number(parsed[1]);
  const hour = HOUR_DRAW[Number(parsed[2])] ?? 1;
  const host = HOST_DRAW[hostOf(summary) ?? ""] ?? 1;
  const climb = 0.85 + 0.25 * (1 - Math.min(Math.abs(dayOffset), SHOWCASE_DAYS_BACK) / SHOWCASE_DAYS_BACK);
  const noise = 0.7 + hash01(`${key}|noise`) * 0.6;
  return CLOCK_RATE_SCALE * hour * host * climb * noise;
}
