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
 * The base demo's events, with the three older months added and the Progress Prickle's hosts and slots varied.
 * Upcoming events stay as the base has them, plus the two added slots, so the schedule members see keeps its
 * regular hosts.
 */
export function showcaseEvents(weekdayOfToday: number, base: DemoEvent[], pattern: { weekday: number; startLocal: string; minutes: number; summary: string }[]): DemoEvent[] {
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
