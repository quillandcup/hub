import { isId } from "@/lib/ids";
import { IN_EXCHANGE_FOR_MAX } from "@/lib/sponsored-access";

/**
 * How an event attendee got in when it was not a purchase (`event_attendees.ticket_source`); null means
 * nothing was recorded. "Purchased" is not here on purpose: it is derived from Kajabi's purchases of the
 * event's linked offers (`purchasersOfEvent`), so it follows a cancellation instead of going stale.
 */
export const TICKET_SOURCES = ["comped", "gifted", "transferred"] as const;
export type TicketSource = (typeof TICKET_SOURCES)[number];

export const TICKET_SOURCE_LABELS: Record<TicketSource, string> = {
  comped: "Comped",
  gifted: "Gifted",
  transferred: "Transferred",
};

export const TICKET_NOTE_MAX_LENGTH = 300;

/**
 * What an attendee row itself records: only a transferred ticket. Comped and gifted tickets are `sponsored_access` rows
 * (`src/lib/event-ticket-sponsorship.ts`), so the attendee row never holds them.
 */
export type RecordedTicketSource = "transferred";

/** What the attendee row says; any other value in the column (an older "purchased", "comped" or "gifted") counts as nothing recorded. */
export function recordedTicketSource(raw: string | null | undefined): RecordedTicketSource | null {
  return raw === "transferred" ? raw : null;
}

/** What the attendee row can be told to hold (`EventRepository.setAttendeeTicket`): the transferred source with its origin, and the note. */
export interface AttendeeTicketInput {
  source?: RecordedTicketSource | null;
  note?: string | null;
  fromEventId?: string | null;
}

export function isTicketSource(value: unknown): value is TicketSource {
  return typeof value === "string" && (TICKET_SOURCES as readonly string[]).includes(value);
}

/** What `setAttendeeTicket` or `setAttendeeTicketSource` did: "set", or why it refused (nothing was changed). */
export type SetTicketResult = "set" | "not_attendee" | "self_gift" | "not_gifted" | "unknown_giver" | "giver_required" | "origin_required" | "unknown_origin" | "same_event" | "not_transferred";

/** The ticket fields a request set: a key that is absent is left as it is, null clears it. */
export interface TicketInput {
  source?: TicketSource | null;
  note?: string | null;
  /** What a comped or gifted ticket was given in exchange for (the sponsored access record's field); ignored for a ticket that is neither. */
  inExchangeFor?: string | null;
  /** The member who gave the ticket (member id); only with the source gifted. Null clears it. */
  giverId?: string | null;
  /** The event the ticket was bought for (event id); only with the source transferred. Null clears it. */
  fromEventId?: string | null;
}

/**
 * Reads the ticket fields of a request body. `undefined` means the body doesn't mention a ticket
 * at all; an error string is for the 400. An empty source or note clears the field.
 */
export function parseTicketInput(body: { ticketSource?: unknown; ticketNote?: unknown; ticketInExchangeFor?: unknown; ticketGiverId?: unknown; ticketFromEventId?: unknown }): TicketInput | undefined | { error: string } {
  if (body.ticketSource === undefined && body.ticketNote === undefined && body.ticketInExchangeFor === undefined && body.ticketGiverId === undefined && body.ticketFromEventId === undefined) return undefined;
  const out: TicketInput = {};
  if (body.ticketSource !== undefined) {
    if (body.ticketSource !== null && body.ticketSource !== "" && !isTicketSource(body.ticketSource)) {
      return { error: `ticketSource must be one of: ${TICKET_SOURCES.join(", ")}` };
    }
    out.source = isTicketSource(body.ticketSource) ? body.ticketSource : null;
  }
  if (body.ticketNote !== undefined) {
    if (body.ticketNote !== null && typeof body.ticketNote !== "string") return { error: "ticketNote must be text" };
    const note = (body.ticketNote ?? "").trim();
    if (note.length > TICKET_NOTE_MAX_LENGTH) return { error: `ticketNote must be at most ${TICKET_NOTE_MAX_LENGTH} characters` };
    out.note = note || null;
  }
  if (body.ticketInExchangeFor !== undefined) {
    if (body.ticketInExchangeFor !== null && typeof body.ticketInExchangeFor !== "string") return { error: "ticketInExchangeFor must be text" };
    const exchange = (body.ticketInExchangeFor ?? "").trim();
    if (exchange.length > IN_EXCHANGE_FOR_MAX) return { error: `ticketInExchangeFor must be at most ${IN_EXCHANGE_FOR_MAX} characters` };
    out.inExchangeFor = exchange || null;
  }
  if (body.ticketGiverId !== undefined) {
    if (body.ticketGiverId === null || body.ticketGiverId === "") out.giverId = null;
    else if (typeof body.ticketGiverId === "string" && isId(body.ticketGiverId, "mbr")) out.giverId = body.ticketGiverId;
    else return { error: "ticketGiverId must be a member id" };
  }
  if (body.ticketFromEventId !== undefined) {
    if (body.ticketFromEventId === null || body.ticketFromEventId === "") out.fromEventId = null;
    else if (typeof body.ticketFromEventId === "string" && isId(body.ticketFromEventId, "evt")) out.fromEventId = body.ticketFromEventId;
    else return { error: "ticketFromEventId must be an event id" };
  }
  return out;
}

/** The message for a refused `setAttendeeTicket`, for the 400. */
export const SET_TICKET_REFUSALS: Record<Exclude<SetTicketResult, "set" | "not_attendee">, string> = {
  self_gift: "A member can't be their own ticket giver",
  not_gifted: "A giver can only be set when the ticket is gifted",
  unknown_giver: "The giver is not a member",
  giver_required: "Pick who gave the ticket",
  origin_required: "Pick the event the ticket was bought for",
  unknown_origin: "The event the ticket came from does not exist",
  same_event: "A ticket can't be transferred from the event it is for",
  not_transferred: "An origin event can only be set when the ticket is transferred",
};


/**
 * The refusals about the origin event of a transferred ticket, shared by both repositories: an origin only
 * with the source transferred, never the event the ticket is for, and one is required whenever a request
 * touches the source or the origin (so a note edit on an older row without one still saves). Whether the
 * origin event exists is the repository's to check. `source` and `currentFromEventId` are what the row will hold.
 */
export function originRefusal(
  eventId: string,
  ticket: TicketInput,
  source: TicketSource | null,
  currentFromEventId: string | null
): "not_transferred" | "same_event" | "origin_required" | null {
  if (ticket.fromEventId && source !== "transferred") return "not_transferred";
  if (ticket.fromEventId && ticket.fromEventId === eventId) return "same_event";
  if (source === "transferred" && (ticket.source !== undefined || ticket.fromEventId !== undefined)) {
    const origin = ticket.fromEventId !== undefined ? ticket.fromEventId : currentFromEventId;
    if (!origin) return "origin_required";
  }
  return null;
}
