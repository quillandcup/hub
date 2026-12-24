"use client";

import { useCallback, useEffect, useState } from "react";
import AttendeePaymentStatus from "./AttendeePaymentStatus";
import type { EventPaymentStatus } from "@/lib/event-payment-status";
import Link from "next/link";
import { track } from "@/lib/analytics/client";
import PhotoLightbox from "@/components/PhotoLightbox";
import MemberSearch from "@/components/MemberSearch";
import { IN_EXCHANGE_FOR_MAX } from "@/lib/sponsored-access";
import { TICKET_NOTE_MAX_LENGTH, TICKET_SOURCES, TICKET_SOURCE_LABELS, isTicketSource, type TicketSource } from "@/lib/event-tickets";
import EventKajabiTickets from "./EventKajabiTickets";
import EventDetailsCard, { type EventData, type EventForm, type EventOverrides } from "./EventDetailsCard";
import Tooltip from "@/components/Tooltip";

interface Photo {
  id: string;
  hidden_at: string | null;
}

interface Member {
  id: string;
  name: string;
  displayName?: string | null;
  email: string;
}

const NOTHING_OVERRIDDEN: EventOverrides = { title: false, description: false, guestSpeaker: false, location: false };

interface Attendee {
  id: string;
  memberId: string;
  memberName: string;
  memberRealName?: string;
  memberEmail: string;
  ticketSource: TicketSource | null;
  ticketNote: string | null;
  /** Who gave the ticket (a gifted attendee); null when not recorded. */
  ticketGiver?: { id: string; name: string } | null;
  /** The event the ticket was bought for (a transferred attendee); null when not recorded or that event is gone. */
  ticketFromEvent?: { id: string; title: string } | null;
  /** Holds an active purchase of the event's linked Kajabi offers (derived by the server). */
  purchasedInKajabi: boolean;
  /** Where they stand on what Stripe billed them for the linked products; null when nothing is known. */
  payment?: EventPaymentStatus | null;
  /** What a comped ticket was given in exchange for, from the sponsored access record; null when none. */
  ticketInExchangeFor?: string | null;
}

interface BadgeTypeLink {
  id: string;
  name: string;
  icon: string;
}

