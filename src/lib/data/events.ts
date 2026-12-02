import { ORG_TIMEZONE } from "@/lib/config";
import type { MarkNotAttendingResult, NotAttendingMark, NotAttendingReason } from "@/lib/event-not-attending";
import { originRefusal, recordedTicketSource, type SetTicketResult, type TicketInput, type TicketSource } from "@/lib/event-tickets";
import { windowsOverlap, type EventOfferLink, type OfferWindow } from "@/lib/event-offer-window";
import { chunk, fetchAllRows } from "@/lib/supabase/paginate";
import { inChunks } from "./query";
import type { Db, Insert, Row, Update } from "./db";
import type { InMemoryDataset } from "./in-memory";
import type { Prickle } from "./prickles";

/**
 * An event as the in-memory dataset keeps it: only what the `events` table holds. Its schedule (title,
 * host, times...) is the prickle `prickle_id` points at, joined in by `eventDetail`. The rest of the
 * columns are optional so a test or seed names just the ones it cares about.
 */
export type EventRow = Pick<Row<"community_events">, "id" | "slug" | "prickle_id"> & Partial<Omit<Row<"community_events">, "id" | "slug" | "prickle_id">>;

/**
 * An event with the schedule of the prickle it stands on (the `community_event_details` view): the title is the
 * prickle's own, else its type's name; `starts_at`/`ends_at` are Eastern days (YYYY-MM-DD), an event
 * ending exactly at midnight ending the day before. Nothing here is stored on the event itself.
 */
export type EventDetail = Row<"community_events"> & {
  title: string;
  description: string | null;
  location: string | null;
  /** The guest speaker of the prickle. */
  speakers: string | null;
  /** Member id of the prickle's host, if it has one. */
  host_id: string | null;
  /** The host's display name (else name), else a Hub session's free-text host. */
  host_name: string | null;
  start_time: string;
  end_time: string;
  starts_at: string;
  ends_at: string;
};

/** YYYY-MM-DD of an instant in the organization's timezone. */
const orgDay = (instant: string | number | Date) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: ORG_TIMEZONE, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(instant));

/** The Eastern days a prickle's window covers: it starts on `starts_at` and, ending exactly at midnight, ends the day before. */
export function eventDays(startTime: string, endTime: string): { starts_at: string; ends_at: string } {
  const start = new Date(startTime).getTime();
  const lastMinute = Math.max(start, new Date(endTime).getTime() - 60_000);
  return { starts_at: orgDay(start), ends_at: orgDay(lastMinute) };
}

/**
 * An in-memory event joined with its prickle (type name for the title, member names for the host, hub
 * session for a free-text host), the way the `community_event_details` view does it. Null when the prickle is missing.
 */
export function eventDetail(data: InMemoryDataset, event: EventRow): EventDetail | null {
  const prickle = data.prickles.find((p) => p.id === event.prickle_id);
  if (!prickle) return null;
  const type = data.prickleTypes.find((t) => t.id === prickle.typeId);
  const host = prickle.hostId ? data.members.find((m) => m.id === prickle.hostId) : undefined;
  const session = prickle.hubSessionId ? data.hubSessions.find((s) => s.id === prickle.hubSessionId) : undefined;
  return {
    agenda: null,
    announced_publicly: false,
    automatic: false,
    capacity: null,
    created_at: prickle.startTime,
    created_by: null,
    deleted_at: null,
    event_type: "other",
    focus: null,
    google_photos_album_url: null,
    guests_allowed: false,
    image_id: null,
    registration: "none",
    results: null,
    selection: "first_come",
    updated_at: prickle.startTime,
    ...event,
    title: prickle.title?.trim() || type?.name || "Untitled event",
    description: prickle.description ?? null,
    location: prickle.location ?? null,
    speakers: prickle.guestSpeaker ?? null,
    host_id: prickle.hostId,
    host_name: host?.displayName?.trim() || host?.name || session?.hostName || null,
    start_time: prickle.startTime,
    end_time: prickle.endTime,
    ...eventDays(prickle.startTime, prickle.endTime),
  };
}

/** The in-memory event details, every event that has a prickle. */
export const eventDetails = (data: InMemoryDataset): EventDetail[] => data.events.flatMap((e) => eventDetail(data, e) ?? []);

/** The calendar item a prickle comes from, for the calendar-sync reads. */
const calendarOf = (data: InMemoryDataset, prickleId: string): Prickle | undefined => data.prickles.find((p) => p.id === prickleId);


/** A Kajabi offer linked to an event, as the in-memory dataset keeps it. */
export type EventOfferRow = Pick<Row<"community_event_offers">, "event_id" | "kajabi_offer_id"> & Partial<Omit<Row<"community_event_offers">, "event_id" | "kajabi_offer_id">>;

/** A Stripe-only product linked to an event, as the in-memory dataset keeps it. */
export type EventStripeProductRow = Pick<Row<"community_event_stripe_products">, "event_id" | "stripe_product_id"> & Partial<Omit<Row<"community_event_stripe_products">, "event_id" | "stripe_product_id">>;

/** A Stripe product link and the event it sells. */
export type EventStripeProductLink = { event_id: string; stripe_product_id: string };

/**
 * The result of linking an offer: done, or refused because the offer is linked to another event for
 * overlapping purchase days. `eventId` is that other event.
 */
export type LinkOfferResult = { linked: true } | { linked: false; eventId: string; reason: "overlap" };

/** The result of changing a linked offer's window. */
export type SetOfferWindowResult = { updated: true } | { updated: false; reason: "not_linked" } | { updated: false; reason: "overlap"; eventId: string };

/** An attendee row as the in-memory dataset keeps it (only the event matters to the calendar sync). */
export type EventAttendeeRow = Pick<Row<"event_attendees">, "event_id"> & Partial<Omit<Row<"event_attendees">, "event_id">>;

export type EventPhotoRow = Row<"event_photos">;

/** An event as a picker lists it (badge forms link a retreat badge to one). */
export interface EventChoice {
  id: string;
  title: string;
  starts_at: string;
}

/**
 * Community events (retreats, workshops, speaker sessions): the `events` table and, as the methods
 * land, its attendees and photos. Every method throws on a database error.
 */
export interface EventRepository {
  /** Every event that has a start time, newest first, for a picker. Paginated. */
  choices(): Promise<EventChoice[]>;

  // --- photos ---

  /** Google media item ids already imported for an event (hidden ones included: they still count for dedup). Paginated. */
  importedPhotoIds(eventId: string): Promise<Set<string>>;
  /** Adds an imported photo row and returns it. Throws if the database refuses it (e.g. the same media item twice). */
  addPhoto(photo: NewEventPhoto): Promise<EventPhotoRow>;
  /** Hides (stamps `hidden_at`) or unhides a photo of this event; null when the event has no such photo. */
  setPhotoHidden(eventId: string, photoId: string, hidden: boolean): Promise<EventPhotoRow | null>;
  /** What the image proxy needs to serve a photo of this event; null when there is none. */
  photoFile(eventId: string, photoId: string): Promise<EventPhotoFile | null>;

  // --- calendar sync ---

  /** The event standing on the prickle made from this calendar event (a hidden one included), or null. */
  byCalendarEventId(calendarEventId: string): Promise<CalendarLinkedEvent | null>;
  /** The event standing on this prickle (a hidden one included), with its schedule, or null. */
  byPrickleId(prickleId: string): Promise<EventDetail | null>;
  /** Which of these calendar events already have an event through their prickle (hidden ones count). Chunked. */
  calendarEventIdsWithEvent(calendarEventIds: string[]): Promise<Set<string>>;
  /** The events standing on the prickles of these calendar events. Chunked. */
  linkedToCalendarEvents(calendarEventIds: string[]): Promise<CalendarFollower[]>;
  /** Creates an event on a prickle; a unique violation (the prickle already has one, or the slug is taken) comes back as a conflict instead of throwing, so the caller can retry. */
  createForPrickle(row: Insert<"community_events">): Promise<CreateEventResult>;
  /** Writes these columns to one event. */
  update(id: string, fields: Update<"community_events">): Promise<void>;
  /** The automatic events standing on a prickle of one of these calendar events. Chunked. */
  automaticFollowing(calendarEventIds: string[]): Promise<{ id: string; calendarEventId: string }[]>;
  /** Ids of the automatic events whose prickle no longer has a calendar event (the item is gone). Paginated. */
  automaticWithoutCalendarEvent(): Promise<string[]>;
  /** Which of these events have a photo or an attendee. Chunked. */
  idsWithPhotosOrAttendees(eventIds: string[]): Promise<Set<string>>;
  /** Deletes these events. Chunked. */
  deleteByIds(ids: string[]): Promise<void>;

  // --- member-facing reads ---

  /** Every event (hidden ones too, flagged by `deleted_at`), newest first, each with the id of its first visible photo. Paginated. */
  listWithCover(): Promise<EventListItem[]>;
  /** The visible (not hidden by an admin) event with this slug, with its schedule, or null. */
  visibleBySlug(slug: string): Promise<EventDetail | null>;
  /** The event's photos an admin has not hidden, in the order they were taken. */
  visiblePhotos(eventId: string): Promise<EventPhotoSummary[]>;
  /** Whether a visible event has this id. */
  isVisible(eventId: string): Promise<boolean>;
  /** The visible events among these ids that have not ended before `endsOnOrAfter` (a YYYY-MM-DD date). Order unspecified. */
  visibleEndingFrom(eventIds: string[], endsOnOrAfter: string): Promise<FeedEvent[]>;
  /** Events matching every word, newest first, one page. */
  search(query: EventSearchQuery): Promise<EventSearchHit[]>;

  // --- admin events ---

