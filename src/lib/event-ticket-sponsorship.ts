import type { Repos } from "@/lib/data/repos";
import type { EventAttendeeEntry } from "@/lib/data/events";
import { originRefusal, type AttendeeTicketInput, type SetTicketResult, type TicketInput, type TicketSource } from "@/lib/event-tickets";
import type { SponsoredAccess, SponsoredAccessInput } from "@/lib/sponsored-access";

/**
 * Comped and gifted event tickets live in `sponsored_access` (a row that covers the event: `covers = 'event'`, `event_id`,
 * `kind`, `giver_member_id`), the same record membership comps use. Only `transferred` stays on the attendee row
 * (`event_attendees.ticket_source`), because it is not who paid. docs/architecture/BILLING_RECONCILIATION.md, "Sponsored access".
 *
 * Reads: a member's sponsored row for the event says comped or gifted; the attendee row says transferred or nothing.
 * Writes: comped and gifted go to `sponsored_access`, transferred and an empty source to the attendee row, so one place holds the answer.
 */

/** The kinds of sponsored row that read as an attendee's ticket source. */
const TICKET_KINDS = ["comped", "gifted"] as const;
const isTicketKind = (kind: string): kind is "comped" | "gifted" => (TICKET_KINDS as readonly string[]).includes(kind);

/** The sponsored rows that act as a ticket (an event row, comped or gifted), by `event:member`. The oldest row wins when there are several. */
export function ticketRowsOf(rows: readonly SponsoredAccess[]): Map<string, SponsoredAccess> {
  const out = new Map<string, SponsoredAccess>();
  for (const row of rows) {
    if (row.covers !== "event" || !row.eventId || !isTicketKind(row.kind)) continue;
    const key = `${row.eventId}:${row.memberId}`;
    if (!out.has(key)) out.set(key, row);
  }
  return out;
}

type Giver = NonNullable<EventAttendeeEntry["ticket_giver"]>;

/**
 * An event's attendees with the ticket source and giver the sponsored rows give: a member's comped or gifted row wins over
 * what the attendee row holds; transferred and empty sources are the attendee row's own.
 */
export function overlayTickets(entries: EventAttendeeEntry[], eventId: string, rows: readonly SponsoredAccess[], givers: ReadonlyMap<string, Giver>): EventAttendeeEntry[] {
  const tickets = ticketRowsOf(rows);
  return entries.map((entry) => {
    const row = tickets.get(`${eventId}:${entry.member_id}`);
    if (!row) return entry;
    return {
      ...entry,
      ticket_source: row.kind as TicketSource,
      ticket_giver: row.kind === "gifted" && row.giverMemberId ? (givers.get(row.giverMemberId) ?? null) : null,
      ticket_from_event: null,
      ticket_in_exchange_for: row.inExchangeFor,
    };
  });
}

/** An event's attendees as the roster and the Kajabi matching read them: comped and gifted from `sponsored_access`, with the giver's names. */
export async function attendeesWithSponsoredTickets(repos: Pick<Repos, "events" | "members" | "sponsoredAccess">, eventId: string): Promise<EventAttendeeEntry[]> {
  const [entries, rows] = await Promise.all([repos.events.attendeesOf(eventId), repos.sponsoredAccess.ofEvent(eventId)]);
  const giverIds = [...new Set(rows.flatMap((r) => (r.kind === "gifted" && r.giverMemberId ? [r.giverMemberId] : [])))];
  const members = giverIds.length > 0 ? await repos.members.byIds(giverIds) : [];
  const givers = new Map(members.map((m) => [m.id, { id: m.id, name: m.name, display_name: m.displayName }]));
  return overlayTickets(entries, eventId, rows, givers);
}

const isUser = (id: string | null) => !!id && id !== "service-role" && id !== "cron";