export default function EventDetailClient({ eventId }: { eventId: string }) {
  const [event, setEvent] = useState<EventData | null>(null);
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [badgeType, setBadgeType] = useState<BadgeTypeLink | null>(null);
  // The prickle the event stands on, and whether it is a Hub session (edited here) or a calendar prickle (edited on the prickle).
  const [prickleId, setPrickleId] = useState<string | null>(null);
  const [hubSession, setHubSession] = useState(false);
  // What was set by hand on a calendar-backed event (it follows the calendar for the rest).
  const [overridden, setOverridden] = useState<EventOverrides>(NOTHING_OVERRIDDEN);
  const [attendees, setAttendees] = useState<Attendee[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [changingVisibility, setChangingVisibility] = useState(false);

  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const [showHidden, setShowHidden] = useState(false);
  const [togglingId, setTogglingId] = useState<string | null>(null);

  const [allMembers, setAllMembers] = useState<Member[]>([]);
  const [addingMember, setAddingMember] = useState<Member | null>(null);
  const [addingAttendee, setAddingAttendee] = useState(false);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [addingTicketSource, setAddingTicketSource] = useState<TicketSource | "">("");
  const [addingTicketNote, setAddingTicketNote] = useState("");
  const [addingGiver, setAddingGiver] = useState<Member | null>(null);
  // The other events a ticket can be transferred from, and the one picked in the add form.
  const [otherEvents, setOtherEvents] = useState<{ id: string; title: string }[]>([]);
  const [addingFromEvent, setAddingFromEvent] = useState("");
  // The attendee whose dropdown was set to Transferred and who is waiting for the origin event: nothing is saved until one is picked.
  const [pendingTransferFor, setPendingTransferFor] = useState<string | null>(null);
  // The attendee whose dropdown was set to Gifted and who is waiting for a giver: nothing is saved until one is picked.
  const [pendingGiftFor, setPendingGiftFor] = useState<string | null>(null);
  // The attendee whose giver somebody tried to clear in the picker (it can't be: the server refuses a gifted ticket without one).
  const [giverClearTriedFor, setGiverClearTriedFor] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/members")
      .then((res) => res.json())
      .then((body) => setAllMembers(body.members || []))
      .catch(() => {});
  }, []);

  const fetchData = useCallback(async () => {
    try {
      // "Loading..." is for the first load only (the state starts true): a refresh after a save
      // must not replace the page, which would also drop the Kajabi tickets panel's state.
      const response = await fetch(`/api/admin/events/${eventId}`);
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "Failed to fetch event");
      setEvent(body.event);
      setPhotos(body.photos);
      setBadgeType(body.badgeType);
      setPrickleId(body.prickleId ?? null);
      setHubSession(!!body.hubSession);
      setOverridden(body.overridden ?? NOTHING_OVERRIDDEN);
      setAttendees(body.attendees);
      setOtherEvents(body.otherEvents ?? []);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [eventId]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);


  const handleAddAttendee = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!addingMember) return;
    setAddingAttendee(true);
    setError(null);
    try {
      const response = await fetch(`/api/admin/events/${eventId}/attendees`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          memberId: addingMember.id,
          ...(addingTicketSource && { ticketSource: addingTicketSource }),
          ...(addingTicketNote.trim() && { ticketNote: addingTicketNote }),
          ...(addingTicketSource === "gifted" && addingGiver && { ticketGiverId: addingGiver.id }),
          ...(addingTicketSource === "transferred" && addingFromEvent && { ticketFromEventId: addingFromEvent }),
        }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "Failed to add attendee");
      setAddingMember(null);
      setAddingTicketSource("");
      setAddingTicketNote("");
      setAddingGiver(null);
      setAddingFromEvent("");
      await fetchData();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setAddingAttendee(false);
    }
  };

  /** Saves the ticket fields it is given (the source, the note, or both); null clears one. */
  const saveTicket = async (memberId: string, ticket: { ticketSource?: TicketSource | null; ticketNote?: string | null; ticketInExchangeFor?: string | null; ticketGiverId?: string | null; ticketFromEventId?: string | null }) => {
    setError(null);
    try {
      const response = await fetch(`/api/admin/events/${eventId}/attendees/${memberId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(ticket),
      });
      if (!response.ok) {
        const body = await response.json();
        throw new Error(body.error || "Failed to update the ticket");
      }
      await fetchData();
    } catch (err: any) {
      setError(err.message);
    }
  };

  // "Not recorded" clears the note as well: it says how they got in, so it goes with the source.
  const handleTicketSource = (memberId: string, current: TicketSource | null, value: string) => {
    setGiverClearTriedFor(null);
    if (value === "gifted") {
      // A gifted ticket needs a giver, so the choice is saved together with it once the picker has one.
      setPendingGiftFor(memberId);
      setPendingTransferFor(null);
      return;
    }
    if (value === "transferred") {
      // Likewise a transferred ticket needs the event it came from.
      setPendingTransferFor(memberId);
      setPendingGiftFor(null);
      return;
    }
    setPendingGiftFor(null);
    setPendingTransferFor(null);
    // Back to what it already was: a cancel, nothing to save.
    if (value === (current ?? "") || (value === "purchased" && !current)) return;
    return saveTicket(memberId, isTicketSource(value) ? { ticketSource: value } : { ticketSource: null, ticketNote: null });
  };

  const handleRemoveAttendee = async (memberId: string) => {
    setRemovingId(memberId);
    setError(null);
    try {
      const response = await fetch(`/api/admin/events/${eventId}/attendees/${memberId}`, { method: "DELETE" });
      if (!response.ok) {
        const body = await response.json();
        throw new Error(body.error || "Failed to remove attendee");
      }
      await fetchData();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setRemovingId(null);
    }
  };

  /** Saves the card's form; returns an error message for the card to show, or null when it saved. */
  const saveEvent = async (form: EventForm): Promise<string | null> => {
    setError(null);
    try {
      const response = await fetch(`/api/admin/events/${eventId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(form),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "Failed to save event");
      setEvent(body.event);
      setOverridden(body.overridden ?? NOTHING_OVERRIDDEN);
      track("event_edited", { source: hubSession ? "hub" : "calendar", ok: true });
      return null;
    } catch (err: any) {
      track("event_edited", { source: hubSession ? "hub" : "calendar", ok: false });
      return err.message as string;
    }
  };

  const setHidden = async (hidden: boolean) => {
    setError(null);
    setChangingVisibility(true);
    try {
      const response = await fetch(`/api/admin/events/${eventId}/visibility`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ hidden }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "Failed to change whether the event is hidden");
      setEvent(body.event);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setChangingVisibility(false);
    }
  };

  const toggleHidden = async (photoId: string, hidden: boolean) => {
    setTogglingId(photoId);
    try {
      const response = await fetch(`/api/admin/events/${eventId}/photos/${photoId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ hidden }),
      });
      if (!response.ok) {
        const body = await response.json();
        throw new Error(body.error || "Failed to update photo");
      }
      await fetchData();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setTogglingId(null);
    }
  };

  if (loading) return <p className="text-slate-600 dark:text-slate-400">Loading...</p>;
  if (!event) return <p className="text-red-600">{error || "Not found"}</p>;

  const visiblePhotos = photos.filter((p) => !p.hidden_at);
  const hiddenPhotos = photos.filter((p) => p.hidden_at);
  const lightboxPhotos = [...visiblePhotos, ...hiddenPhotos].map((p) => ({
    id: p.id,
    src: `/api/events/${eventId}/photos/${p.id}?w=1600`,
  }));

  return (
    <div className="space-y-8">
      {error && (
        <div className="p-3 bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-800 rounded text-sm text-red-800 dark:text-red-300">
          {error}
        </div>
      )}

      <EventDetailsCard
        event={event}
        prickleId={prickleId ?? ""}
        hubSession={hubSession}
        members={allMembers}
        overridden={overridden}
        onSave={saveEvent}
        onToggleRemoved={() => setHidden(!event.deleted_at)}
        removing={changingVisibility}
        photos={visiblePhotos}
      />

      <EventKajabiTickets eventId={eventId} registration={event.registration} onAttendeesChanged={fetchData} />

      {/* Attendees */}
      <section className="bg-white dark:bg-slate-900 rounded-lg shadow p-6">
        <h2 className="text-lg font-semibold mb-1">Attendees ({attendees.length})</h2>
        {badgeType ? (
          <p className="text-sm text-slate-600 dark:text-slate-400 mb-4">
            Adding or removing an attendee here also grants or revokes the linked{" "}
            <strong>
              {badgeType.icon} {badgeType.name}
            </strong>{" "}
            badge automatically.
          </p>
        ) : (
          <p className="text-sm text-slate-600 dark:text-slate-400 mb-4">
            No badge is linked to this event yet -- attendance is just recorded here for now.
          </p>
        )}
        <p className="text-sm text-slate-600 dark:text-slate-400 mb-4">
          Comped and gifted tickets are recorded as sponsored access for this event, so they also show on the member&apos;s Transactions tab, where a partly paid ticket can be comped for the rest.
        </p>

        <form onSubmit={handleAddAttendee} className="flex flex-wrap items-start gap-2 mb-4">
          <div className="flex-1 min-w-[16rem] max-w-sm">
            <MemberSearch
              members={allMembers}
              selectedMemberId={addingMember?.id ?? null}
              onSelect={setAddingMember}
              placeholder="Search by name or email..."
            />
          </div>
          <select
            aria-label="How they got in"
            value={addingTicketSource}
            onChange={(e) => {
              setAddingTicketSource(e.target.value as TicketSource | "");
              if (e.target.value !== "gifted") setAddingGiver(null);
              if (e.target.value !== "transferred") setAddingFromEvent("");
            }}
            className="px-2 py-1.5 border border-gray-300 dark:border-slate-700 rounded text-sm bg-white dark:bg-slate-900"
          >
            <option value="">Ticket: not recorded</option>
            {TICKET_SOURCES.map((source) => (
              <option key={source} value={source}>
                {TICKET_SOURCE_LABELS[source]}
              </option>
            ))}
          </select>
          {addingTicketSource === "gifted" && (
            <div className="w-56">
              <MemberSearch
                members={allMembers.filter((m) => m.id !== addingMember?.id)}
                selectedMemberId={addingGiver?.id ?? null}
                onSelect={setAddingGiver}
                placeholder="Gifted by..."
              />
            </div>
          )}
          {addingTicketSource === "transferred" && (
            <select
              aria-label="Transferred from event"
              value={addingFromEvent}
              onChange={(e) => setAddingFromEvent(e.target.value)}
              className="px-2 py-1.5 border border-gray-300 dark:border-slate-700 rounded text-sm bg-white dark:bg-slate-900 w-56"
            >
              <option value="">Transferred from...</option>
              {otherEvents.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.title}
                </option>
              ))}
            </select>
          )}
          <input
            type="text"
            aria-label="Ticket note"
            value={addingTicketNote}
            onChange={(e) => setAddingTicketNote(e.target.value)}
            maxLength={TICKET_NOTE_MAX_LENGTH}
            placeholder="Note (who gifted it, why comped)"
            className="px-2 py-1.5 border border-gray-300 dark:border-slate-700 rounded text-sm bg-white dark:bg-slate-900 w-64"
          />
          <button
            type="submit"
            disabled={addingAttendee || !addingMember || (addingTicketSource === "gifted" && !addingGiver) || (addingTicketSource === "transferred" && !addingFromEvent)}
            className="px-3 py-1.5 bg-plum-600 text-white rounded hover:bg-plum-700 text-sm disabled:opacity-50"
          >
            {addingAttendee ? "Adding..." : "Add attendee"}
          </button>
          {addingTicketSource === "gifted" && !addingGiver && <p className="w-full text-xs text-slate-500 dark:text-slate-400">Pick who gave the ticket</p>}
          {addingTicketSource === "transferred" && !addingFromEvent && <p className="w-full text-xs text-slate-500 dark:text-slate-400">Pick the event the ticket was bought for</p>}
        </form>

        {attendees.length === 0 ? (
          <p className="text-gray-500">No attendees recorded yet.</p>
        ) : (
          <ul className="divide-y divide-gray-200 dark:divide-slate-800">
            {attendees.map((attendee) => (
              <li key={attendee.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 py-2">
                <span className="flex flex-col items-start gap-1">
                  <span>
                    <Link
                      href={`/admin/members/${attendee.memberId}`}
                      className="text-sm font-medium text-plum-600 dark:text-plum-400 hover:underline"
                    >
                      {attendee.memberName}
                    </Link>
                    {attendee.memberRealName && (
                      <span className="ml-2 text-xs text-slate-500 dark:text-slate-400">{attendee.memberRealName}</span>
                    )}
                  </span>
                  {attendee.payment && <AttendeePaymentStatus payment={attendee.payment} />}
                </span>
                <span className="ml-auto flex flex-wrap items-center justify-end gap-x-3 gap-y-2">
                {(attendee.ticketSource === "gifted" || pendingGiftFor === attendee.memberId) && (
                  <div className="w-56 max-w-full" aria-label={`Gifted by, ${attendee.memberName}`}>
                    {pendingGiftFor === attendee.memberId ? (
                      <p className="text-xs text-amber-700 dark:text-amber-400 mb-1">Who gave this ticket? Pick them to save it as gifted.</p>
                    ) : (
                      !attendee.ticketGiver && (
                        <p className="text-xs text-amber-700 dark:text-amber-400 mb-1">
                          No giver on record: the member who gave this ticket may have been deleted or merged. Pick who gave it.
                        </p>
                      )
                    )}
                    {giverClearTriedFor === attendee.memberId && (
                      <p className="text-xs text-amber-700 dark:text-amber-400 mb-1">
                        A gifted ticket needs a giver. To remove it, change the source above (Comped or Not recorded).
                      </p>
                    )}
                    <MemberSearch
                      members={allMembers.filter((m) => m.id !== attendee.memberId)}
                      selectedMemberId={attendee.ticketGiver?.id ?? null}
                      selectedMemberName={attendee.ticketGiver?.name}
                      onSelect={(m) => {
                        // Clearing is refused: a gifted ticket always has a giver. Say why instead of doing nothing.
                        if (!m) {
                          setGiverClearTriedFor(attendee.memberId);
                          return;
                        }
                        setGiverClearTriedFor(null);
                        const becomingGifted = pendingGiftFor === attendee.memberId;
                        setPendingGiftFor(null);
                        return saveTicket(attendee.memberId, becomingGifted ? { ticketSource: "gifted", ticketGiverId: m.id } : { ticketGiverId: m.id });
                      }}
                      placeholder="Gifted by..."
                    />
                  </div>
                )}
                {(attendee.ticketSource === "transferred" || pendingTransferFor === attendee.memberId) && (
                  <div className="flex flex-col gap-1 @pair:flex-row @pair:items-center @pair:gap-2">
                    {pendingTransferFor === attendee.memberId ? (
                      <p className="text-xs text-amber-700 dark:text-amber-400">Which event was this ticket bought for? Pick it to save it as transferred.</p>
                    ) : attendee.ticketFromEvent ? (
                      <p className="text-xs text-slate-500 dark:text-slate-400 shrink-0">Transferred from</p>
                    ) : (
                      <p className="text-xs text-amber-700 dark:text-amber-400">No origin on record: the event it came from may have been deleted. Pick it.</p>
                    )}
                    <select
                      aria-label={`Transferred from, ${attendee.memberName}`}
                      value={pendingTransferFor === attendee.memberId ? "" : (attendee.ticketFromEvent?.id ?? "")}
                      onChange={(e) => {
                        // An empty choice is refused by the server (a transferred ticket always has an origin): nothing to save.
                        if (!e.target.value) return;
                        const becoming = pendingTransferFor === attendee.memberId;
                        setPendingTransferFor(null);
                        return saveTicket(attendee.memberId, becoming ? { ticketSource: "transferred", ticketFromEventId: e.target.value } : { ticketFromEventId: e.target.value });
                      }}
                      className="px-1 py-0.5 border border-gray-300 dark:border-slate-700 rounded text-xs bg-white dark:bg-slate-900 w-56 max-w-full"
                    >
                      <option value="">Transferred from...</option>
                      {otherEvents.map((o) => (
                        <option key={o.id} value={o.id}>
                          {o.title}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
                {(attendee.ticketSource === "comped" || attendee.ticketSource === "gifted") && (
                  <input
                    key={`${attendee.id}:exchange:${attendee.ticketInExchangeFor ?? ""}`}
                    type="text"
                    aria-label={`In exchange for, ${attendee.memberName}`}
                    defaultValue={attendee.ticketInExchangeFor ?? ""}
                    maxLength={IN_EXCHANGE_FOR_MAX}
                    placeholder="In exchange for (a trade, a favor)"
                    onBlur={(e) => {
                      if (e.target.value.trim() !== (attendee.ticketInExchangeFor ?? "")) saveTicket(attendee.memberId, { ticketInExchangeFor: e.target.value });
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") e.currentTarget.blur();
                    }}
                    className="px-1 py-0.5 border border-gray-300 dark:border-slate-700 rounded text-xs bg-white dark:bg-slate-900 w-56 max-w-full"
                  />
                )}
                {attendee.ticketSource && (
                  <input
                    key={`${attendee.id}:${attendee.ticketNote ?? ""}`}
                    type="text"
                    aria-label={`Ticket note for ${attendee.memberName}`}
                    defaultValue={attendee.ticketNote ?? ""}
                    maxLength={TICKET_NOTE_MAX_LENGTH}
                    placeholder="Note (who gave it, why)"
                    onBlur={(e) => {
                      if (e.target.value.trim() !== (attendee.ticketNote ?? "")) saveTicket(attendee.memberId, { ticketNote: e.target.value });
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") e.currentTarget.blur();
                    }}
                    className="px-1 py-0.5 border border-gray-300 dark:border-slate-700 rounded text-xs bg-white dark:bg-slate-900 w-56 max-w-full"
                  />
                )}
                <Tooltip content={attendee.purchasedInKajabi ? "Bought in Kajabi" : undefined}>
                  <select
                    aria-label={`How ${attendee.memberName} got in`}
                    value={pendingGiftFor === attendee.memberId ? "gifted" : pendingTransferFor === attendee.memberId ? "transferred" : (attendee.ticketSource ?? (attendee.purchasedInKajabi ? "purchased" : ""))}
                    onChange={(e) => handleTicketSource(attendee.memberId, attendee.ticketSource, e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Escape") {
                        setPendingGiftFor(null);
                        setPendingTransferFor(null);
                      }
                    }}
                    className="px-1 py-0.5 border border-gray-300 dark:border-slate-700 rounded text-xs bg-white dark:bg-slate-900 w-28"
                  >
                    {/* Purchased is derived from Kajabi, never stored: picking it clears a source recorded by hand. */}
                    {attendee.purchasedInKajabi ? <option value="purchased">Purchased</option> : <option value="">Not recorded</option>}
                    {TICKET_SOURCES.map((source) => (
                      <option key={source} value={source}>
                        {TICKET_SOURCE_LABELS[source]}
                      </option>
                    ))}
                  </select>
                </Tooltip>
                <button
                  onClick={() => handleRemoveAttendee(attendee.memberId)}
                  disabled={removingId === attendee.memberId}
                  className="w-16 text-right text-xs text-red-600 dark:text-red-400 hover:underline disabled:opacity-50"
                >
                  {removingId === attendee.memberId ? "Removing..." : "Remove"}
                </button>
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Photos */}
      <section className="bg-white dark:bg-slate-900 rounded-lg shadow p-6">
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-lg font-semibold">Photos ({visiblePhotos.length})</h2>
          <a
            href={`/api/oauth/google/start?eventId=${eventId}`}
            className="px-4 py-2 bg-plum-600 text-white rounded hover:bg-plum-700 text-sm"
          >
            Import Photos from Google Photos
          </a>
        </div>

        {visiblePhotos.length === 0 ? (
          <p className="text-gray-500">No photos imported yet.</p>
        ) : (
          <div className="@container">
            <div className="grid grid-cols-2 @pair:grid-cols-4 @cards:grid-cols-6 gap-2">
            {visiblePhotos.map((photo, i) => (
              <div key={photo.id} className="relative group aspect-square">
                <button onClick={() => setLightboxIndex(i)} className="w-full h-full">
                  {/* eslint-disable-next-line @next/next/no-img-element -- served via the private event-photos proxy route */}
                  <img
                    src={`/api/events/${eventId}/photos/${photo.id}?w=480`}
                    alt=""
                    className="w-full h-full object-cover rounded"
                  />
                </button>
                <button
                  onClick={() => toggleHidden(photo.id, true)}
                  disabled={togglingId === photo.id}
                  className="absolute top-1 right-1 opacity-0 group-hover:opacity-100 transition-opacity px-1.5 py-0.5 bg-black/60 text-white text-xs rounded disabled:opacity-50"
                >
                  Hide
                </button>
              </div>
            ))}
          </div>
          </div>
        )}

        {hiddenPhotos.length > 0 && (
          <div className="mt-6">
            <button
              onClick={() => setShowHidden(!showHidden)}
              className="text-sm text-gray-600 dark:text-gray-400 hover:underline"
            >
              {showHidden ? "▾" : "▸"} Hidden photos ({hiddenPhotos.length})
            </button>
            {showHidden && (
              <div className="@container">
                <div className="grid grid-cols-2 @pair:grid-cols-4 @cards:grid-cols-6 gap-2 mt-3">
                {hiddenPhotos.map((photo, i) => (
                  <div key={photo.id} className="relative group aspect-square">
                    <button onClick={() => setLightboxIndex(visiblePhotos.length + i)} className="w-full h-full">
                      {/* eslint-disable-next-line @next/next/no-img-element -- served via the private event-photos proxy route */}
                      <img
                        src={`/api/events/${eventId}/photos/${photo.id}?w=480`}
                        alt=""
                        className="w-full h-full object-cover rounded opacity-50"
                      />
                    </button>
                    <button
                      onClick={() => toggleHidden(photo.id, false)}
                      disabled={togglingId === photo.id}
                      className="absolute top-1 right-1 opacity-0 group-hover:opacity-100 transition-opacity px-1.5 py-0.5 bg-black/60 text-white text-xs rounded disabled:opacity-50"
                    >
                      Unhide
                    </button>
                  </div>
                ))}
              </div>
              </div>
            )}
          </div>
        )}
      </section>

      <PhotoLightbox
        photos={lightboxPhotos}
        openIndex={lightboxIndex}
        onClose={() => setLightboxIndex(null)}
        onNavigate={setLightboxIndex}
      />
    </div>
  );
}
