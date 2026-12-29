import type { AuthUser, AuthUserRepository } from "@/lib/data/auth-users";
import type { MemberRepository } from "@/lib/data/members";
import type { ProfileRepository } from "@/lib/data/profiles";
import type { CourseProgressRepository } from "@/lib/data/course-progress";
import { hasLiveCourseAccess, type AccessWindow } from "@/lib/course-only";

/**
 * Creating Supabase Auth users ahead of launch, without sending any email. Signups are disabled,
 * so a user has to exist in auth.users before a magic link works. `createUser` with
 * `email_confirm: true` sends nothing (unlike `inviteUserByEmail`). New users are created banned,
 * so nobody can sign in until `releaseAuthUsers` clears the ban of the active ones.
 */

/** Active members are banned for this long (about a year) until released. */
export const ACTIVE_HOLD_BAN = "8760h" as const;
/** Members on hiatus have no access: banned for about a hundred years, and the release step never touches them. */
export const HIATUS_BAN = "876000h" as const;

export type ProvisioningRepos = { members: MemberRepository; profiles: ProfileRepository; authUsers: AuthUserRepository; courseProgress: CourseProgressRepository };

export type ProvisionReport = {
  /** Members considered (active or on hiatus). */
  considered: number;
  created: number;
  /** Missing users not created because `limit` was reached; the next run creates them. */
  deferred: number;
  createdBanned: number;
  alreadyExisted: number;
  linked: number;
  /** Staff and admins: created without a ban. */
  unbannedStaff: number;
  skipped: number;
  failed: number;
  /** Ids only, never emails or names. */
  failedMemberIds: string[];
};

export type ReleaseReport = { considered: number; released: number; /** Still banned because `limit` was reached; the next run releases them. */ deferred: number; alreadyOpen: number; noAuthUser: number; failed: number; failedMemberIds: string[] };

const norm = (email: string | null | undefined) => (email ?? "").trim().toLowerCase();

async function loadContext(repos: ProvisioningRepos) {
  const [active, hiatus, users, adminIds] = await Promise.all([
    repos.members.list({ status: "active" }),
    repos.members.list({ status: "on_hiatus" }),
    repos.authUsers.all(),
    repos.profiles.adminIds(),
  ]);
  const byEmail = new Map<string, AuthUser>();
  const byId = new Map<string, AuthUser>();
  for (const u of users) {
    byId.set(u.id, u);
    if (norm(u.email)) byEmail.set(norm(u.email), u);
  }
  return { active, hiatus, byEmail, byId, adminIds: new Set(adminIds) };
}

/** Creates the missing auth users (banned) and links members to existing ones. Idempotent; sends no email. */
export async function provisionAuthUsers(repos: ProvisioningRepos, options: { apply: boolean; limit?: number }): Promise<ProvisionReport> {
  const { active, hiatus, byEmail, byId, adminIds } = await loadContext(repos);
  const report: ProvisionReport = { considered: 0, created: 0, deferred: 0, createdBanned: 0, alreadyExisted: 0, linked: 0, unbannedStaff: 0, skipped: 0, failed: 0, failedMemberIds: [] };
  const fail = (id: string) => {
    report.failed++;
    report.failedMemberIds.push(id);
  };

  for (const member of [...active, ...hiatus]) {
    report.considered++;
    const email = norm(member.email);
    const existing = (member.userId ? byId.get(member.userId) : undefined) ?? (email ? byByEmail(byEmail, email) : undefined);
    if (existing) {
      report.alreadyExisted++;
      if (!member.userId) {
        if (options.apply) {
          try {
            await repos.members.linkAuthUser(member.id, existing.id, { onlyIfUnlinked: true });
          } catch {
            fail(member.id);
            continue;
          }
        }
        report.linked++;
      }
      continue;
    }
    if (!email) {
      report.skipped++;
      continue;
    }
    if (options.limit !== undefined && report.created >= options.limit) {
      report.deferred++;
      continue;
    }
    const isStaff = member.staffRole !== null || (member.userId !== null && adminIds.has(member.userId));
    const ban = isStaff ? undefined : member.status === "on_hiatus" ? HIATUS_BAN : ACTIVE_HOLD_BAN;
    if (!options.apply) {
      report.created++;
      if (ban) report.createdBanned++;
      else report.unbannedStaff++;
      continue;
    }
    let user: AuthUser;
    try {
      user = await repos.authUsers.create({ email, banDuration: ban });
    } catch {
      fail(member.id);
      continue;
    }
    byEmail.set(email, user);
    byId.set(user.id, user);
    try {
      await repos.members.linkAuthUser(member.id, user.id, { onlyIfUnlinked: true });
      report.linked++;
    } catch {
      fail(member.id);
      continue;
    }
    report.created++;
    if (ban) report.createdBanned++;
    else report.unbannedStaff++;
  }
  return report;
}