  /** Every event, newest first, each with how many of its photos are not hidden. Paginated. */
  listWithPhotoCounts(): Promise<EventWithPhotoCount[]>;
  /** One event by id with its schedule, or null. */
  byId(id: string): Promise<EventDetail | null>;
  /** Several events by id in one go (ids that match nothing are left out); for showing names where only ids are stored. */
  byIds(ids: string[]): Promise<EventDetail[]>;
  /** One event by slug with its schedule (a hidden one included), or null: the admin page's address. */
  bySlug(slug: string): Promise<EventDetail | null>;
  /** Creates an event (it needs `prickle_id`) and returns it with its schedule. */
  create(fields: Insert<"community_events">): Promise<EventDetail>;
  /** Updates an event and returns it; throws when there is no such event. (`update` writes without reading back.) */
  edit(id: string, fields: Update<"community_events">): Promise<EventDetail>;
  /** Hides an event (`deletedAt` set) or shows it again (null); the event, or null when there is none. */
  setDeletedAt(id: string, deletedAt: string | null): Promise<EventDetail | null>;
  /** Deletes an event; its photo and attendee rows go with it. */
  remove(id: string): Promise<void>;
  /** An event's photos, oldest first (undated last). */
  allPhotosOf(eventId: string): Promise<Row<"event_photos">[]>;
  /** The storage paths of an event's photos. Paginated. */
  photoPaths(eventId: string): Promise<string[]>;
  /** An event's attendees with the member's names, in the order they were added. */
  attendeesOf(eventId: string): Promise<EventAttendeeEntry[]>;
  /** Moves every event attendance of one member to another (a member merge). Events the target already attends are left alone: the source's row for them is dropped with the source. Returns how many moved. */
  moveAttendances(fromMemberId: string, toMemberId: string): Promise<number>;
  /**
   * Records how an attendee got in; only the fields given change, null clears one. A giver is kept only
   * while the source is gifted: setting the source to anything else (or clearing it) clears the giver.
   * Refuses, changing nothing, when the member isn't an attendee, a member would be their own giver, a
   * giver is given without a gifted source, or the giver is not a member. A transferred ticket needs its
   * origin event (not this event, and one that exists); the origin is kept only while the source is
   * transferred, so changing the source away from it clears the origin.
   */
  setAttendeeTicket(eventId: string, memberId: string, ticket: TicketInput): Promise<SetTicketResult>;
  /**
   * Clears a comped or gifted source (and its giver) kept on the attendee row from before those tickets moved to
   * `sponsored_access`; a transferred or empty source is left alone. Returns whether a row changed. Until the contract
   * step drops the columns, the reads fall back to them, so a sponsored row that is deleted must not leave one behind.
   */
  clearLegacySponsoredTicket(eventId: string, memberId: string): Promise<boolean>;
  /** Moves the "gifted by" link of every attendee from one member to another (a member merge); returns how many moved. Without it deleting the duplicate would clear them. */
  moveTicketGiver(fromMemberId: string, toMemberId: string): Promise<number>;
  /**
   * The tickets of this event's buyers that were moved to another event: the attendees elsewhere whose
   * transferred source names this event as the origin, with the destination's title, oldest first. Derived
   * from the destination's row, nothing is stored on this event.
   */
  ticketsMovedAwayFrom(eventId: string): Promise<MovedTicket[]>;
  /** The buyers staff marked as not attending the event, oldest first. A mark for a member who is an attendee is still returned: the reader ignores it. */
  notAttendingOf(eventId: string): Promise<NotAttendingMark[]>;
  /** How members got into events, for every event or only these members (chunked, paged). For the billing reconciliation. */
  ticketRecords(filter?: { memberIds?: string[] }): Promise<TicketRecord[]>;
  /** The not-attending marks of every event, or only of these members. */
  notAttendingMarks(filter?: { memberIds?: string[] }): Promise<(NotAttendingMark & { event_id: string })[]>;
  /**
   * Marks a member who bought a ticket as not attending (marking again replaces the reason and note).
   * Refused, changing nothing, for an attendee of the event and for "other" without a note.
   */
  markNotAttending(eventId: string, memberId: string, reason: NotAttendingReason, note: string | null, createdBy: string | null): Promise<MarkNotAttendingResult>;
  /** Removes a mark; false when there was none. */
  unmarkNotAttending(eventId: string, memberId: string): Promise<boolean>;
  /**
   * Moves one member's marks to another (a member merge). An event where the target already has a mark,
   * or is an attendee, keeps the target's side and the source's mark is dropped. Returns how many moved.
   */
  moveNotAttending(fromMemberId: string, toMemberId: string): Promise<number>;
  /** The Kajabi offer ids that sell this event, oldest link first. */
  offerIdsOf(eventId: string): Promise<string[]>;
  /** The offers that sell this event with their purchase windows, oldest link first. */
  offersOf(eventId: string): Promise<EventOfferLink[]>;
  /** Every linked offer with its window and the event it sells. */
  linkedOffers(): Promise<(EventOfferLink & { event_id: string })[]>;
  /**
   * Links an offer to the event, optionally for purchases inside a window. Linking it again is a no-op
   * (use `setOfferWindow` to change the window). The same offer on another event is allowed only when
   * the windows don't overlap (a null end is open, so two open-ended links overlap).
   */
  linkOffer(eventId: string, kajabiOfferId: string, createdBy: string | null, window?: Partial<OfferWindow>): Promise<LinkOfferResult>;
  /** Sets (or clears, with nulls) the purchase window of a linked offer; refused when it would overlap the same offer on another event. */
  setOfferWindow(eventId: string, kajabiOfferId: string, window: OfferWindow): Promise<SetOfferWindowResult>;
  /** Unlinks an offer; false when it was not linked to this event. */
  unlinkOffer(eventId: string, kajabiOfferId: string): Promise<boolean>;
  /** The Stripe-only products that sell this event (a balance or payment plan made in Stripe), oldest link first. */
  stripeProductIdsOf(eventId: string): Promise<string[]>;
  /** Every linked Stripe product and the event it sells. */
  linkedStripeProducts(): Promise<EventStripeProductLink[]>;
  /** Links a Stripe product to the event; linking it again is a no-op. Whether it may be linked (not Kajabi's) is the caller's check. */
  linkStripeProduct(eventId: string, stripeProductId: string, createdBy: string | null): Promise<void>;
  /** Unlinks a Stripe product; false when it was not linked to this event. */
  unlinkStripeProduct(eventId: string, stripeProductId: string): Promise<boolean>;
  /**
   * The next events that may be announced to the public (shown, not hidden, `announced_publicly`) starting after `from`, soonest first,
   * at most `limit`; `kinds` narrows to those event types (empty or absent: every kind). The public landing page's "Coming up" reads it.
   */
  upcomingAnnounced(query: { from: string; limit: number; kinds?: string[] }): Promise<UpcomingAnnouncedEvent[]>;
  /** For each given calendar event that has an event, whether it is shown to members or hidden. Chunked. */
  visibilityByCalendarEvent(calendarEventIds: string[]): Promise<Map<string, "shown" | "hidden">>;
}

/** What the public "Coming up" list needs of an event: its name, kind, days, times, capacity and cover (the media asset id, which the loader passes on only when the asset is public). No host or speaker columns: nothing about a person but what the title says. */
export type UpcomingAnnouncedEvent = Pick<EventDetail, "id" | "title" | "event_type" | "capacity" | "registration" | "start_time" | "end_time" | "starts_at" | "ends_at" | "image_id">;
const UPCOMING_COLUMNS = "id, title, event_type, capacity, registration, start_time, end_time, starts_at, ends_at, image_id";

/** An event that follows a calendar event. */
export interface CalendarLinkedEvent {
  id: string;
  slug: string;
  /** Removed from Events (soft deleted). */
  hidden: boolean;
  /** Made by the calendar sync rather than by an admin. */
  automatic: boolean;
}

export interface CalendarFollower {
  id: string;
  calendarEventId: string | null;
  prickleId: string;
}

export type CreateEventResult =
  | { status: "created"; event: { id: string; slug: string } }
  | { status: "conflict"; on: "prickle" | "slug" };

const CHUNK = 100;
const chunks = <T>(items: T[], size = CHUNK): T[][] => {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
};

// --- photos ---
export type NewEventPhoto = Pick<Row<"event_photos">, "event_id" | "storage_path" | "google_media_item_id"> &
  Partial<Pick<Row<"event_photos">, "width" | "height" | "mime_type" | "taken_at">>;
export type EventPhotoFile = Pick<Row<"event_photos">, "storage_path" | "mime_type" | "hidden_at">;

// --- member-facing reads ---

export interface EventListItem {
  id: string;
  slug: string;
  title: string;
  event_type: string;
  location: string | null;
  starts_at: string;
  ends_at: string;
  start_time: string;
  end_time: string;
  focus: string | null;
  registration: string;
  speakers: string | null;
  host_name: string | null;
  /** The prickle the event stands on. */
  prickle_id: string;
  deleted_at: string | null;
  /** The cover picked from the media library, if any. */
  imageId: string | null;
  coverPhotoId: string | null;
}

export interface EventPhotoSummary {
  id: string;
  width: number | null;
  height: number | null;
}

export interface FeedEvent {
  id: string;
  slug: string;
  title: string;
  speakers: string | null;
  host_name: string | null;
  location: string | null;
  starts_at: string;
  ends_at: string;
  start_time: string;
  end_time: string;
}

export interface EventSearchQuery {
  /** Each word must appear in the title, speakers, host, location, focus or description (case-insensitive). */
  words: string[];
  /** Only events one of these members attended; an empty list matches nothing. */
  attendedBy?: string[] | null;
  /** Include events an admin hid. */
  includeHidden?: boolean;
  /** Dates (YYYY-MM-DD): starts at or after / before. */
  after?: string;
  before?: string;
  limit: number;
  offset: number;
}

