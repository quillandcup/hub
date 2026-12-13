import { joinAt, joinDescription, loadPrickleJoinSettings, type PrickleJoinSetting } from "@/lib/prickle-join";
import { eventDisplayName } from "@/lib/event-name";
import { cleanEventTitle } from "@/lib/events-agenda";
import {
  commitmentsFetchWindow,
  computeCommitmentProgress,
  formatCommitmentTitle,
  isWeeklySeries,
  prickleMatchesSlot,
  slotKey,
  type Commitment,
  type CommitmentSlot,
  type SlotPrickle,
} from "@/lib/commitments";
import { hostShortName } from "@/lib/formatters";
import { formatUtc, type ICalEvent } from "@/lib/ical";
import type { Repos } from "@/lib/data/repos";
import { toPlainCommitment } from "@/lib/data/prickle-activity";
import type { PrickleDetail } from "@/lib/data/prickles";
import { APP_URL } from "@/lib/config";
import { getMemberDisplayName } from "@/lib/member-display-name";

type FeedRepos = Pick<Repos, "zoom" | "calendarEvents" | "calendarFeed" | "events" | "prickleActivity" | "prickles">;

/**
 * A member's personal calendar feed (/api/calendar/feed/<token>.ics). It includes the prickles
 * they host and the ones they've committed to automatically, plus prickles and events they added
 * by hand (calendar_feed_items). See supabase/migrations/20260928000000_create_calendar_feed_tokens.sql
 * and 20260928000100_create_calendar_feed_items.sql.
 */

export const CALENDAR_FEED_NAME = "My Prickles · Hedgie Hub";
/** How far back the feed reaches, so recent prickles don't vanish from the calendar the moment they end. */
export const FEED_LOOKBACK_DAYS = 30;
export const FEED_REMINDER_MINUTES = 15;
/** Suggested refresh interval. Apple and Outlook honor it; Google refreshes on its own (12-24 h). */
export const FEED_REFRESH_MINUTES = 60;
/** How far back to look to tell whether a committed slot is a weekly series (see isWeeklySeries). */
const SERIES_LOOKBACK_DAYS = 90;
/** Length of a committed occurrence that isn't on the prickle calendar yet. */
const UNSCHEDULED_DURATION_MINUTES = 60;
// Event UIDs must stay stable or subscribed calendars duplicate every event, so this follows
// the canonical app URL (production: hub.quillandcup.com), not whichever host served the request.
const UID_DOMAIN = new URL(APP_URL).host;

export interface CalendarFeedUrls {
  /** The feed itself -- what "Copy link" copies and what Outlook fetches. */
  https: string;
  /** Same feed with the webcal: scheme, which opens the subscribe prompt in Apple Calendar. */
  webcal: string;
  google: string;
  outlook: string;
}

export function calendarFeedUrls(origin: string, token: string): CalendarFeedUrls {
  const https = `${origin}/api/calendar/feed/${token}.ics`;
  const webcal = https.replace(/^https?:/, "webcal:");
  return {
    https,
    webcal,
    google: `https://calendar.google.com/calendar/r?cid=${encodeURIComponent(webcal)}`,
    outlook: `https://outlook.live.com/calendar/0/addfromweb?url=${encodeURIComponent(https)}&name=${encodeURIComponent(CALENDAR_FEED_NAME)}`,
  };
}

/** Re-exported for the feed's callers; see src/lib/commitments.ts. */
export { SCHEDULE_TIMEZONE } from "@/lib/commitments";

/** An item the member added to their feed by hand (calendar_feed_items), as listed in the UI. */
export type MyCalendarItem =
  | { id: string; kind: "prickle"; label: string; prickleId: string }
  | { id: string; kind: "slot"; label: string; slotKey: string }
  | { id: string; kind: "event"; label: string; eventId: string };

/** Which of the member's added items cover one prickle: just that occurrence, and/or its weekly slot. */
export interface PrickleCalendarState {
  onceItemId: string | null;
  weeklyItemId: string | null;
}

