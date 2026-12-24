/**
 * Pinning a Zoom meeting link to a prickle (`zoom_meeting_pins`, docs/architecture/ZOOM_ACCOUNTS.md).
 *
 * Attendance processing matches a Zoom meeting to prickles by time overlap. A pin is staff saying which link belongs to
 * which prickle, so two rooms running at the same time stop counting as attendance at each other's prickles:
 *
 *  - a meeting whose Zoom meeting id is pinned attaches only to the prickles it is pinned to;
 *  - a prickle with any pin attaches only to meetings pinned to it;
 *  - everything else matches by time, exactly as before.
 *
 * Pure functions, so the attendance route and its tests share one rule.
 */

/** Zoom's meeting ids are 9 to 11 digits today; the database accepts 6 to 15. */
const MEETING_ID = /^[0-9]{6,15}$/;
/** The part of a Zoom link that holds the meeting id: /j/<id>, /s/<id>, /w/<id>, /wc/join/<id> and /wc/<id>/join. */
const LINK_ID = /\/(?:j|s|w|wc\/join|wc)\/(\d{6,15})(?=[/?#]|$)/;

/**
 * The meeting id (digits only) from what staff paste: a Zoom link ("https://us06web.zoom.us/j/87101234567?pwd=..."), or the id as
 * Zoom shows it ("871 0123 4567", "871-0123-4567") or a number. Null when it holds no meeting id (a personal "/my/name" link,
 * a name, too few digits). The link's password is never kept.
 */
export function normalizeZoomMeetingId(input: string | number | null | undefined): string | null {
  if (input === null || input === undefined) return null;
  const text = String(input).trim();
  if (!text) return null;
  const fromLink = LINK_ID.exec(text);
  if (fromLink) return fromLink[1];
  const digits = text.replace(/[\s-]/g, "");
  return MEETING_ID.test(digits) ? digits : null;
}

/** One pin as the matcher reads it. */
export interface ZoomMeetingPinRef {
  zoomMeetingId: string;
  prickleId: string;
}

export interface ZoomPinIndex {
  /** Zoom meeting id -> the prickles it is pinned to. */
  byMeeting: Map<string, Set<string>>;
  /** The prickles that have at least one pin. */
  pinnedPrickles: Set<string>;
}

export function buildZoomPinIndex(pins: readonly ZoomMeetingPinRef[]): ZoomPinIndex {
  const byMeeting = new Map<string, Set<string>>();
  const pinnedPrickles = new Set<string>();
  for (const pin of pins) {
    const id = normalizeZoomMeetingId(pin.zoomMeetingId);
    if (!id) continue;
    const prickles = byMeeting.get(id) ?? new Set<string>();
    prickles.add(pin.prickleId);
    byMeeting.set(id, prickles);
    pinnedPrickles.add(pin.prickleId);
  }
  return { byMeeting, pinnedPrickles };
}

/**
 * Of the prickles that overlap a meeting in time, the ones it may attach to. A pinned meeting keeps only its own prickles (none of
 * them overlapping means it attaches to none, and its time is handled like any meeting with no prickle); an unpinned meeting
 * leaves out the prickles that are pinned to other meetings.
 */
export function pricklesForMeeting<T extends { id: string }>(meetingId: string | number | null | undefined, overlapping: readonly T[], index: ZoomPinIndex): T[] {
  const id = normalizeZoomMeetingId(meetingId);
  const pinnedTo = id ? index.byMeeting.get(id) : undefined;
  if (pinnedTo) return overlapping.filter((p) => pinnedTo.has(p.id));
  return overlapping.filter((p) => !index.pinnedPrickles.has(p.id));
}

/** A meeting id as Zoom shows it: "87101234567" becomes "871 0123 4567". */
export function formatZoomMeetingId(id: string): string {
  if (id.length < 9) return id;
  return `${id.slice(0, 3)} ${id.slice(3, id.length - 4)} ${id.slice(-4)}`;
}
