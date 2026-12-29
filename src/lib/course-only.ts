/**
 * Course-only: a person whose membership is over (cancelled, on hiatus, or never started) but who has paid for a course that is
 * still open to them. It is derived, never stored (docs/product/COURSES.md, "Course-only people"): `members.status` stays what it is, so billing,
 * retention and Hedgie Care still see them as not members, and this answers "what may they open in the Hub?". Pure, so the sign-in
 * sync (`src/lib/auth-provisioning.ts`), the identity (`src/lib/sudo.ts`) and the layout agree.
 */

/** The part of a `course_access` row that says when it runs. */
export interface AccessWindow {
  starts_at: string;
  ends_at: string | null;
}

/** Where a course-only person lands, and the page every other member page sends them to. */
export const COURSE_ONLY_HOME = "/courses";

/** Whether one of the windows is open at `now`: started, and not ended (no end date = lifetime). */
export function hasLiveCourseAccess(windows: readonly AccessWindow[] | undefined, now: Date): boolean {
  if (!windows) return false;
  const at = now.getTime();
  return windows.some((w) => new Date(w.starts_at).getTime() <= at && (w.ends_at === null || new Date(w.ends_at).getTime() > at));
}

/**
 * A member who is not active (cancelled, on hiatus, a lead) and has a course open to them. Staff are never course-only (they are
 * always active, and an admin keeps the whole Hub), and an active member is a member, whatever they have bought.
 */
export function isCourseOnly(
  member: { status: string; staffRole?: string | null },
  windows: readonly AccessWindow[] | undefined,
  now: Date
): boolean {
  if (member.staffRole) return false;
  if (member.status === "active") return false;
  return hasLiveCourseAccess(windows, now);
}

/** Pages a course-only person may open: courses, their own profile and settings, and the help and legal pages that explain the Hub. */
const ALLOWED_PREFIXES = ["/courses", "/settings", "/help", "/privacy", "/security", "/compliance"] as const;

/**
 * Whether a course-only person may open `path` (a pathname, with or without a query). Their own profile is the one member page
 * allowed, by id. Everything else is sent to `COURSE_ONLY_HOME`.
 */
export function courseOnlyMayOpen(path: string, ownMemberId: string): boolean {
  const pathname = path.split(/[?#]/, 1)[0].replace(/\/+$/, "") || "/";
  if (ALLOWED_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`))) return true;
  return pathname === `/members/${ownMemberId}`;
}