export function prickleCalendarState(
  items: readonly MyCalendarItem[],
  prickleId: string,
  weeklySlotKey: string | null
): PrickleCalendarState {
  let onceItemId: string | null = null;
  let weeklyItemId: string | null = null;
  for (const item of items) {
    if (item.kind === "prickle" && item.prickleId === prickleId) {
      onceItemId = item.id;
    } else if (item.kind === "slot" && weeklySlotKey && item.slotKey === weeklySlotKey) {
      weeklyItemId = item.id;
    }
  }
  return { onceItemId, weeklyItemId };
}

/** The token from a feed path segment: "<32 hex>.ics" (or bare), else null. */
export function parseFeedToken(segment: string): string | null {
  const match = /^([0-9a-f]{32})(\.ics)?$/.exec(segment);
  return match ? match[1] : null;
}

export interface FeedPrickle {
  id: string;
  typeId: string | null;
  typeName: string;
  hostName: string | null;
  startTime: string;
  endTime: string;
  /** The imported Google Calendar event this prickle came from (bronze.calendar_events.id), if any. */
  calendarEventId?: string | null;
}

export interface CommittedOccurrence {
  /** The scheduled prickle this occurrence matched, or null if none is on the calendar yet. */
  prickle: FeedPrickle | null;
  typeId: string;
  typeName: string;
  /** The committed wall-clock start (UTC ISO), used when there's no prickle. */
  expectedStart: string;
  commitmentTitle: string;
}

/** An event (retreat etc.) the member added. `startsAt`/`endsAt` are inclusive Eastern calendar dates; `startTime`/`endTime` the instants. */
export interface FeedEventRow {
  id: string;
  slug: string;
  title: string;
  location: string | null;
  startsAt: string;
  endsAt: string;
  startTime?: string | null;
  endTime?: string | null;
}

/** Scheduled prickles are keyed (and UID'd) by id: prickle ids are stable across reprocessing
 * (calendar prickles upsert on calendar_event_id, PUPs on zoom_meeting_uuid), so a rescheduled
 * prickle moves in the member's calendar instead of being dropped and re-added. */
function prickleKey(prickleId: string): string {
  return `prickle-${prickleId}`;
}

/** A committed occurrence with no prickle on the schedule yet: keyed by slot type + expected time. */
function unscheduledKey(typeId: string, start: Date): string {
  return `unscheduled-${typeId}-${formatUtc(start)}`;
}

/**
 * Hosted prickles, committed occurrences, and added prickles and events as calendar events, one
 * per prickle: a prickle that qualifies more than once shows once, as hosting, else as committed,
 * else as added.
 */
