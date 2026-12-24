import type { Repos } from "@/lib/data/repos";
import { getMemberDisplayName } from "@/lib/member-display-name";
import { purchasersOfEvent } from "@/lib/kajabi-event-matching";

type ZoomRepos = Pick<Repos, "aliases" | "attendance" | "billing" | "events" | "members" | "sponsoredAccess">;

/**
 * Time in the Zoom room under which someone is left out of the list (noise: a wrong link, a join
 * and a straight leave). Stated on the admin event page, which reads it from the response.
 */
export const MIN_ZOOM_MINUTES = 5;

/** A member who was in the event's Zoom room and is not on its roster. */
export interface ZoomAttendee {
  member_id: string;
  member_name: string;
  /** Their legal name when it differs from the name shown. */
  member_real_name: string | null;
  member_status: string;
  /** Whole minutes in the room, all their joins together. */
  minutes: number;
  /** Their first join (ISO). */
  first_join: string;
  /** They hold an active purchase of the event's linked offers or Stripe products (the same rule as the roster's "Purchased"). */
  bought_ticket: boolean;
  /** They host the event's prickle: listed, but not chosen by default. */
  is_host: boolean;
}

export interface EventZoomAttendance {
  /** Anyone at all was recorded in the Zoom room (even if all are on the roster already); false hides the section. */
  hasZoomAttendance: boolean;
  minMinutes: number;
  attendees: ZoomAttendee[];
  /** Members left out for being in the room under `minMinutes`. */
  briefly: number;
}

/**
 * Who attended the event's prickle on Zoom and is not an attendee of the event yet. Read-only:
 * nothing is added; the admin page adds the ones staff pick through the attendees route.
 */
export async function findZoomAttendeesForEvent(repos: ZoomRepos, eventId: string): Promise<EventZoomAttendance> {
  const event = await repos.events.byId(eventId);
  const presence = event ? await repos.attendance.presenceOf(event.prickle_id) : [];
  if (!event || presence.length === 0) return { hasZoomAttendance: false, minMinutes: MIN_ZOOM_MINUTES, attendees: [], briefly: 0 };

  const [roster, buyers] = await Promise.all([repos.events.attendeesOf(eventId), purchasersOfEvent(repos, eventId)]);
  const onRoster = new Set(roster.map((a) => a.member_id));
  const todo = presence.filter((p) => !onRoster.has(p.memberId));
  const present = todo.filter((p) => p.seconds >= MIN_ZOOM_MINUTES * 60);
  const members = present.length > 0 ? await repos.members.byIds(present.map((p) => p.memberId)) : [];
  const memberById = new Map(members.map((m) => [m.id, m]));

  const attendees = present.flatMap((p): ZoomAttendee[] => {
    const member = memberById.get(p.memberId);
    if (!member) return [];
    const display = getMemberDisplayName({ name: member.name, display_name: member.displayName });
    return [
      {
        member_id: member.id,
        member_name: display,
        member_real_name: display !== member.name ? member.name : null,
        member_status: member.status,
        minutes: Math.floor(p.seconds / 60),
        first_join: p.firstJoin,
        bought_ticket: buyers.has(member.id),
        is_host: event.host_id === member.id,
      },
    ];
  });
  attendees.sort((a, b) => a.member_name.localeCompare(b.member_name));
  return { hasZoomAttendance: true, minMinutes: MIN_ZOOM_MINUTES, attendees, briefly: todo.length - present.length };
}