function byByEmail(map: Map<string, AuthUser>, email: string) {
  return map.get(email);
}

/** Clears the ban of active members' auth users. Members on hiatus are never touched. Idempotent. */
export async function releaseAuthUsers(repos: ProvisioningRepos, options: { apply: boolean; limit?: number; now?: Date }): Promise<ReleaseReport> {
  const { active, byEmail, byId } = await loadContext(repos);
  const now = (options.now ?? new Date()).getTime();
  const report: ReleaseReport = { considered: 0, released: 0, deferred: 0, alreadyOpen: 0, noAuthUser: 0, failed: 0, failedMemberIds: [] };
  for (const member of active) {
    report.considered++;
    const email = norm(member.email);
    const user = (member.userId ? byId.get(member.userId) : undefined) ?? (email ? byEmail.get(email) : undefined);
    if (!user) {
      report.noAuthUser++;
      continue;
    }
    const banned = !!user.bannedUntil && new Date(user.bannedUntil).getTime() > now;
    if (!banned) {
      report.alreadyOpen++;
      continue;
    }
    if (options.limit !== undefined && report.released >= options.limit) {
      report.deferred++;
      continue;
    }
    if (options.apply) {
      try {
        await repos.authUsers.setBan(user.id, "none");
      } catch {
        report.failed++;
        report.failedMemberIds.push(member.id);
        continue;
      }
    }
    report.released++;
  }
  return report;
}

export type AccessSyncReport = {
  /** Members looked at (active or on hiatus). */
  considered: number;
  /** Hiatus members whose login is now banned for good. */
  banned: number;
  /** Active members whose ban was lifted. */
  released: number;
  /** Logins created (hiatus ones banned, returning ones open). */
  created: number;
  /** Staff and admins, never touched. */
  staff: number;
  /** Members who are not active but have a course open to them, so their login is kept open (`src/lib/course-only.ts`). */
  courseOnly: number;
  /** Active members with no login, left alone (staff invite them). */
  noAuthUser: number;
  alreadyRight: number;
  failed: number;
  /** Ids only, never emails or names. */
  failedMemberIds: string[];
};

/** A hiatus ban counts as in place while it still has more than half of `HIATUS_BAN` to run; the launch hold of a year does not. */
const HIATUS_BAN_MIN_MS = (Number.parseInt(HIATUS_BAN, 10) / 2) * 3_600_000;

/**
 * Keeps each member's sign-in in step with their status, as one rule: an active member's login is open, a member on hiatus has a
 * login that is banned for good, and a course-only member (not active, with a course open to them: `src/lib/course-only.ts`) has
 * an open login too, so they can use what they paid for. When their last course ends the next run bans them again (a cancelled
 * member or lead is banned only if they ever had a course, so logins never tied to one are left as they were). Creates the missing
 * login of a hiatus member (banned), and of an active or course-only member only when `createForActive` is set (staff invite active
 * members, so a sweep does not). Staff and admins are never touched. Idempotent; sends no email. Call it after a status changes
 * (`recomputeMemberStatus`) with `memberId`, and with no id as the sweep that repairs everything (`/api/process/members`,
 * `pnpm auth:precreate sync`). A course ending is in `course_access.ends_at`, so the run after that moment closes the login (the
 * nightly member reprocess, or any status recompute for that member).
 */