export function buildCalendarFeedEvents({
  memberId,
  origin,
  hosted,
  committed,
  added = [],
  events: addedEvents = [],
  joinSettings = [],
  notes = new Map(),
}: {
  memberId: string;
  origin: string;
  hosted: FeedPrickle[];
  committed: CommittedOccurrence[];
  /** Prickles added by hand, one occurrence or every week of a slot, already resolved to prickles. */
  added?: FeedPrickle[];
  events?: FeedEventRow[];
  /** Zoom room link history (src/lib/prickle-join.ts): each prickle gets the one in effect at its start. */
  joinSettings?: PrickleJoinSetting[];
  /** Cleaned Google Calendar descriptions by calendar event id (loadEventNotes), shown under the Zoom details. */
  notes?: Map<string, string>;
}): ICalEvent[] {
  const events = new Map<string, ICalEvent>();
  const uid = (key: string) => `${key}.${memberId}@${UID_DOMAIN}`;
  const prickleUrl = (id: string) => `${origin}/prickles/${id}`;
  // Zoom details for a prickle starting at `start`, as the event's description lines and location.
  const notesOf = (p: FeedPrickle) => {
    const text = p.calendarEventId ? notes.get(p.calendarEventId) : undefined;
    return text ? `\n\n${text}` : "";
  };
  const zoom = (start: Date) => {
    const join = joinAt(joinSettings, start);
    return { text: join ? `\n\n${joinDescription(join)}` : "", location: join?.url };
  };

  for (const p of hosted) {
    const start = new Date(p.startTime);
    const key = prickleKey(p.id);
    events.set(key, {
      uid: uid(key),
      start,
      end: new Date(p.endTime),
      summary: `Hosting: ${p.typeName}`,
      description: `You're hosting this ${p.typeName}.${zoom(start).text}${notesOf(p)}\n\n${prickleUrl(p.id)}`,
      location: zoom(start).location,
      url: prickleUrl(p.id),
      reminderMinutes: FEED_REMINDER_MINUTES,
    });
  }

  for (const o of committed) {
    if (o.prickle) {
      const p = o.prickle;
      const start = new Date(p.startTime);
      const key = prickleKey(p.id);
      if (events.has(key)) continue; // hosting it too
      events.set(key, {
        uid: uid(key),
        start,
        end: new Date(p.endTime),
        summary: p.hostName ? `${p.typeName} with ${hostShortName(p.hostName)}` : p.typeName,
        description: `Part of your commitment: ${o.commitmentTitle}${zoom(start).text}${notesOf(p)}\n\n${prickleUrl(p.id)}`,
        location: zoom(start).location,
        url: prickleUrl(p.id),
        reminderMinutes: FEED_REMINDER_MINUTES,
      });
    } else {
      const start = new Date(o.expectedStart);
      const key = unscheduledKey(o.typeId, start);
      if (events.has(key)) continue;
      events.set(key, {
        uid: uid(key),
        start,
        end: new Date(start.getTime() + UNSCHEDULED_DURATION_MINUTES * 60 * 1000),
        summary: o.typeName,
        description:
          `Part of your commitment: ${o.commitmentTitle}${zoom(start).text}\n\n` +
          `This prickle isn't on the schedule yet, so the time may change.\n\n${origin}/my-prickles/commitments`,
        location: zoom(start).location,
        status: "TENTATIVE",
        reminderMinutes: FEED_REMINDER_MINUTES,
      });
    }
  }

  for (const p of added) {
    const start = new Date(p.startTime);
    const key = prickleKey(p.id);
    if (events.has(key)) continue; // hosting or committed
    events.set(key, {
      uid: uid(key),
      start,
      end: new Date(p.endTime),
      summary: p.hostName ? `${p.typeName} with ${hostShortName(p.hostName)}` : p.typeName,
      description: `Added from Hedgie Hub.${zoom(start).text}${notesOf(p)}\n\n${prickleUrl(p.id)}`,
      location: zoom(start).location,
      url: prickleUrl(p.id),
      reminderMinutes: FEED_REMINDER_MINUTES,
    });
  }

  for (const e of addedEvents) {
    const key = `event-${e.id}`;
    const url = `${origin}/events/${e.slug}`;
    // A one-day event has a time of day, so it goes in at that time; a multi-day one (a retreat) is all-day.
    const timed = e.startsAt === e.endsAt && e.startTime && e.endTime;
    events.set(key, {
      uid: uid(key),
      ...(timed
        ? { start: new Date(e.startTime!), end: new Date(e.endTime!) }
        : {
            start: new Date(`${e.startsAt}T00:00:00Z`),
            end: new Date(new Date(`${e.endsAt}T00:00:00Z`).getTime() + 24 * 60 * 60 * 1000),
            allDay: true,
          }),
      summary: cleanEventTitle(e.title),
      description: `Added from Hedgie Hub.\n\n${url}`,
      location: e.location ?? undefined,
      url,
    });
  }

  return [...events.values()].sort((a, b) => a.start.getTime() - b.start.getTime());
}

export function toFeedPrickle(p: PrickleDetail): FeedPrickle {
  return {
    id: p.id,
    typeId: p.typeId,
    typeName: p.type?.name ?? "Prickle",
    hostName: p.host ? getMemberDisplayName({ name: p.host.name, display_name: p.host.displayName }) : null,
    startTime: p.startTime,
    endTime: p.endTime,
    calendarEventId: p.calendarEventId,
  };
}