/**
 * Records how an attendee got in (the ticket routes). Comped and gifted are written to `sponsored_access` (a row for this
 * member and event, made or updated); transferred and an empty source stay on the attendee row, and choosing either
 * removes the member's comped or gifted row. The note stays on the attendee row. The refusals are the ones `setAttendeeTicket` gives, so the routes answer the same.
 * `actorId` is the person making the change (null for the service role), stored as the row's `created_by` when it is new.
 */
export async function setAttendeeTicketSource(repos: Repos, eventId: string, memberId: string, ticket: TicketInput, actorId: string | null): Promise<SetTicketResult> {
  const [records, rows] = await Promise.all([repos.events.ticketRecords({ memberIds: [memberId] }), repos.sponsoredAccess.ofEvent(eventId)]);
  const attendee = records.find((r) => r.event_id === eventId && r.member_id === memberId);
  if (!attendee) return "not_attendee";
  const mine = rows.filter((r) => r.memberId === memberId && isTicketKind(r.kind));
  const row = mine[0] ?? null;

  const current: TicketSource | null = row ? (row.kind as TicketSource) : attendee.ticket_source;
  const source = ticket.source !== undefined ? ticket.source : current;
    if (ticket.giverId && ticket.giverId === memberId) return "self_gift";
  if (ticket.giverId && source !== "gifted") return "not_gifted";

  if (source !== "comped" && source !== "gifted") {
    // Transferred or nothing: the attendee row holds it, and a sponsored row for the member would say otherwise.
    if (ticket.source !== undefined) for (const r of mine) await repos.sponsoredAccess.remove(r.id);
    const recorded: AttendeeTicketInput = { ...(ticket.note !== undefined && { note: ticket.note }), ...(ticket.fromEventId !== undefined && { fromEventId: ticket.fromEventId }) };
    if (ticket.source === null || ticket.source === "transferred") recorded.source = ticket.source;
    return repos.events.setAttendeeTicket(eventId, memberId, recorded);
  }

  const giver = source === "gifted" ? (ticket.giverId !== undefined ? ticket.giverId : (row?.giverMemberId ?? null)) : null;
  // A gifted ticket needs a giver: checked here, not by a CHECK, because the link is ON DELETE SET NULL. Only a request
  // that touches the source or the giver is held to it, so a note edit on an older gifted row without one still saves.
  if (source === "gifted" && (ticket.source !== undefined || ticket.giverId !== undefined) && !giver) return "giver_required";
  const refusal = originRefusal(eventId, ticket, source, attendee.ticket_from_event_id);
  if (refusal) return refusal;
  if (giver && giver !== (row?.giverMemberId ?? null) && (await repos.members.byIds([giver])).length === 0) return "unknown_giver";

  const note = ticket.note !== undefined ? ticket.note : (row?.note ?? null);
  const inExchangeFor = ticket.inExchangeFor !== undefined ? ticket.inExchangeFor : (row?.inExchangeFor ?? null);
  const input: SponsoredAccessInput = {
    covers: "event",
    startsOn: null,
    endsOn: null,
    kajabiPurchaseId: row?.kajabiPurchaseId ?? null,
    eventId,
    kind: source,
    giverMemberId: giver,
    inExchangeFor,
    note,
  };
  if (row) {
    if (row.kind !== source || row.giverMemberId !== giver || row.note !== note || row.inExchangeFor !== inExchangeFor) await repos.sponsoredAccess.update(row.id, input);
  } else await repos.sponsoredAccess.add(memberId, input, isUser(actorId) ? actorId : null);

  // The attendee row does not hold the source: a new source replaces whatever it held (a transfer and its origin too).
  // The note stays on the attendee row.
  if (ticket.source !== undefined) await repos.events.setAttendeeTicket(eventId, memberId, { source: null, ...(ticket.note !== undefined && { note: ticket.note }) });
  else if (ticket.note !== undefined) await repos.events.setAttendeeTicket(eventId, memberId, { note: ticket.note });
  return "set";
}
