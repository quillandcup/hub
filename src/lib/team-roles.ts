import { recomputeMemberStatus } from "@/lib/member-status";
import type { Repos } from "@/lib/data/repos";
import { primaryRole, STAFF_ROLES, type StaffRole } from "@/lib/permissions";

/**
 * Who is on the team. A person is on the team when they have a row in the `staff` roster OR hold a staff login role
 * (admin, assistant, community manager, conversion specialist: `user_roles`). Giving someone a login role on the Users
 * page is enough; no roster row is needed. Team members are always active and left out of member counts, which is what
 * `members.staff_role` being set means to every reader of it.
 *
 * `members.staff_role` is DERIVED, never typed in: the primary login role (STAFF_ROLES order) in lower-case words
 * ("conversion specialist", so "Team role: conversion specialist" reads well). A person with a roster row but no login
 * role (a hire date and nothing else) is still on the team and gets `TEAM_ONLY_ROLE`. The roster row's own `role`
 * column (owner, staff, contractor) is not read by anything: it duplicated `user_roles` (`docs/TODO.md`, "Drop staff.role").
 */

/** The team role of someone on the roster who holds no login role. */
export const TEAM_ONLY_ROLE = "team member";

/** How a login role reads as a team role: lower-case words, like the roster's own values. */
export function teamRoleLabel(role: StaffRole): string {
  return role.replaceAll("_", " ");
}

/** The team role the login roles give (their primary one), or null when they hold none. */
export function loginTeamRole(roles: Iterable<string | null | undefined>): string | null {
  const primary = primaryRole([...roles]);
  return primary ? teamRoleLabel(primary) : null;
}

/** `members.staff_role` for a person: what their login roles give; "team member" when they are only on the roster; null when they are not on the team. */
export function teamRoleOf(onRoster: boolean, loginRoles: Iterable<string | null | undefined>): string | null {
  return loginTeamRole(loginRoles) ?? (onRoster ? TEAM_ONLY_ROLE : null);
}

/** A person on the team through a login role: the team role, and the name to give them when they have no member yet. */
export type LoginTeamEntry = { role: string; name: string };

type LoginTeamInput = {
  /** The members as last stored: the account each signs in as, and their email. */
  members: readonly { id: string; email: string; name?: string | null; userId: string | null }[];
  /** Every account's profile (its email), and the staff roles each account holds. */
  profiles: readonly { id: string; email: string }[];
  rolesByUser: ReadonlyMap<string, readonly StaffRole[]>;
  /** The email a member will have after this run (see `buildMembersRunAliasMap`); the stored one when absent. */
  runEmailByMemberId?: ReadonlyMap<string, string>;
  /** Canonical email for an address, through the email aliases. */
  resolveEmail: (email: string) => string;
};

const rank = (label: string) => STAFF_ROLES.findIndex((r) => teamRoleLabel(r) === label);

/**
 * The people on the team through a login role, by canonical email, for the members reprocess. A role is matched to a
 * member by the member's account (`members.user_id`), else by the account's email through the aliases. An account with a
 * role and no member is returned too (keyed by its profile email) so the run can create one.
 */
export function loginTeamByEmail(input: LoginTeamInput): Map<string, LoginTeamEntry> {
  const out = new Map<string, LoginTeamEntry>();
  const memberByUser = new Map(input.members.filter((m) => m.userId).map((m) => [m.userId as string, m]));
  for (const profile of input.profiles) {
    const role = loginTeamRole(input.rolesByUser.get(profile.id) ?? []);
    if (!role) continue;
    const member = memberByUser.get(profile.id);
    const email = input.resolveEmail((member ? (input.runEmailByMemberId?.get(member.id) ?? member.email) : profile.email).toLowerCase());
    if (!email) continue;
    const existing = out.get(email);
    // Two accounts for one person: the higher role wins.
    if (existing && rank(existing.role) <= rank(role)) continue;
    out.set(email, { role, name: member?.name || profile.email.split("@")[0] });
  }
  return out;
}

type SyncRepos = Pick<Repos, "aliases" | "billing" | "kajabiCourses" | "memberStatus" | "members" | "programs" | "sponsoredAccess" | "profiles" | "staff">;

/**
 * Brings one member's team role and status in line with what they hold now, without waiting for the reprocess: call it
 * after a login role is granted or revoked, or an account is linked to or unlinked from a member. It writes the same
 * `staff_role` the reprocess does (so the two agree) and then recomputes the status: "active" for the team, the
 * member's real one once they leave it. Returns the team role (null: not on the team), or undefined when there is no such member.
 */
export async function syncTeamRole(repos: SyncRepos, memberId: string): Promise<string | null | undefined> {
  const member = await repos.members.byId(memberId);
  if (!member) return undefined;
  const [roles, staffRows] = await Promise.all([member.userId ? repos.profiles.rolesOf(member.userId) : Promise.resolve([]), repos.staff.all()]);
  const email = member.email.toLowerCase();
  const row = staffRows.find((s) => s.member_id === member.id) ?? staffRows.find((s) => s.email.toLowerCase() === email);
  const role = teamRoleOf(!!row, roles);
  if ((member.staffRole ?? null) !== role) await repos.members.setStaffRole(member.id, role);
  await recomputeMemberStatus(repos, member.id);
  return role;
}