export interface EventSearchHit {
  id: string;
  slug: string;
  title: string;
  speakers: string | null;
  host_name: string | null;
  event_type: string;
  location: string | null;
  starts_at: string;
  focus: string | null;
}

const SEARCH_FIELDS = ["title", "speakers", "host_name", "location", "focus", "description"] as const;
const ID_CHUNK_SIZE = 200;
/** A search word with the characters that mean something to LIKE or to a PostgREST filter neutralized. */
const searchWord = (word: string) => word.replace(/[\\%_,()"]/g, " ").trim();
const byStartsAtDesc = (a: { starts_at: string; id: string }, b: { starts_at: string; id: string }) =>
  a.starts_at !== b.starts_at ? (a.starts_at < b.starts_at ? 1 : -1) : a.id < b.id ? -1 : 1;
const photoOrder = (a: EventPhotoRow, b: EventPhotoRow) => {
  const ta = a.taken_at ?? null;
  const tb = b.taken_at ?? null;
  if (ta !== tb) return ta === null ? 1 : tb === null ? -1 : ta < tb ? -1 : 1;
  return a.created_at !== b.created_at ? (a.created_at < b.created_at ? -1 : 1) : a.id < b.id ? -1 : 1;
};

/** A buyer's ticket that was moved from an event to another: who holds it now, and where. */
/** One attendee's ticket: how they got in, who gave it, which event it was bought for. */
export interface TicketRecord {
  event_id: string;
  member_id: string;
  ticket_source: TicketSource | null;
  ticket_giver_id: string | null;
  ticket_from_event_id: string | null;
}

export interface MovedTicket {
  member_id: string;
  /** The event the ticket was moved to. */
  event_id: string;
  event_title: string;
}

/** An event with its count of photos that are not hidden. */
export type EventWithPhotoCount = EventDetail & { photo_count: number };

/** An event attendee with the member's names (null when the member row is gone). */
export interface EventAttendeeEntry {
  id: string;
  member_id: string;
  /** How they got in; null when not recorded. */
  ticket_source: TicketSource | null;
  ticket_note: string | null;
  /** Who gave the ticket (only with a gifted source); null when not recorded or the giver is gone. */
  ticket_giver: { id: string; name: string; display_name: string | null } | null;
  /** The event the ticket was bought for (only with a transferred source); null when not recorded or that event is gone. */
  ticket_from_event: { id: string; title: string } | null;
  member: { name: string; display_name: string | null; email: string } | null;
}

const byStartsDesc = (a: { starts_at?: string; id: string }, b: { starts_at?: string; id: string }) =>
  (a.starts_at ?? "") < (b.starts_at ?? "") ? 1 : (a.starts_at ?? "") > (b.starts_at ?? "") ? -1 : a.id < b.id ? -1 : 1;

export class SupabaseEventRepository implements EventRepository {
  constructor(private readonly db: Db) {}

  async choices(): Promise<EventChoice[]> {
    return fetchAllRows<EventChoice>(
      (from, to) => this.db.from("community_event_details").select("id, title, starts_at").order("starts_at", { ascending: false }).order("id").range(from, to).overrideTypes<EventChoice[], { merge: false }>() // view columns are all nullable in the generated types
    );
  }

  // --- photos ---

  async importedPhotoIds(eventId: string) {
    const rows = await fetchAllRows<{ id: string; google_media_item_id: string }>(
      (from, to) => this.db.from("event_photos").select("id, google_media_item_id").eq("event_id", eventId).order("id").range(from, to)
    );
    return new Set(rows.map((r) => r.google_media_item_id));
  }

  async addPhoto(photo: NewEventPhoto) {
    const { data, error } = await this.db.from("event_photos").insert(photo).select("*").single();
    if (error) throw new Error(error.message);
    return data;
  }

  async setPhotoHidden(eventId: string, photoId: string, hidden: boolean) {
    const { data, error } = await this.db
      .from("event_photos")
      .update({ hidden_at: hidden ? new Date().toISOString() : null })
      .eq("id", photoId)
      .eq("event_id", eventId)
      .select("*")
      .maybeSingle();
    if (error) throw new Error(error.message);
    return data;
  }

  async photoFile(eventId: string, photoId: string) {
    const { data, error } = await this.db
      .from("event_photos")
      .select("storage_path, mime_type, hidden_at")
      .eq("id", photoId)
      .eq("event_id", eventId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    return data;
  }

  // --- calendar sync ---

  async byCalendarEventId(calendarEventId: string) {
    const { data, error } = await this.db
      .from("community_events")
      .select("id, slug, deleted_at, automatic, prickles!inner(calendar_event_id)")
      .eq("prickles.calendar_event_id", calendarEventId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    return data ? { id: data.id, slug: data.slug, hidden: !!data.deleted_at, automatic: !!data.automatic } : null;
  }

  async byPrickleId(prickleId: string) {
    const { data, error } = await this.db.from("community_event_details").select("*").eq("prickle_id", prickleId).maybeSingle().overrideTypes<EventDetail, { merge: false }>(); // view columns are all nullable in the generated types
    if (error) throw new Error(error.message);
    return data;
  }

  /** Events with the calendar event of their prickle, for these calendar events. */
  private async onCalendarEvents(calendarEventIds: string[], automaticOnly = false) {
    const out: { id: string; prickleId: string; calendarEventId: string; deletedAt: string | null }[] = [];
    for (const ids of chunks(calendarEventIds)) {
      let query = this.db.from("community_events").select("id, prickle_id, deleted_at, prickles!inner(calendar_event_id)").in("prickles.calendar_event_id", ids);
      if (automaticOnly) query = query.eq("automatic", true);
      const { data, error } = await query.order("id");
      if (error) throw new Error(error.message);
      for (const r of data ?? []) {
        const prickle = Array.isArray(r.prickles) ? r.prickles[0] : r.prickles;
        if (prickle?.calendar_event_id) out.push({ id: r.id, prickleId: r.prickle_id, calendarEventId: prickle.calendar_event_id, deletedAt: r.deleted_at });
      }
    }
    return out;
  }

  async calendarEventIdsWithEvent(calendarEventIds: string[]) {
    return new Set((await this.onCalendarEvents(calendarEventIds)).map((r) => r.calendarEventId));
  }

  async linkedToCalendarEvents(calendarEventIds: string[]) {
    return (await this.onCalendarEvents(calendarEventIds)).map((r) => ({ id: r.id, calendarEventId: r.calendarEventId, prickleId: r.prickleId }));
  }

  async createForPrickle(row: Insert<"community_events">): Promise<CreateEventResult> {
    const { data, error } = await this.db.from("community_events").insert(row).select("id, slug").single();
    if (!error) return { status: "created", event: { id: data.id, slug: data.slug } };
    if (error.code === "23505") return { status: "conflict", on: error.message.includes("prickle_id") ? "prickle" : "slug" };
    throw new Error(error.message);
  }

  async update(id: string, fields: Update<"community_events">) {
    const { error } = await this.db.from("community_events").update(fields).eq("id", id);
    if (error) throw new Error(error.message);
  }

  async automaticFollowing(calendarEventIds: string[]) {
    return (await this.onCalendarEvents(calendarEventIds, true)).map((r) => ({ id: r.id, calendarEventId: r.calendarEventId }));
  }

  async automaticWithoutCalendarEvent() {
    type Row = { id: string; prickles: { calendar_event_id: string | null } | { calendar_event_id: string | null }[] | null };
    const rows = await fetchAllRows<Row>(
      (from, to) => this.db.from("community_events").select("id, prickles!inner(calendar_event_id)").eq("automatic", true).is("prickles.calendar_event_id", null).order("id").range(from, to)
    );
    return rows.map((r) => r.id);
  }

  async idsWithPhotosOrAttendees(eventIds: string[]) {
    const worked = new Set<string>();
    for (const chunk of chunks(eventIds)) {
      const [photos, attendees] = await Promise.all([
        this.db.from("event_photos").select("event_id").in("event_id", chunk),
        this.db.from("event_attendees").select("event_id").in("event_id", chunk),
      ]);
      for (const result of [photos, attendees]) {
        if (result.error) throw new Error(result.error.message);
        for (const row of result.data ?? []) if (row.event_id) worked.add(row.event_id);
      }
    }
    return worked;
  }

  async deleteByIds(ids: string[]) {
    for (const chunk of chunks(ids)) {
      const { error } = await this.db.from("community_events").delete().in("id", chunk);
      if (error) throw new Error(error.message);
    }
  }

  // --- member-facing reads ---

  async listWithCover(): Promise<EventListItem[]> {
    type Raw = Omit<EventListItem, "coverPhotoId" | "imageId"> & { image_id: string | null; event_photos: { id: string; hidden_at: string | null }[] | null };
    const rows = await fetchAllRows<Raw>(
      (from, to) =>
        this.db
          .from("community_event_details")
          .select("id, slug, title, event_type, location, starts_at, ends_at, start_time, end_time, focus, registration, speakers, host_name, prickle_id, deleted_at, image_id, event_photos(id, hidden_at)")
          .order("starts_at", { ascending: false })
          .order("id")
          .order("taken_at", { referencedTable: "event_photos", ascending: true, nullsFirst: false })
          .order("created_at", { referencedTable: "event_photos", ascending: true })
          .order("id", { referencedTable: "event_photos" })
          .range(from, to)
          .overrideTypes<Raw[], { merge: false }>() // view columns are all nullable in the generated types
    );
    return rows.map(({ event_photos, image_id, ...e }) => ({ ...e, imageId: image_id, coverPhotoId: (event_photos ?? []).find((p) => !p.hidden_at)?.id ?? null }));
  }

  async visibleBySlug(slug: string): Promise<EventDetail | null> {
    const { data, error } = await this.db.from("community_event_details").select("*").eq("slug", slug).is("deleted_at", null).maybeSingle().overrideTypes<EventDetail, { merge: false }>(); // view columns are all nullable in the generated types
    if (error) throw new Error(error.message);
    return data;
  }

  // --- admin events ---

  async listWithPhotoCounts() {
    type Embedded = EventDetail & { event_photos: { id: string; hidden_at: string | null }[] | null };
    const rows = await fetchAllRows<Embedded>(
      (from, to) => this.db.from("community_event_details").select("*, event_photos(id, hidden_at)").order("starts_at", { ascending: false }).order("id").range(from, to).overrideTypes<Embedded[], { merge: false }>() // view columns are all nullable in the generated types
    );
    return rows.map(({ event_photos, ...event }) => ({ ...event, photo_count: (event_photos ?? []).filter((p) => !p.hidden_at).length }));
  }

  async byIds(ids: string[]) {
    return inChunks(ids, 100, async (part) => {
      const { data, error } = await this.db.from("community_event_details").select("*").in("id", part).overrideTypes<EventDetail[], { merge: false }>();
      if (error) throw new Error(error.message);
      return data;
    });
  }

  async byId(id: string) {
    const { data, error } = await this.db.from("community_event_details").select("*").eq("id", id).maybeSingle().overrideTypes<EventDetail, { merge: false }>(); // view columns are all nullable in the generated types
    if (error) throw new Error(error.message);
    return data;
  }

  async visiblePhotos(eventId: string): Promise<EventPhotoSummary[]> {
    const { data, error } = await this.db
      .from("event_photos")
      .select("id, width, height")
      .eq("event_id", eventId)
      .is("hidden_at", null)
      .order("taken_at", { ascending: true, nullsFirst: false })
      .order("created_at", { ascending: true })
      .order("id");
    if (error) throw new Error(error.message);
    return data ?? [];
  }

  async isVisible(eventId: string): Promise<boolean> {
    const { data, error } = await this.db.from("community_events").select("id").eq("id", eventId).is("deleted_at", null).maybeSingle();
    if (error) throw new Error(error.message);
    return data !== null;
  }

  async visibleEndingFrom(eventIds: string[], endsOnOrAfter: string): Promise<FeedEvent[]> {
    const out: FeedEvent[] = [];
    for (const ids of chunk(eventIds, ID_CHUNK_SIZE)) {
      const { data, error } = await this.db
        .from("community_event_details")
        .select("id, slug, title, speakers, host_name, location, starts_at, ends_at, start_time, end_time")
        .in("id", ids)
        .is("deleted_at", null)
        .gte("ends_at", endsOnOrAfter)
        .overrideTypes<FeedEvent[], { merge: false }>(); // view columns are all nullable in the generated types
      if (error) throw new Error(error.message);
      out.push(...(data ?? []));
    }
    return out;
  }

  async search(q: EventSearchQuery): Promise<EventSearchHit[]> {
    let attendedIds: string[] | null = null;
    if (q.attendedBy) {
      const found = new Set<string>();
      for (const ids of chunk(q.attendedBy, ID_CHUNK_SIZE)) {
        const { data, error } = await this.db.from("event_attendees").select("event_id").in("member_id", ids).order("id").limit(1000);
        if (error) throw new Error(error.message);
        for (const r of data ?? []) found.add(r.event_id);
      }
      if (found.size === 0) return [];
      attendedIds = [...found].slice(0, 1000);
    }
    let query = this.db.from("community_event_details").select("id, slug, title, speakers, host_name, event_type, location, starts_at, focus");
    for (const word of q.words) {
      query = query.or(SEARCH_FIELDS.map((f) => `${f}.ilike."%${searchWord(word)}%"`).join(","));
    }
    if (attendedIds) query = query.in("id", attendedIds);
    if (!q.includeHidden) query = query.is("deleted_at", null);
    if (q.after) query = query.gte("starts_at", q.after.slice(0, 10));
    if (q.before) query = query.lt("starts_at", q.before.slice(0, 10));
    const { data, error } = await query
      .order("starts_at", { ascending: false })
      .order("id")
      .range(q.offset, q.offset + q.limit - 1)
      .overrideTypes<EventSearchHit[], { merge: false }>(); // view columns are all nullable in the generated types
    if (error) throw new Error(error.message);
    return data ?? [];
  }

  async create(fields: Insert<"community_events">) {
    const { data, error } = await this.db.from("community_events").insert(fields).select("id").single();
    if (error) throw new Error(error.message);
    return this.detailOf(data.id);
  }

  async edit(id: string, fields: Update<"community_events">) {
    const { data, error } = await this.db.from("community_events").update(fields).eq("id", id).select("id").single();
    if (error) throw new Error(error.message);
    return this.detailOf(data.id);
  }

  async setDeletedAt(id: string, deletedAt: string | null) {
    const { data, error } = await this.db.from("community_events").update({ deleted_at: deletedAt }).eq("id", id).select("id").maybeSingle();
    if (error) throw new Error(error.message);
    return data ? this.detailOf(data.id) : null;
  }

  async bySlug(slug: string) {
    const { data, error } = await this.db.from("community_event_details").select("*").eq("slug", slug).maybeSingle().overrideTypes<EventDetail, { merge: false }>(); // view columns are all nullable in the generated types
    if (error) throw new Error(error.message);
    return data;
  }

  private async detailOf(id: string): Promise<EventDetail> {
    const event = await this.byId(id);
    if (!event) throw new Error(`event ${id} not found`);
    return event;
  }

  async remove(id: string) {
    const { error } = await this.db.from("community_events").delete().eq("id", id);
    if (error) throw new Error(error.message);
  }

  async allPhotosOf(eventId: string) {
    return fetchAllRows<Row<"event_photos">>(
      (from, to) =>
        this.db
          .from("event_photos")
          .select("*")
          .eq("event_id", eventId)
          .order("taken_at", { ascending: true, nullsFirst: false })
          .order("created_at", { ascending: true })
          .order("id")
          .range(from, to)
    );
  }

  async photoPaths(eventId: string) {
    const rows = await fetchAllRows<{ storage_path: string }>(
      (from, to) => this.db.from("event_photos").select("storage_path").eq("event_id", eventId).order("id").range(from, to)
    );
    return rows.map((r) => r.storage_path);
  }

  async attendeesOf(eventId: string) {
    type Embedded = {
      id: string;
      member_id: string;
      ticket_source: string | null;
      ticket_note: string | null;
      members: EventAttendeeEntry["member"];
      giver: EventAttendeeEntry["ticket_giver"];
      ticket_from_event_id: string | null;
    };
    const rows = await fetchAllRows<Embedded>(
      (from, to) =>
        this.db
          .from("event_attendees")
          .select(
            "id, member_id, ticket_source, ticket_note, ticket_from_event_id, members!event_attendees_member_id_fkey(name, display_name, email), giver:members!event_attendees_ticket_giver_id_fkey(id, name, display_name)"
          )
          .eq("event_id", eventId)
          .order("created_at", { ascending: true })
          .order("id")
          .range(from, to)
    );
    const titles = await this.eventTitles(rows.flatMap((r) => (r.ticket_from_event_id ? [r.ticket_from_event_id] : [])));
    return rows.map((r) => ({
      id: r.id,
      member_id: r.member_id,
      ticket_source: recordedTicketSource(r.ticket_source),
      ticket_note: r.ticket_note,
      ticket_giver: r.giver,
      ticket_from_event: r.ticket_from_event_id && titles.has(r.ticket_from_event_id) ? { id: r.ticket_from_event_id, title: titles.get(r.ticket_from_event_id)! } : null,
      member: r.members,
    }));
  }

  async moveAttendances(fromMemberId: string, toMemberId: string) {
    const rows = (member: string) =>
      fetchAllRows<{ id: string; event_id: string }>((from, to) => this.db.from("event_attendees").select("id, event_id").eq("member_id", member).order("id").range(from, to));
    const [mine, theirs] = await Promise.all([rows(fromMemberId), rows(toMemberId)]);
    const already = new Set(theirs.map((r) => r.event_id));
    const ids = mine.filter((r) => !already.has(r.event_id)).map((r) => r.id);
    for (const part of chunk(ids, 100)) {
      const { error } = await this.db.from("event_attendees").update({ member_id: toMemberId }).in("id", part);
      if (error) throw new Error(error.message);
    }
    return ids.length;
  }

  /** Titles of events by id (missing ids are left out). */
  private async eventTitles(ids: string[]): Promise<Map<string, string>> {
    const rows = await inChunks(ids, 100, async (part) => {
      const { data, error } = await this.db.from("community_event_details").select("id, title").in("id", part);
      if (error) throw new Error(error.message);
      return (data ?? []).flatMap((r) => (r.id && r.title !== null ? [{ id: r.id, title: r.title }] : []));
    });
    return new Map(rows.map((r) => [r.id, r.title]));
  }

  async ticketsMovedAwayFrom(eventId: string): Promise<MovedTicket[]> {
    const rows = await fetchAllRows<{ member_id: string; event_id: string }>((from, to) =>
      this.db
        .from("event_attendees")
        .select("member_id, event_id")
        .eq("ticket_from_event_id", eventId)
        .eq("ticket_source", "transferred")
        .order("created_at")
        .order("id")
        .range(from, to)
    );
    const titles = await this.eventTitles(rows.map((r) => r.event_id));
    return rows.map((r) => ({ member_id: r.member_id, event_id: r.event_id, event_title: titles.get(r.event_id) ?? "another event" }));
  }

  async setAttendeeTicket(eventId: string, memberId: string, ticket: TicketInput): Promise<SetTicketResult> {
    if (ticket.giverId && ticket.giverId === memberId) return "self_gift";
    const { data: current, error: readError } = await this.db
      .from("event_attendees")
      .select("ticket_source, ticket_giver_id, ticket_from_event_id")
      .eq("event_id", eventId)
      .eq("member_id", memberId)
      .maybeSingle();
    if (readError) throw new Error(readError.message);
    if (!current) return "not_attendee";
    const source = ticket.source !== undefined ? ticket.source : recordedTicketSource(current.ticket_source);
    if (ticket.giverId && source !== "gifted") return "not_gifted";
    // A gifted ticket needs a giver, checked here and not by a CHECK constraint: the link is ON DELETE SET NULL
    // (deleting or merging a member nulls it), which a CHECK would make fail. Only a request that touches the
    // source or the giver is held to it, so a note edit on an older gifted row without a giver still saves.
    if (source === "gifted" && (ticket.source !== undefined || ticket.giverId !== undefined)) {
      const giver = ticket.giverId !== undefined ? ticket.giverId : current.ticket_giver_id;
      if (!giver) return "giver_required";
    }
    // The origin's rules; like the giver, not a CHECK constraint, because deleting the origin event nulls the link.
    const refusal = originRefusal(eventId, ticket, source, current.ticket_from_event_id);
    if (refusal) return refusal;
    if (ticket.fromEventId) {
      const { data: origin, error: originError } = await this.db.from("community_events").select("id").eq("id", ticket.fromEventId).maybeSingle();
      if (originError) throw new Error(originError.message);
      if (!origin) return "unknown_origin";
    }
    const { error } = await this.db
      .from("event_attendees")
      .update({
        ...(ticket.source !== undefined && { ticket_source: ticket.source }),
        ...(ticket.note !== undefined && { ticket_note: ticket.note }),
        ...(ticket.giverId !== undefined && { ticket_giver_id: ticket.giverId }),
        ...(ticket.source !== undefined && ticket.source !== "gifted" && { ticket_giver_id: null }),
        ...(ticket.fromEventId !== undefined && { ticket_from_event_id: ticket.fromEventId }),
        ...(ticket.source !== undefined && ticket.source !== "transferred" && { ticket_from_event_id: null }),
      })
      .eq("event_id", eventId)
      .eq("member_id", memberId);
    if (error) {
      if (error.code === "23503") return "unknown_giver";
      throw new Error(error.message);
    }
    return "set";
  }

  async clearLegacySponsoredTicket(eventId: string, memberId: string) {
    const { data, error } = await this.db
      .from("event_attendees")
      .update({ ticket_source: null, ticket_giver_id: null })
      .eq("event_id", eventId)
      .eq("member_id", memberId)
      .in("ticket_source", ["comped", "gifted"])
      .select("id");
    if (error) throw new Error(error.message);
    return (data ?? []).length > 0;
  }

  async moveTicketGiver(fromMemberId: string, toMemberId: string) {
    const { data, error } = await this.db.from("event_attendees").update({ ticket_giver_id: toMemberId }).eq("ticket_giver_id", fromMemberId).select("id");
    if (error) throw new Error(error.message);
    // The duplicate had given the survivor a ticket: a member is never their own giver.
    const { error: selfError } = await this.db.from("event_attendees").update({ ticket_giver_id: null }).eq("member_id", toMemberId).eq("ticket_giver_id", toMemberId);
    if (selfError) throw new Error(selfError.message);
    return (data ?? []).length;
  }

  async ticketRecords(filter: { memberIds?: string[] } = {}) {
    const read = (members?: string[]) =>
      fetchAllRows<{ event_id: string; member_id: string | null; ticket_source: string | null; ticket_giver_id: string | null; ticket_from_event_id: string | null }>((from, to) => {
        let query = this.db.from("event_attendees").select("event_id, member_id, ticket_source, ticket_giver_id, ticket_from_event_id");
        if (members) query = query.in("member_id", members);
        return query.order("id").range(from, to);
      });
    const rows = filter.memberIds ? await inChunks(filter.memberIds, 100, read) : await read();
    return rows.flatMap((r) => (r.member_id ? [{ ...r, member_id: r.member_id, ticket_source: recordedTicketSource(r.ticket_source) }] : []));
  }

  async notAttendingMarks(filter: { memberIds?: string[] } = {}) {
    const read = (members?: string[]) =>
      fetchAllRows<{ event_id: string; member_id: string; reason: string; note: string | null; created_at: string }>((from, to) => {
        let query = this.db.from("event_buyers_not_attending").select("event_id, member_id, reason, note, created_at");
        if (members) query = query.in("member_id", members);
        return query.order("id").range(from, to);
      });
    const rows = filter.memberIds ? await inChunks(filter.memberIds, 100, read) : await read();
    return rows.map((r) => ({ ...r, reason: r.reason as NotAttendingReason }));
  }

  async notAttendingOf(eventId: string) {
    const rows = await fetchAllRows<{ member_id: string; reason: string; note: string | null; created_at: string }>((from, to) =>
      this.db.from("event_buyers_not_attending").select("member_id, reason, note, created_at").eq("event_id", eventId).order("created_at").order("id").range(from, to)
    );
    return rows.map((r) => ({ ...r, reason: r.reason as NotAttendingReason }));
  }

  async markNotAttending(eventId: string, memberId: string, reason: NotAttendingReason, note: string | null, createdBy: string | null): Promise<MarkNotAttendingResult> {
    const text = note?.trim() || null;
    if (reason === "other" && !text) return "invalid_note";
    const { data: attendee, error: attendeeError } = await this.db.from("event_attendees").select("id").eq("event_id", eventId).eq("member_id", memberId).limit(1);
    if (attendeeError) throw new Error(attendeeError.message);
    if ((attendee ?? []).length > 0) return "already_attendee";
    const { error } = await this.db
      .from("event_buyers_not_attending")
      .upsert({ event_id: eventId, member_id: memberId, reason, note: text, created_by: createdBy }, { onConflict: "event_id,member_id" });
    if (error) throw new Error(error.message);
    return "set";
  }

  async unmarkNotAttending(eventId: string, memberId: string) {
    const { data, error } = await this.db.from("event_buyers_not_attending").delete().eq("event_id", eventId).eq("member_id", memberId).select("id");
    if (error) throw new Error(error.message);
    return (data ?? []).length > 0;
  }

  async moveNotAttending(fromMemberId: string, toMemberId: string) {
    const marks = (member: string) =>
      fetchAllRows<{ id: string; event_id: string }>((from, to) => this.db.from("event_buyers_not_attending").select("id, event_id").eq("member_id", member).order("id").range(from, to));
    const attends = fetchAllRows<{ id: string; event_id: string }>((from, to) => this.db.from("event_attendees").select("id, event_id").eq("member_id", toMemberId).order("id").range(from, to));
    const [mine, theirs, attended] = await Promise.all([marks(fromMemberId), marks(toMemberId), attends]);
    const blocked = new Set([...theirs.map((r) => r.event_id), ...attended.map((r) => r.event_id)]);
    const moving = mine.filter((r) => !blocked.has(r.event_id)).map((r) => r.id);
    const dropping = mine.filter((r) => blocked.has(r.event_id)).map((r) => r.id);
    for (const part of chunk(moving, 100)) {
      const { error } = await this.db.from("event_buyers_not_attending").update({ member_id: toMemberId }).in("id", part);
      if (error) throw new Error(error.message);
    }
    for (const part of chunk(dropping, 100)) {
      const { error } = await this.db.from("event_buyers_not_attending").delete().in("id", part);
      if (error) throw new Error(error.message);
    }
    return moving.length;
  }

  async offerIdsOf(eventId: string) {
    const rows = await fetchAllRows<{ kajabi_offer_id: string }>((from, to) =>
      this.db.from("community_event_offers").select("kajabi_offer_id").eq("event_id", eventId).order("created_at").order("id").range(from, to)
    );
    return rows.map((r) => r.kajabi_offer_id);
  }

  async offersOf(eventId: string) {
    return fetchAllRows<EventOfferLink>((from, to) =>
      this.db.from("community_event_offers").select("kajabi_offer_id, purchased_from, purchased_until").eq("event_id", eventId).order("created_at").order("id").range(from, to)
    );
  }

  async linkedOffers() {
    return fetchAllRows<EventOfferLink & { event_id: string }>((from, to) =>
      this.db.from("community_event_offers").select("kajabi_offer_id, event_id, purchased_from, purchased_until").order("id").range(from, to)
    );
  }

  /** Another event's link of this offer whose window overlaps the given one, if any. */
  private async overlappingLink(eventId: string, kajabiOfferId: string, window: OfferWindow) {
    const { data, error } = await this.db.from("community_event_offers").select("event_id, purchased_from, purchased_until").eq("kajabi_offer_id", kajabiOfferId).neq("event_id", eventId);
    if (error) throw new Error(error.message);
    return (data ?? []).find((l) => windowsOverlap(l, window)) ?? null;
  }

  async linkOffer(eventId: string, kajabiOfferId: string, createdBy: string | null, window: Partial<OfferWindow> = {}): Promise<LinkOfferResult> {
    const w: OfferWindow = { purchased_from: window.purchased_from ?? null, purchased_until: window.purchased_until ?? null };
    const { data: here, error: hereError } = await this.db.from("community_event_offers").select("id").eq("event_id", eventId).eq("kajabi_offer_id", kajabiOfferId).limit(1);
    if (hereError) throw new Error(hereError.message);
    if ((here ?? []).length > 0) return { linked: true }; // already linked: change its window with setOfferWindow
    const clash = await this.overlappingLink(eventId, kajabiOfferId, w);
    if (clash) return { linked: false, eventId: clash.event_id, reason: "overlap" };
    const { error } = await this.db.from("community_event_offers").insert({ event_id: eventId, kajabi_offer_id: kajabiOfferId, created_by: createdBy, ...w });
    if (!error) return { linked: true };
    // The only unique rule left is one link per event and offer: a request that linked it first already did the job.
    if (error.code !== "23505") throw new Error(error.message);
    return { linked: true };
  }

  async setOfferWindow(eventId: string, kajabiOfferId: string, window: OfferWindow): Promise<SetOfferWindowResult> {
    const { data: here, error: hereError } = await this.db.from("community_event_offers").select("id").eq("event_id", eventId).eq("kajabi_offer_id", kajabiOfferId).limit(1);
    if (hereError) throw new Error(hereError.message);
    if ((here ?? []).length === 0) return { updated: false, reason: "not_linked" };
    const clash = await this.overlappingLink(eventId, kajabiOfferId, window);
    if (clash) return { updated: false, reason: "overlap", eventId: clash.event_id };
    const { data, error } = await this.db
      .from("community_event_offers")
      .update({ purchased_from: window.purchased_from, purchased_until: window.purchased_until })
      .eq("event_id", eventId)
      .eq("kajabi_offer_id", kajabiOfferId)
      .select("id");
    if (error) throw new Error(error.message);
    return (data ?? []).length > 0 ? { updated: true } : { updated: false, reason: "not_linked" };
  }

  async unlinkOffer(eventId: string, kajabiOfferId: string) {
    const { data, error } = await this.db.from("community_event_offers").delete().eq("event_id", eventId).eq("kajabi_offer_id", kajabiOfferId).select("id");
    if (error) throw new Error(error.message);
    return (data ?? []).length > 0;
  }

  async stripeProductIdsOf(eventId: string) {
    const rows = await fetchAllRows<{ stripe_product_id: string }>((from, to) =>
      this.db.from("community_event_stripe_products").select("stripe_product_id").eq("event_id", eventId).order("created_at").order("id").range(from, to)
    );
    return rows.map((r) => r.stripe_product_id);
  }

  async linkedStripeProducts() {
    return fetchAllRows<EventStripeProductLink>((from, to) =>
      this.db.from("community_event_stripe_products").select("event_id, stripe_product_id").order("id").range(from, to)
    );
  }

  async linkStripeProduct(eventId: string, stripeProductId: string, createdBy: string | null) {
    const { error } = await this.db
      .from("community_event_stripe_products")
      .upsert({ event_id: eventId, stripe_product_id: stripeProductId, created_by: createdBy }, { onConflict: "event_id,stripe_product_id", ignoreDuplicates: true });
    if (error) throw new Error(error.message);
  }

  async unlinkStripeProduct(eventId: string, stripeProductId: string) {
    const { data, error } = await this.db.from("community_event_stripe_products").delete().eq("event_id", eventId).eq("stripe_product_id", stripeProductId).select("id");
    if (error) throw new Error(error.message);
    return (data ?? []).length > 0;
  }

  async upcomingAnnounced({ from, limit, kinds }: { from: string; limit: number; kinds?: string[] }) {
    let query = this.db.from("community_event_details").select(UPCOMING_COLUMNS).is("deleted_at", null).eq("announced_publicly", true).gt("start_time", from);
    if (kinds && kinds.length > 0) query = query.in("event_type", kinds);
    const { data, error } = await query.order("start_time").order("id").limit(limit).overrideTypes<UpcomingAnnouncedEvent[], { merge: false }>(); // view columns are all nullable in the generated types
    if (error) throw new Error(error.message);
    return data ?? [];
  }

  async visibilityByCalendarEvent(calendarEventIds: string[]) {
    const out = new Map<string, "shown" | "hidden">();
    for (const r of await this.onCalendarEvents(calendarEventIds)) out.set(r.calendarEventId, r.deletedAt ? "hidden" : "shown");
    return out;
  }
}

/** In-memory twin over an `InMemoryDataset`. */
export class InMemoryEventRepository implements EventRepository {
  constructor(private readonly data: InMemoryDataset) {}

  async choices() {
    return eventDetails(this.data)
      .map((e) => ({ id: e.id, title: e.title, starts_at: e.starts_at }))
      .sort((a, b) => (a.starts_at < b.starts_at ? 1 : a.starts_at > b.starts_at ? -1 : a.id < b.id ? -1 : 1));
  }

  // --- photos ---

  async importedPhotoIds(eventId: string) {
    return new Set(this.data.eventPhotos.filter((p) => p.event_id === eventId).map((p) => p.google_media_item_id));
  }

  async addPhoto(photo: NewEventPhoto) {
    if (this.data.eventPhotos.some((p) => p.event_id === photo.event_id && p.google_media_item_id === photo.google_media_item_id)) {
      throw new Error("duplicate key value violates unique constraint on event_photos");
    }
    const row: EventPhotoRow = {
      id: `evph_${this.data.eventPhotos.length + 1}`,
      created_at: new Date().toISOString(),
      hidden_at: null,
      width: null,
      height: null,
      mime_type: null,
      taken_at: null,
      ...photo,
    };
    this.data.eventPhotos.push(row);
    return { ...row };
  }

  async setPhotoHidden(eventId: string, photoId: string, hidden: boolean) {
    const photo = this.data.eventPhotos.find((p) => p.id === photoId && p.event_id === eventId);
    if (!photo) return null;
    photo.hidden_at = hidden ? new Date().toISOString() : null;
    return { ...photo };
  }

  async photoFile(eventId: string, photoId: string) {
    const photo = this.data.eventPhotos.find((p) => p.id === photoId && p.event_id === eventId);
    return photo ? { storage_path: photo.storage_path, mime_type: photo.mime_type, hidden_at: photo.hidden_at } : null;
  }

  // --- calendar sync ---

  /** The events standing on a prickle that comes from one of these calendar events. */
  private onCalendarEvents(calendarEventIds: string[], automaticOnly = false) {
    const wanted = new Set(calendarEventIds);
    return this.data.events
      .flatMap((e) => {
        const calendarEventId = calendarOf(this.data, e.prickle_id)?.calendarEventId;
        return calendarEventId && wanted.has(calendarEventId) && (!automaticOnly || e.automatic) ? [{ event: e, calendarEventId }] : [];
      })
      .sort((a, b) => (a.event.id < b.event.id ? -1 : 1));
  }

  async byCalendarEventId(calendarEventId: string) {
    const e = this.onCalendarEvents([calendarEventId])[0]?.event;
    return e ? { id: e.id, slug: e.slug, hidden: !!e.deleted_at, automatic: !!e.automatic } : null;
  }

  async byPrickleId(prickleId: string) {
    const e = this.data.events.find((x) => x.prickle_id === prickleId);
    return e ? eventDetail(this.data, e) : null;
  }

  async calendarEventIdsWithEvent(calendarEventIds: string[]) {
    return new Set(this.onCalendarEvents(calendarEventIds).map((r) => r.calendarEventId));
  }

  async linkedToCalendarEvents(calendarEventIds: string[]) {
    return this.onCalendarEvents(calendarEventIds).map((r) => ({ id: r.event.id, calendarEventId: r.calendarEventId, prickleId: r.event.prickle_id }));
  }

  async createForPrickle(row: Insert<"community_events">): Promise<CreateEventResult> {
    if (this.data.events.some((e) => e.prickle_id === row.prickle_id)) return { status: "conflict", on: "prickle" };
    if (this.data.events.some((e) => e.slug === row.slug)) return { status: "conflict", on: "slug" };
    const id = row.id ?? `evt_mem${this.data.events.length + 1}`;
    this.data.events.push({ automatic: false, deleted_at: null, ...(row as Partial<Row<"community_events">>), id, slug: row.slug, prickle_id: row.prickle_id });
    return { status: "created", event: { id, slug: row.slug } };
  }

  async update(id: string, fields: Update<"community_events">) {
    const e = this.data.events.find((x) => x.id === id);
    if (e) Object.assign(e, fields);
  }

  async automaticFollowing(calendarEventIds: string[]) {
    return this.onCalendarEvents(calendarEventIds, true).map((r) => ({ id: r.event.id, calendarEventId: r.calendarEventId }));
  }

  async automaticWithoutCalendarEvent() {
    return this.data.events.filter((e) => e.automatic && !calendarOf(this.data, e.prickle_id)?.calendarEventId).map((e) => e.id).sort();
  }

  async idsWithPhotosOrAttendees(eventIds: string[]) {
    const wanted = new Set(eventIds);
    return new Set([...this.data.eventPhotos, ...this.data.eventAttendees].flatMap((r) => (r.event_id && wanted.has(r.event_id) ? [r.event_id] : [])));
  }

  async deleteByIds(ids: string[]) {
    const gone = new Set(ids);
    this.data.events = this.data.events.filter((e) => !gone.has(e.id));
  }

  // --- member-facing reads ---

  async listWithCover(): Promise<EventListItem[]> {
    return [...eventDetails(this.data)].sort(byStartsAtDesc).map((e) => ({
      id: e.id,
      slug: e.slug,
      title: e.title,
      event_type: e.event_type,
      location: e.location,
      starts_at: e.starts_at,
      ends_at: e.ends_at,
      start_time: e.start_time,
      end_time: e.end_time,
      focus: e.focus,
      registration: e.registration,
      speakers: e.speakers,
      host_name: e.host_name,
      prickle_id: e.prickle_id,
      deleted_at: e.deleted_at,
      imageId: e.image_id,
      coverPhotoId: this.photosOf(e.id).find((p) => !p.hidden_at)?.id ?? null,
    }));
  }

  async visibleBySlug(slug: string): Promise<EventDetail | null> {
    const e = this.data.events.find((row) => row.slug === slug && !row.deleted_at);
    return e ? eventDetail(this.data, e) : null;
  }

  async visiblePhotos(eventId: string): Promise<EventPhotoSummary[]> {
    return this.photosOf(eventId)
      .filter((p) => !p.hidden_at)
      .map((p) => ({ id: p.id, width: p.width, height: p.height }));
  }

  async isVisible(eventId: string): Promise<boolean> {
    return this.data.events.some((e) => e.id === eventId && !e.deleted_at);
  }

  async visibleEndingFrom(eventIds: string[], endsOnOrAfter: string): Promise<FeedEvent[]> {
    const wanted = new Set(eventIds);
    return eventDetails(this.data)
      .filter((e) => wanted.has(e.id) && !e.deleted_at && e.ends_at >= endsOnOrAfter)
      .map((e) => ({ id: e.id, slug: e.slug, title: e.title, speakers: e.speakers, host_name: e.host_name, location: e.location, starts_at: e.starts_at, ends_at: e.ends_at, start_time: e.start_time, end_time: e.end_time }));
  }

  async search(q: EventSearchQuery): Promise<EventSearchHit[]> {
    const attendedBy = q.attendedBy;
    const attended = attendedBy ? new Set(this.data.eventAttendees.filter((a) => a.member_id !== undefined && attendedBy.includes(a.member_id)).map((a) => a.event_id)) : null;
    if (attended && attended.size === 0) return [];
    const words = q.words.map((w) => searchWord(w).toLowerCase());
    const dayStart = (d: string) => Date.parse(d.slice(0, 10));
    return eventDetails(this.data)
      .filter((e) => {
        if (attended && !attended.has(e.id)) return false;
        if (!q.includeHidden && e.deleted_at) return false;
        if (q.after && Date.parse(e.starts_at) < dayStart(q.after)) return false;
        if (q.before && Date.parse(e.starts_at) >= dayStart(q.before)) return false;
        return words.every((w) => SEARCH_FIELDS.some((f) => (e[f] ?? "").toLowerCase().includes(w)));
      })
      .sort(byStartsAtDesc)
      .slice(q.offset, q.offset + q.limit)
      .map((e) => ({ id: e.id, slug: e.slug, title: e.title, speakers: e.speakers, host_name: e.host_name, event_type: e.event_type, location: e.location, starts_at: e.starts_at, focus: e.focus }));
  }

  private photosOf(eventId: string) {
    return this.data.eventPhotos.filter((p) => p.event_id === eventId).sort(photoOrder);
  }

  // --- admin events ---

  private nextId = 0;

  private detail(row: EventRow): EventDetail {
    const detail = eventDetail(this.data, row);
    if (!detail) throw new Error(`event ${row.id} has no prickle`);
    return detail;
  }

  async listWithPhotoCounts() {
    return [...eventDetails(this.data)].sort(byStartsDesc).map((e) => ({
      ...e,
      photo_count: this.data.eventPhotos.filter((p) => p.event_id === e.id && !p.hidden_at).length,
    }));
  }

  async byIds(ids: string[]) {
    const wanted = new Set(ids);
    return this.data.events.filter((e) => wanted.has(e.id)).flatMap((e) => eventDetail(this.data, e) ?? []);
  }

  async byId(id: string) {
    const row = this.data.events.find((e) => e.id === id);
    return row ? eventDetail(this.data, row) : null;
  }

  async bySlug(slug: string) {
    const row = this.data.events.find((e) => e.slug === slug);
    return row ? eventDetail(this.data, row) : null;
  }

  async create(fields: Insert<"community_events">) {
    if (!fields.slug || !fields.prickle_id) throw new Error("null value in column violates not-null constraint");
    if (!this.data.prickles.some((p) => p.id === fields.prickle_id)) throw new Error("violates foreign key constraint community_events_prickle_id_fkey");
    if (this.data.events.some((e) => e.prickle_id === fields.prickle_id)) throw new Error("duplicate key value violates unique constraint community_events_prickle_id_key");
    if (this.data.events.some((e) => e.slug === fields.slug)) throw new Error("duplicate key value violates unique constraint community_events_slug_key");
    const row = { id: `evt_created${++this.nextId}`, ...fields } as EventRow;
    this.data.events.push(row);
    return this.detail(row);
  }

  async edit(id: string, fields: Update<"community_events">) {
    const row = this.data.events.find((e) => e.id === id);
    if (!row) throw new Error("JSON object requested, multiple (or no) rows returned");
    Object.assign(row, fields);
    return this.detail(row);
  }

  async setDeletedAt(id: string, deletedAt: string | null) {
    const row = this.data.events.find((e) => e.id === id);
    if (!row) return null;
    row.deleted_at = deletedAt;
    return this.detail(row);
  }

  async remove(id: string) {
    this.data.events = this.data.events.filter((e) => e.id !== id);
    this.data.eventPhotos = this.data.eventPhotos.filter((p) => p.event_id !== id);
    this.data.eventAttendees = this.data.eventAttendees.filter((a) => a.event_id !== id);
    // The database nulls a transferred ticket's origin when the origin event goes (ON DELETE SET NULL).
    for (const a of this.data.eventAttendees) if (a.ticket_from_event_id === id) a.ticket_from_event_id = null;
    this.data.eventOffers = this.data.eventOffers.filter((o) => o.event_id !== id);
    this.data.eventStripeProducts = this.data.eventStripeProducts.filter((o) => o.event_id !== id);
    this.data.eventNotAttending = this.data.eventNotAttending.filter((r) => r.event_id !== id);
  }

  async allPhotosOf(eventId: string) {
    const when = (p: Row<"event_photos">) => p.taken_at;
    return this.data.eventPhotos
      .filter((p) => p.event_id === eventId)
      .sort((a, b) => {
        if (when(a) !== when(b)) {
          if (!when(a)) return 1;
          if (!when(b)) return -1;
          return when(a)! < when(b)! ? -1 : 1;
        }
        return a.created_at !== b.created_at ? (a.created_at < b.created_at ? -1 : 1) : a.id < b.id ? -1 : 1;
      })
      .map((p) => ({ ...p }));
  }

  async photoPaths(eventId: string) {
    return this.data.eventPhotos.filter((p) => p.event_id === eventId).map((p) => p.storage_path);
  }

  async attendeesOf(eventId: string) {
    return this.data.eventAttendees
      .flatMap((a) =>
        a.event_id === eventId && a.member_id
          ? [{ id: a.id ?? "", member_id: a.member_id, created_at: a.created_at ?? "", ticket_source: recordedTicketSource(a.ticket_source), ticket_note: a.ticket_note ?? null, giverId: a.ticket_giver_id ?? null, fromEventId: a.ticket_from_event_id ?? null }]
          : []
      )
      .sort((a, b) => (a.created_at !== b.created_at ? (a.created_at < b.created_at ? -1 : 1) : a.id < b.id ? -1 : 1))
      .map((a) => {
        const m = this.data.members.find((x) => x.id === a.member_id);
        const g = a.giverId ? this.data.members.find((x) => x.id === a.giverId) : undefined;
        const from = a.fromEventId ? eventDetails(this.data).find((e) => e.id === a.fromEventId) : undefined;
        return { id: a.id, member_id: a.member_id, ticket_source: a.ticket_source, ticket_note: a.ticket_note, ticket_giver: g ? { id: g.id, name: g.name, display_name: g.displayName ?? null } : null, ticket_from_event: from ? { id: from.id, title: from.title } : null, member: m ? { name: m.name, display_name: m.displayName ?? null, email: m.email ?? "" } : null };
      });
  }

  async offerIdsOf(eventId: string) {
    return this.data.eventOffers.filter((o) => o.event_id === eventId).map((o) => o.kajabi_offer_id);
  }

  async offersOf(eventId: string) {
    return this.data.eventOffers.filter((o) => o.event_id === eventId).map((o) => ({ kajabi_offer_id: o.kajabi_offer_id, purchased_from: o.purchased_from ?? null, purchased_until: o.purchased_until ?? null }));
  }

  async linkedOffers() {
    return this.data.eventOffers.map((o) => ({ kajabi_offer_id: o.kajabi_offer_id, event_id: o.event_id, purchased_from: o.purchased_from ?? null, purchased_until: o.purchased_until ?? null }));
  }

  private overlappingLink(eventId: string, kajabiOfferId: string, window: OfferWindow) {
    return this.data.eventOffers.find(
      (o) => o.kajabi_offer_id === kajabiOfferId && o.event_id !== eventId && windowsOverlap({ purchased_from: o.purchased_from ?? null, purchased_until: o.purchased_until ?? null }, window)
    );
  }

  async linkOffer(eventId: string, kajabiOfferId: string, createdBy: string | null, window: Partial<OfferWindow> = {}): Promise<LinkOfferResult> {
    const w: OfferWindow = { purchased_from: window.purchased_from ?? null, purchased_until: window.purchased_until ?? null };
    if (this.data.eventOffers.some((o) => o.event_id === eventId && o.kajabi_offer_id === kajabiOfferId)) return { linked: true };
    const clash = this.overlappingLink(eventId, kajabiOfferId, w);
    if (clash) return { linked: false, eventId: clash.event_id, reason: "overlap" };
    this.data.eventOffers.push({ event_id: eventId, kajabi_offer_id: kajabiOfferId, created_by: createdBy, ...w });
    return { linked: true };
  }

  async setOfferWindow(eventId: string, kajabiOfferId: string, window: OfferWindow): Promise<SetOfferWindowResult> {
    const row = this.data.eventOffers.find((o) => o.event_id === eventId && o.kajabi_offer_id === kajabiOfferId);
    if (!row) return { updated: false, reason: "not_linked" };
    const clash = this.overlappingLink(eventId, kajabiOfferId, window);
    if (clash) return { updated: false, reason: "overlap", eventId: clash.event_id };
    row.purchased_from = window.purchased_from;
    row.purchased_until = window.purchased_until;
    return { updated: true };
  }

  async unlinkOffer(eventId: string, kajabiOfferId: string) {
    const before = this.data.eventOffers.length;
    this.data.eventOffers = this.data.eventOffers.filter((o) => !(o.event_id === eventId && o.kajabi_offer_id === kajabiOfferId));
    return this.data.eventOffers.length < before;
  }

  async stripeProductIdsOf(eventId: string) {
    return this.data.eventStripeProducts.filter((p) => p.event_id === eventId).map((p) => p.stripe_product_id);
  }

  async linkedStripeProducts() {
    return this.data.eventStripeProducts.map((p) => ({ event_id: p.event_id, stripe_product_id: p.stripe_product_id }));
  }

  async linkStripeProduct(eventId: string, stripeProductId: string, createdBy: string | null) {
    if (this.data.eventStripeProducts.some((p) => p.event_id === eventId && p.stripe_product_id === stripeProductId)) return;
    this.data.eventStripeProducts.push({ event_id: eventId, stripe_product_id: stripeProductId, created_by: createdBy });
  }

  async unlinkStripeProduct(eventId: string, stripeProductId: string) {
    const before = this.data.eventStripeProducts.length;
    this.data.eventStripeProducts = this.data.eventStripeProducts.filter((p) => !(p.event_id === eventId && p.stripe_product_id === stripeProductId));
    return this.data.eventStripeProducts.length < before;
  }

  async moveAttendances(fromMemberId: string, toMemberId: string) {
    const already = new Set(this.data.eventAttendees.filter((a) => a.member_id === toMemberId).map((a) => a.event_id));
    let moved = 0;
    for (const a of this.data.eventAttendees) {
      if (a.member_id !== fromMemberId || already.has(a.event_id)) continue;
      a.member_id = toMemberId;
      moved++;
    }
    return moved;
  }

  async ticketsMovedAwayFrom(eventId: string): Promise<MovedTicket[]> {
    const details = eventDetails(this.data);
    return this.data.eventAttendees
      .filter((a) => a.ticket_from_event_id === eventId && recordedTicketSource(a.ticket_source) === "transferred" && a.member_id)
      .sort((a, b) => (a.created_at ?? "").localeCompare(b.created_at ?? "") || (a.id ?? "").localeCompare(b.id ?? ""))
      .map((a) => ({ member_id: a.member_id!, event_id: a.event_id, event_title: details.find((e) => e.id === a.event_id)?.title ?? "another event" }));
  }

  async setAttendeeTicket(eventId: string, memberId: string, ticket: TicketInput): Promise<SetTicketResult> {
    if (ticket.giverId && ticket.giverId === memberId) return "self_gift";
    const row = this.data.eventAttendees.find((a) => a.event_id === eventId && a.member_id === memberId);
    if (!row) return "not_attendee";
    const source = ticket.source !== undefined ? ticket.source : recordedTicketSource(row.ticket_source);
    if (ticket.giverId) {
      if (source !== "gifted") return "not_gifted";
      if (!this.data.members.some((m) => m.id === ticket.giverId)) return "unknown_giver";
    }
    // Same rule as the Supabase class (see there for why it is not a CHECK constraint).
    if (source === "gifted" && (ticket.source !== undefined || ticket.giverId !== undefined)) {
      const giver = ticket.giverId !== undefined ? ticket.giverId : row.ticket_giver_id;
      if (!giver) return "giver_required";
    }
    const refusal = originRefusal(eventId, ticket, source, row.ticket_from_event_id ?? null);
    if (refusal) return refusal;
    if (ticket.fromEventId && !this.data.events.some((e) => e.id === ticket.fromEventId)) return "unknown_origin";
    if (ticket.source !== undefined) row.ticket_source = ticket.source;
    if (ticket.note !== undefined) row.ticket_note = ticket.note;
    if (ticket.giverId !== undefined) row.ticket_giver_id = ticket.giverId;
    if (ticket.source !== undefined && ticket.source !== "gifted") row.ticket_giver_id = null;
    if (ticket.fromEventId !== undefined) row.ticket_from_event_id = ticket.fromEventId;
    if (ticket.source !== undefined && ticket.source !== "transferred") row.ticket_from_event_id = null;
    return "set";
  }

  async clearLegacySponsoredTicket(eventId: string, memberId: string) {
    const row = this.data.eventAttendees.find((a) => a.event_id === eventId && a.member_id === memberId);
    if (!row || (row.ticket_source !== "comped" && row.ticket_source !== "gifted")) return false;
    row.ticket_source = null;
    row.ticket_giver_id = null;
    return true;
  }

  async moveTicketGiver(fromMemberId: string, toMemberId: string) {
    let moved = 0;
    for (const a of this.data.eventAttendees) {
      if (a.ticket_giver_id !== fromMemberId) continue;
      a.ticket_giver_id = a.member_id === toMemberId ? null : toMemberId;
      moved++;
    }
    return moved;
  }

  async ticketRecords(filter: { memberIds?: string[] } = {}) {
    const wanted = filter.memberIds && new Set(filter.memberIds);
    return this.data.eventAttendees.flatMap((a) =>
      a.member_id && (!wanted || wanted.has(a.member_id))
        ? [{ event_id: a.event_id, member_id: a.member_id, ticket_source: recordedTicketSource(a.ticket_source), ticket_giver_id: a.ticket_giver_id ?? null, ticket_from_event_id: a.ticket_from_event_id ?? null }]
        : []
    );
  }

  async notAttendingMarks(filter: { memberIds?: string[] } = {}) {
    const wanted = filter.memberIds && new Set(filter.memberIds);
    return this.data.eventNotAttending
      .filter((r) => !wanted || wanted.has(r.member_id))
      .map((r) => ({ event_id: r.event_id, member_id: r.member_id, reason: r.reason as NotAttendingReason, note: r.note ?? null, created_at: r.created_at ?? "" }));
  }

  async notAttendingOf(eventId: string) {
    return this.data.eventNotAttending
      .filter((r) => r.event_id === eventId)
      .map((r) => ({ member_id: r.member_id, reason: r.reason as NotAttendingReason, note: r.note ?? null, created_at: r.created_at ?? "" }))
      .sort((a, b) => a.created_at.localeCompare(b.created_at) || a.member_id.localeCompare(b.member_id));
  }

  async markNotAttending(eventId: string, memberId: string, reason: NotAttendingReason, note: string | null, createdBy: string | null): Promise<MarkNotAttendingResult> {
    const text = note?.trim() || null;
    if (reason === "other" && !text) return "invalid_note";
    if (this.data.eventAttendees.some((a) => a.event_id === eventId && a.member_id === memberId)) return "already_attendee";
    const row = this.data.eventNotAttending.find((r) => r.event_id === eventId && r.member_id === memberId);
    if (row) Object.assign(row, { reason, note: text, created_by: createdBy });
    else this.data.eventNotAttending.push({ id: `evna_${this.data.eventNotAttending.length + 1}`, event_id: eventId, member_id: memberId, reason, note: text, created_by: createdBy, created_at: new Date().toISOString() });
    return "set";
  }

  async unmarkNotAttending(eventId: string, memberId: string) {
    const before = this.data.eventNotAttending.length;
    this.data.eventNotAttending = this.data.eventNotAttending.filter((r) => !(r.event_id === eventId && r.member_id === memberId));
    return this.data.eventNotAttending.length < before;
  }

  async moveNotAttending(fromMemberId: string, toMemberId: string) {
    let moved = 0;
    const kept: typeof this.data.eventNotAttending = [];
    for (const r of this.data.eventNotAttending) {
      if (r.member_id !== fromMemberId) {
        kept.push(r);
        continue;
      }
      const blocked =
        this.data.eventNotAttending.some((o) => o.event_id === r.event_id && o.member_id === toMemberId) ||
        this.data.eventAttendees.some((a) => a.event_id === r.event_id && a.member_id === toMemberId);
      if (blocked) continue;
      kept.push({ ...r, member_id: toMemberId });
      moved++;
    }
    this.data.eventNotAttending = kept;
    return moved;
  }

  async upcomingAnnounced({ from, limit, kinds }: { from: string; limit: number; kinds?: string[] }) {
    const wanted = kinds && kinds.length > 0 ? new Set(kinds) : null;
    return eventDetails(this.data)
      .filter((e) => !e.deleted_at && e.announced_publicly && Date.parse(e.start_time) > Date.parse(from) && (!wanted || wanted.has(e.event_type)))
      .sort((a, b) => Date.parse(a.start_time) - Date.parse(b.start_time) || a.id.localeCompare(b.id))
      .slice(0, limit)
      .map(({ id, title, event_type, capacity, registration, start_time, end_time, starts_at, ends_at, image_id }) => ({ id, title, event_type, capacity, registration, start_time, end_time, starts_at, ends_at, image_id }));
  }

  async visibilityByCalendarEvent(calendarEventIds: string[]) {
    const out = new Map<string, "shown" | "hidden">();
    for (const r of this.onCalendarEvents(calendarEventIds)) out.set(r.calendarEventId, r.event.deleted_at ? "hidden" : "shown");
    return out;
  }
}
