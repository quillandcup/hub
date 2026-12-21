import type { AttendedPrickle } from "@/lib/data/attendance";

export type MinutesByDay = { date: string; writing: number; all: number };

/** One stay in a prickle: when someone joined and left, and whether the prickle's type is for writing. */
export type StayInput = { joinTime: string; leaveTime: string; writing: boolean };

/**
 * Minutes spent in prickles per calendar day in `timeZone`, counted on the day the stay began:
 * `all` counts every stay, `writing` only those in a writing prickle. A stay with no valid
 * duration (missing, unreadable or reversed join/leave) counts as 0. Oldest day first.
 */
export function minutesByDay(stays: StayInput[], timeZone: string): MinutesByDay[] {
  const dayFormat = new Intl.DateTimeFormat("en-CA", { timeZone });
  const byDay = new Map<string, MinutesByDay>();
  for (const s of stays) {
    const minutes = (new Date(s.leaveTime).getTime() - new Date(s.joinTime).getTime()) / 60000;
    if (!Number.isFinite(minutes) || minutes <= 0) continue;
    const date = dayFormat.format(new Date(s.joinTime));
    const day = byDay.get(date) ?? { date, writing: 0, all: 0 };
    day.all += minutes;
    if (s.writing) day.writing += minutes;
    byDay.set(date, day);
  }
  return [...byDay.values()].sort((a, b) => (a.date < b.date ? -1 : 1));
}

/** A member's own attendance, as stays: a prickle counts as writing when its type's purpose is `writing`. */
export function staysFromAttended(attended: AttendedPrickle[]): StayInput[] {
  return attended.map((a) => ({
    joinTime: a.joinTime,
    leaveTime: a.leaveTime,
    writing: a.prickle?.type?.purpose === "writing",
  }));
}
