import { cookies } from 'next/headers'
import { cache } from 'react'
import { createRepos } from '@/lib/data/repos'
import { createClient } from '@/lib/supabase/server'
import type { AuthUser } from '@/lib/auth'
import { getMemberDisplayName } from '@/lib/member-display-name'
import { SUDO_COOKIE_NAME, parseSudoCookie } from '@/lib/sudo-cookie'
import { createServiceRoleClient } from '@/lib/supabase/service'
import { isCourseOnly } from '@/lib/course-only'
import { clock } from '@/lib/clock'

export interface EffectiveIdentity {
  memberId: string
  memberName: string
  /** What the community sees: their chosen display name, else memberName. */
  memberDisplayName?: string
  memberEmail: string
  isSudo: boolean
  /**
   * Not an active member, but has a course open to them (`src/lib/course-only.ts`). Such a person may open courses, their profile and
   * Settings only, so `getEffectiveIdentity` does not return them unless the caller says it serves them (`allowCourseOnly`).
   */
  courseOnly?: boolean
}

export { signSudoCookie, parseSudoCookie } from '@/lib/sudo-cookie'

/**
 * Resolve the member a request should act as: the sudo'd member when an admin
 * has sudo active, otherwise the real user's own member record.
 *
 * Takes only the id/email slice of the auth user, so both a full Supabase
 * `User` and `getCurrentUser()`'s verified-claims user work. Memoized per
 * render (keyed on primitives, so any object carrying the same id/email hits
 * the cache), which lets a layout and its page both call this without
 * repeating the user_profiles/members lookups. Outside a render (server
 * actions, route handlers) React's cache() is a pass-through.
 */
export async function getEffectiveIdentity(
  realUser: AuthUser,
  options: { allowCourseOnly?: boolean } = {},
): Promise<EffectiveIdentity | null> {
  const identity = await resolveEffectiveIdentity(realUser.id, realUser.email ?? null)
  // Fail closed: a course-only person (src/lib/course-only.ts) is "no member" to every page, action and route that has not said it
  // serves them, so a new feature is closed to them until someone opens it on purpose. The member layout, courses, settings and
  // their own profile pass `allowCourseOnly`. Sudo works the same: an admin viewing as a course-only member sees what they see.
  if (identity?.courseOnly && !options.allowCourseOnly) return null
  return identity
}

/** Whether this member is course-only right now: not active, not staff, with a course open to them. One read, and only for a member who is not active. */
async function courseOnlyFlag(member: { id: string; status: string; staffRole: string | null }): Promise<boolean> {
  if (member.status === 'active' || member.staffRole) return false
  try {
    const windows = await createRepos(createServiceRoleClient()).courseProgress.memberAccess(member.id)
    return isCourseOnly(member, windows, new Date(clock.now()))
  } catch (error) {
    // Unreadable access leaves them as they were: not a member (their login is closed unless a course opened it).
    console.error('Could not read course access for the identity:', error instanceof Error ? error.message : error)
    return false
  }
}

const resolveEffectiveIdentity = cache(async (
  realUserId: string,
  realUserEmail: string | null,
): Promise<EffectiveIdentity | null> => {
  const supabase = await createClient()
  const cookieStore = await cookies()
  const sudoCookieValue = cookieStore.get(SUDO_COOKIE_NAME)?.value

  if (sudoCookieValue) {
    const parsed = parseSudoCookie(sudoCookieValue)
    if (parsed && parsed.adminId === realUserId) {
      if (await createRepos(supabase).profiles.isAdmin(realUserId)) {
        const member = await createRepos(supabase).members.byId(parsed.memberId)

        if (member) {
          return {
            memberId: member.id,
            memberName: member.name,
            memberDisplayName: getMemberDisplayName({ name: member.name, display_name: member.displayName }),
            memberEmail: member.email,
            isSudo: true,
            ...(await courseOnlyFlag(member) ? { courseOnly: true } : {}),
          }
        }
      }
    }
    // Cookie present but invalid — fall through to real user
  }

  // user_id is the durable link (survives email changes on either side,
  // once established via invite or the admin Member picker) — same
  // precedence as current_member_id() in
  // supabase/migrations/20260831180000_add_alias_self_service.sql, which
  // backs alias-management RLS. Email is only a fallback for accounts that
  // predate that link being set.
  const members = createRepos(supabase).members
  const member =
    (await members.byUserId(realUserId)) ?? (realUserEmail ? await members.byEmail(realUserEmail) : null)

  if (!member) return null

  return {
    memberId: member.id,
    memberName: member.name,
    memberDisplayName: getMemberDisplayName({ name: member.name, display_name: member.displayName }),
    memberEmail: member.email,
    isSudo: false,
    ...(await courseOnlyFlag(member) ? { courseOnly: true } : {}),
  }
})