/**
 * Load one member's feed events. `repos` run over the service-role client (the feed has no session),
 * so every query here is scoped to `memberId`. Paginated per .claude/rules/api-routes-and-queries.md.
 */
export async function loadCalendarFeedEvents(
  repos: FeedRepos,
  memberId: string,
  origin: string,
  now: Date = new Date()
): Promise<ICalEvent[]> {
  const since = new Date(now.getTime() - FEED_LOOKBACK_DAYS * 24 * 60 * 60 * 1000);
  const [sources, joinSettings] = await Promise.all([
    loadCalendarFeedSources(repos, memberId, since, now),
    loadPrickleJoinSettings(repos),
  ]);
  const prickles = [
    ...sources.hosted,
    ...sources.added,
    ...sources.committed.flatMap((o) => (o.prickle ? [o.prickle] : [])),
  ];
  const notes = await loadEventNotes(repos, prickles);
  return buildCalendarFeedEvents({ memberId, origin, ...sources, joinSettings, notes });
}

/** Lines of an imported description that carry a (possibly stale) Zoom link or credentials. */
const ZOOM_LINE = /zoom\.us|zoomgov\.com|^\s*(meeting id|passcode|password)\b/i;

/**
 * An imported Google Calendar description as plain text for the feed: HTML turned into lines, and
 * lines with Zoom links or credentials dropped, since the current ones come from the Hub's join
 * settings and an old one in the text would contradict them. Empty when nothing is left.
 */
