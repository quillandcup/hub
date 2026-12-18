import { createRepos } from "@/lib/data/repos";
import type { Db } from "@/lib/data/db";
import type { OrphanedCalendarPrickle } from "@/lib/data/prickles";
import { orgDate } from "@/lib/calendar-events";

// When Google's item is deleted and made again, the Bronze row goes (deleteStale) and the prickle's link to it is
// cleared (ON DELETE SET NULL), so the prickle, and the event standing on it with its image, registration and
// attendance, is left with no calendar event. The new item has a new Bronze row, and processing would make a
// second prickle (and a second event) for the same session. Here the orphan is recognised and linked to the new
// item instead; the normal rebuild that follows refreshes its calendar fields.

/** What it takes of a prickle the calendar process is about to make. */
export interface CalendarCandidate {
  calendar_event_id: string;
  title: string | null;
  start_time: string;
}

export interface OrphanMatches {
  /** Orphans to link to the calendar event that is the same session: same title, same start. */
  adopt: { prickleId: string; calendarEventId: string }[];
  /** Same title and start on both sides but not one-to-one: nothing is linked, someone should look. */
  ambiguous: { prickleIds: string[]; calendarEventIds: string[] }[];
  /** Same title on the same Eastern day but another start: probably moved, never linked on a guess. */
  moved: { prickleId: string; calendarEventIds: string[] }[];
}

const normalizeTitle = (title: string | null) => (title ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const sessionKey = (title: string | null, startIso: string) => `${normalizeTitle(title)}|${new Date(startIso).getTime()}`;
const dayKey = (title: string | null, startIso: string) => `${normalizeTitle(title)}|${orgDate(startIso)}`;

const group = <T>(items: T[], keyOf: (item: T) => string) => {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const key = keyOf(item);
    groups.set(key, [...(groups.get(key) ?? []), item]);
  }
  return groups;
};

/** Pairs orphaned prickles with the calendar events that would otherwise become new prickles. Pure. */
export function matchOrphans(candidates: CalendarCandidate[], orphans: OrphanedCalendarPrickle[]): OrphanMatches {
  const result: OrphanMatches = { adopt: [], ambiguous: [], moved: [] };
  const candidatesBySession = group(candidates, (c) => sessionKey(c.title, c.start_time));
  const orphansBySession = group(orphans, (o) => sessionKey(o.title, o.startTime));
  const candidatesByDay = group(candidates, (c) => dayKey(c.title, c.start_time));

  for (const [key, sameSession] of orphansBySession) {
    const matching = candidatesBySession.get(key);
    if (matching) {
      if (sameSession.length === 1 && matching.length === 1) {
        result.adopt.push({ prickleId: sameSession[0].id, calendarEventId: matching[0].calendar_event_id });
      } else {
        result.ambiguous.push({ prickleIds: sameSession.map((o) => o.id), calendarEventIds: matching.map((c) => c.calendar_event_id) });
      }
      continue;
    }
    for (const orphan of sameSession) {
      const sameDay = candidatesByDay.get(dayKey(orphan.title, orphan.startTime));
      if (sameDay) result.moved.push({ prickleId: orphan.id, calendarEventIds: sameDay.map((c) => c.calendar_event_id) });
    }
  }
  return result;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Links the orphaned calendar prickles that are the same session as a calendar event with no prickle yet, so the
 * rebuild updates them instead of adding a second one. `candidates` are the prickles the process is about to
 * write. Reads in batches (one orphan query for the whole span, one prickle lookup for the ids), writes only
 * the links, and is safe to run again: once linked, a prickle is no longer an orphan and its calendar event is no
 * longer a candidate. Returns what it linked and what it left for a person.
 */
export async function adoptOrphanedPrickles(db: Db, candidates: CalendarCandidate[]): Promise<OrphanMatches> {
  const empty: OrphanMatches = { adopt: [], ambiguous: [], moved: [] };
  if (candidates.length === 0) return empty;
  const repos = createRepos(db);

  const have = new Set<string>();
  for (const prickle of await repos.prickles.byCalendarEventIds(candidates.map((c) => c.calendar_event_id))) {
    if (prickle.calendarEventId) have.add(prickle.calendarEventId);
  }
  const fresh = candidates.filter((c) => !have.has(c.calendar_event_id));
  if (fresh.length === 0) return empty;

  const starts = fresh.map((c) => new Date(c.start_time).getTime());
  // A day of slack each side, because "the same Eastern day" can reach past the span of the starts.
  const orphans = await repos.prickles.orphanedCalendarStartingBetween({
    from: new Date(Math.min(...starts) - DAY_MS).toISOString(),
    to: new Date(Math.max(...starts) + DAY_MS).toISOString(),
  });
  if (orphans.length === 0) return empty;

  const matches = matchOrphans(fresh, orphans);
  await repos.prickles.relinkCalendarEvents(matches.adopt);
  return matches;
}