export async function syncAuthAccess(
  repos: ProvisioningRepos,
  options: { apply: boolean; memberId?: string; createForActive?: boolean; now?: Date }
): Promise<AccessSyncReport> {
  const now = (options.now ?? new Date()).getTime();
  const report: AccessSyncReport = { considered: 0, banned: 0, released: 0, created: 0, staff: 0, courseOnly: 0, noAuthUser: 0, alreadyRight: 0, failed: 0, failedMemberIds: [] };
  const [active, hiatus, cancelled, leads, adminIds, access] = await Promise.all([
    repos.members.list({ status: "active" }),
    repos.members.list({ status: "on_hiatus" }),
    repos.members.list({ status: "cancelled" }),
    repos.members.list({ status: "lead" }),
    repos.profiles.adminIds().then((ids) => new Set(ids)),
    repos.courseProgress.accessWindows(),
  ]);
  const windows = new Map<string, AccessWindow[]>();
  for (const row of access) windows.set(row.member_id, [...(windows.get(row.member_id) ?? []), row]);
  // A cancelled member or lead matters here only once a course has opened for them: while one is open they get a login, and when
  // the last has ended a login left open for it is closed. The rest are not managed (docs/TODO.md, "Access sync").
  const members = [...active, ...hiatus, ...cancelled.filter((m) => windows.has(m.id)), ...leads.filter((m) => windows.has(m.id))].filter(
    (m) => !options.memberId || m.id === options.memberId
  );
  if (members.length === 0) return report;

  // One page of accounts for a sweep; a single member is found by id, with the address as the fallback.
  const single = options.memberId !== undefined;
  const all = single && members[0].userId ? [] : await repos.authUsers.all();
  const byEmail = new Map(all.filter((u) => norm(u.email)).map((u) => [norm(u.email), u]));
  const find = async (m: (typeof members)[number]): Promise<AuthUser | undefined> => {
    if (m.userId) return (await repos.authUsers.byId(m.userId)) ?? undefined;
    return byEmail.get(norm(m.email));
  };

  for (const member of members) {
    report.considered++;
    if (member.staffRole !== null || (member.userId !== null && adminIds.has(member.userId))) {
      report.staff++;
      continue;
    }
    const courseOnly = member.status !== "active" && hasLiveCourseAccess(windows.get(member.id), new Date(now));
    if (courseOnly) report.courseOnly++;
    // Open for an active member and a course-only one; banned for good for a member on hiatus, or one whose course has ended.
    const hiatusNow = !(member.status === "active" || courseOnly);
    try {
      const user = await find(member);
      if (!user) {
        const email = norm(member.email);
        // Nobody is given a login just to ban it, except a member on hiatus (every one of them has one, banned).
        const wantsLogin = hiatusNow ? member.status === "on_hiatus" : !!options.createForActive;
        if (!email || !wantsLogin) {
          report.noAuthUser++;
          continue;
        }
        if (options.apply) {
          const created = await repos.authUsers.create({ email, ...(hiatusNow ? { banDuration: HIATUS_BAN } : {}) });
          await repos.members.linkAuthUser(member.id, created.id, { onlyIfUnlinked: true });
        }
        report.created++;
        continue;
      }
      const until = user.bannedUntil ? new Date(user.bannedUntil).getTime() : 0;
      const right = hiatusNow ? until - now > HIATUS_BAN_MIN_MS : until <= now;
      if (right) {
        report.alreadyRight++;
        if (!member.userId && options.apply) await repos.members.linkAuthUser(member.id, user.id, { onlyIfUnlinked: true });
        continue;
      }
      if (options.apply) await repos.authUsers.setBan(user.id, hiatusNow ? HIATUS_BAN : "none");
      if (hiatusNow) report.banned++;
      else report.released++;
      if (!member.userId && options.apply) await repos.members.linkAuthUser(member.id, user.id, { onlyIfUnlinked: true });
    } catch {
      report.failed++;
      report.failedMemberIds.push(member.id);
    }
  }
  return report;
}