export function cleanEventDescription(raw: string | null | undefined): string {
  if (!raw) return "";
  let text = raw.replace(/<\s*br\s*\/?>|<\/?(p|div|li)>/gi, "\n");
  // Strip tags until none is left, so nested fragments like "<scr<b>ipt>" can't reassemble into one.
  for (let previous = ""; previous !== text; ) {
    previous = text;
    text = text.replace(/<[^>]*>/g, "");
  }
  text = text
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&");
  return text
    .split(/\r?\n/)
    .filter((line) => !ZOOM_LINE.test(line))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Cleaned Google Calendar descriptions, by calendar event id, for these prickles' source events. */
export async function loadEventNotes(repos: FeedRepos, prickles: FeedPrickle[]): Promise<Map<string, string>> {
  const ids = [...new Set(prickles.flatMap((p) => (p.calendarEventId ? [p.calendarEventId] : [])))];
  const notes = new Map<string, string>();
  for (const row of await repos.calendarEvents.byIds(ids)) {
    const text = cleanEventDescription(row.description);
    if (text) notes.set(row.id, text);
  }
  return notes;
}

/**
 * Ids of the scheduled prickles on one member's calendar feed starting at or after `since`:
 * hosting, committed occurrences and prickles added by hand -- exactly what the feed shows,
 * because it's the same loader. Used by the prickle check-in DM ("if it's on their calendar,
 * check in with them").
 */
export async function loadCalendarFeedPrickleIds(
  repos: FeedRepos,
  memberId: string,
  since: Date,
  now: Date = new Date(),
  prickles: PrickleReader = repos.prickles
): Promise<Set<string>> {
  const { hosted, committed, added } = await loadCalendarFeedSources(repos, memberId, since, now, prickles);
  const ids = new Set<string>();
  for (const p of hosted) ids.add(p.id);
  for (const o of committed) if (o.prickle) ids.add(o.prickle.id);
  for (const p of added) ids.add(p.id);
  return ids;
}

/** The prickle reads the feed makes. A batch caller passes `preloadPrickleReader` so N members cost one read, not N. */
export type PrickleReader = Pick<FeedRepos["prickles"], "startingBetween" | "byIds">;

/**
 * Every prickle from `since` on, read once, answering the feed's prickle reads from memory with the
 * repository's own filters (window, types, host). A read the cache cannot answer (it begins before
 * `since`, or asks for the Event type) goes to the repository. `byIds` returns the cached ones only:
 * the feed drops prickles that started before `since` anyway, and those are the ones not cached.
 */
export async function preloadPrickleReader(repos: FeedRepos, since: Date): Promise<PrickleReader> {
  const sinceMs = since.getTime();
  const all = await repos.prickles.startingBetween({ from: since.toISOString() });
  const byId = new Map(all.map((p) => [p.id, p]));
  return {
    byIds: async (ids) => ids.flatMap((id) => byId.get(id) ?? []),
    startingBetween: async (window) => {
      if (window.includeEventType || new Date(window.from).getTime() < sinceMs) return repos.prickles.startingBetween(window);
      const fromMs = new Date(window.from).getTime();
      const toMs = window.to === undefined ? null : new Date(window.to).getTime();
      const types = window.typeIds ? new Set(window.typeIds) : null;
      return all.filter((p) => {
        const start = new Date(p.startTime).getTime();
        if (start < fromMs) return false;
        if (toMs !== null && (window.inclusiveEnd ? start > toMs : start >= toMs)) return false;
        if (types && !(p.typeId && types.has(p.typeId))) return false;
        return !window.hostId || p.hostId === window.hostId;
      });
    },
  };
}

/** Everything a member's feed is built from, from `since` on (see buildCalendarFeedEvents). */
async function loadCalendarFeedSources(
  repos: FeedRepos,
  memberId: string,
  since: Date,
  now: Date,
  prickleReader: PrickleReader = repos.prickles
): Promise<{ hosted: FeedPrickle[]; committed: CommittedOccurrence[]; added: FeedPrickle[]; events: FeedEventRow[] }> {
  // Added items don't depend on hosting or commitments: start them now, collect them at the end.
  const addedPromise = loadAddedItems(repos, memberId, since, prickleReader);
  // Keep a rejection from going unhandled while the steps below run; it's rethrown at the await.
  addedPromise.catch(() => {});

  const [hostedRows, storedCommitments] = await Promise.all([
    prickleReader.startingBetween({ from: since.toISOString(), hostId: memberId }),
    repos.prickleActivity.commitmentsOf(memberId, { endsOnOrAfter: since.toISOString().slice(0, 10) }),
  ]);

  const commitmentRows = storedCommitments.filter((r) => r.slots.length > 0);
  const commitments: Commitment[] = commitmentRows.map(toPlainCommitment);

  const committed: CommittedOccurrence[] = [];
  // Unscheduled occurrences, with the slot they came from: kept only if that slot is a weekly series.
  const unscheduled: { occurrence: CommittedOccurrence; slot: CommitmentSlot }[] = [];
  const window = commitmentsFetchWindow(commitments);
  if (window) {
    const typeIds = [...new Set(commitments.flatMap((c) => c.slots.map((s) => s.typeId)))];
    const prickles = (
      await prickleReader.startingBetween({ from: window.from, to: window.to, inclusiveEnd: true, typeIds })
    ).map(toFeedPrickle);
    const byId = new Map(prickles.map((p) => [p.id, p]));
    const slotPrickles: SlotPrickle[] = prickles.map((p) => ({
      id: p.id,
      typeId: p.typeId,
      startTime: p.startTime,
      endTime: p.endTime,
    }));

    commitments.forEach((c, i) => {
      const slotNames = commitmentRows[i].slots.map((s) => s.typeName ?? "Prickle");
      const title = formatCommitmentTitle(c.slots.map((s, j) => ({ ...s, typeName: slotNames[j] })));
      // Attendance doesn't matter here (only which prickle each occurrence is), so no attended set.
      const { occurrences } = computeCommitmentProgress(c, slotPrickles, new Set(), now);
      for (const o of occurrences) {
        const prickle = o.prickleId ? byId.get(o.prickleId) ?? null : null;
        const start = new Date(prickle?.startTime ?? o.expectedStart);
        // Keep matched prickles back to the lookback; unscheduled ones only while still ahead.
        if (prickle ? start < since : start <= now) continue;
        const occurrence: CommittedOccurrence = {
          prickle,
          typeId: c.slots[o.slotIndex].typeId,
          typeName: slotNames[o.slotIndex],
          expectedStart: o.expectedStart,
          commitmentTitle: title,
        };
        if (prickle) committed.push(occurrence);
        else unscheduled.push({ occurrence, slot: c.slots[o.slotIndex] });
      }
    });
  }

  // A commitment expects a session every week, so a monthly or biweekly series (committed to before
  // the picker stopped offering them) would put a placeholder in every empty week. Keep a placeholder
  // only when its slot has actually run weekly. The history is read only when there is one to check.
  if (unscheduled.length > 0) {
    const typeIds = [...new Set(unscheduled.map((u) => u.slot.typeId))];
    const historyFrom = new Date(now.getTime() - SERIES_LOOKBACK_DAYS * 24 * 60 * 60 * 1000);
    const history = (await prickleReader.startingBetween({ from: historyFrom.toISOString(), typeIds })).map(toFeedPrickle);
    const weeklyCache = new Map<string, boolean>();
    for (const { occurrence, slot } of unscheduled) {
      const key = slotKey(slot);
      let weekly = weeklyCache.get(key);
      if (weekly === undefined) {
        weekly = isWeeklySeries(history.filter((p) => prickleMatchesSlot(p, slot)).map((p) => p.startTime));
        weeklyCache.set(key, weekly);
      }
      if (weekly) committed.push(occurrence);
    }
  }

  const { added, events } = await addedPromise;

  return { hosted: hostedRows.map(toFeedPrickle), committed, added, events };
}

/**
 * calendar_feed_items resolved to prickles and events. A 'prickle' item is that prickle (its row
 * cascades away if the prickle is deleted); a 'slot' item is every prickle on that slot from
 * `since` on.
 */
async function loadAddedItems(
  repos: FeedRepos,
  memberId: string,
  since: Date,
  prickleReader: PrickleReader
): Promise<{ added: FeedPrickle[]; events: FeedEventRow[] }> {
  const items = await repos.calendarFeed.itemsOf(memberId);

  const prickleIds = items.filter((i) => i.kind === "prickle").map((i) => i.prickle_id!);
  const slots: CommitmentSlot[] = items
    .filter((i) => i.kind === "slot")
    .map((i) => ({ typeId: i.type_id!, dayOfWeek: i.day_of_week!, startTimeLocal: i.start_time_local!, timezone: i.timezone! }));
  const eventIds = items.filter((i) => i.kind === "event").map((i) => i.event_id!);

  // The three lookups are independent, so they run in parallel (one round trip, not three).
  const loadOnce = async (): Promise<FeedPrickle[]> => {
    if (prickleIds.length === 0) return [];
    const found = await prickleReader.byIds(prickleIds);
    return found.filter((p) => new Date(p.startTime) >= since).map(toFeedPrickle);
  };

  const loadWeekly = async (): Promise<FeedPrickle[]> => {
    if (slots.length === 0) return [];
    const typeIds = [...new Set(slots.map((s) => s.typeId))];
    const candidates = (await prickleReader.startingBetween({ from: since.toISOString(), typeIds })).map(toFeedPrickle);
    return candidates.filter((p) => slots.some((slot) => prickleMatchesSlot(p, slot)));
  };

  const loadEvents = async (): Promise<FeedEventRow[]> => {
    if (eventIds.length === 0) return [];
    const eventRows = await repos.events.visibleEndingFrom(eventIds, since.toISOString().slice(0, 10));
    return eventRows.map((e) => ({
      id: e.id,
      slug: e.slug,
      title: eventDisplayName(e.title, e.speakers, e.host_name),
      location: e.location,
      startsAt: e.starts_at,
      endsAt: e.ends_at,
      startTime: e.start_time,
      endTime: e.end_time,
    }));
  };

  const [once, weekly, events] = await Promise.all([loadOnce(), loadWeekly(), loadEvents()]);
  return { added: [...once, ...weekly], events };
}
