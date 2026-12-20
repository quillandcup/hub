import { getAttendedPrickleCount, getMemberBadges } from "@/lib/badges";
import type { Repos } from "@/lib/data/repos";
import { getMemberDisplayName } from "@/lib/member-display-name";
import { computeWrapped, yearBounds, type WrappedYear } from "@/lib/wrapped";

type WrappedRepos = Pick<Repos, "attendance" | "awards" | "badges" | "books" | "members" | "mentorship" | "milestones" | "prickles" | "programs" | "writing">;

/** The first word of the member's display name, for "Your 2026, Ada". Falls back to a plain word when there is no name. */
export function greetingName(member: { name: string; displayName: string | null }): string {
  const shown = getMemberDisplayName({ name: member.name, display_name: member.displayName });
  return shown.trim().split(/\s+/)[0] || "friend";
}

/**
 * Reads what one member's year is made of, through the repositories (every read pages past 1000 rows), and works it out. Used for the
 * signed-in member's own year only: the caller passes the effective member id, so an admin's sudo shows that member's page.
 */
export async function loadWrapped(repos: WrappedRepos, memberId: string, year: number, now: Date): Promise<{ wrapped: WrappedYear; name: string } | null> {
  const member = await repos.members.byId(memberId);
  if (!member) return null;
  const { start, end } = yearBounds(year);
  // A day either side of the year, because the year's own limit is applied in `computeWrapped` on the join time, in Eastern.
  const dayMs = 24 * 60 * 60 * 1000;
  const since = new Date(start.getTime() - dayMs).toISOString();

  const [attendance, hostedPrickles, entries, activeProjects, pastProjects, milestones, awards, totalAttended] = await Promise.all([
    repos.attendance.forMemberWithPrickles(memberId, { prickleStartedSince: since }),
    repos.prickles.startingBetween({ from: start.toISOString(), to: end.toISOString(), hostId: memberId }),
    repos.writing.entries(memberId),
    repos.writing.projectSummaries(memberId),
    repos.writing.projectSummaries(memberId, { past: true }),
    repos.milestones.ofMember(memberId),
    repos.awards.ofMember(memberId),
    getAttendedPrickleCount(repos.attendance, memberId),
  ]);
  const earned = await getMemberBadges(repos, memberId, totalAttended, member.firstJoinedAt, "self");

  const wrapped = computeWrapped({
    year,
    now,
    firstJoinedAt: member.firstJoinedAt,
    attendance: attendance.map((a) => ({
      prickleId: a.prickleId,
      joinTime: a.joinTime,
      prickleStartTime: a.prickle?.startTime ?? null,
      typeName: a.prickle?.type?.name ?? null,
    })),
    hostedPrickleIds: hostedPrickles.filter((p) => Date.parse(p.startTime) <= now.getTime()).map((p) => p.id),
    entries,
    projectTitles: new Map([...activeProjects, ...pastProjects].map((p) => [p.id, p.title])),
    badges: earned.map((b) => ({ name: b.levelName, firstAwardedAt: b.firstAwardedAt, lastAwardedAt: b.lastAwardedAt })),
    milestones: milestones.map((m) => ({ kind: m.kind, status: m.status, achievedOn: m.achievedOn })),
    awards: awards.map((a) => ({ award_name: a.award_name, award_date: a.award_date })),
  });
  return { wrapped, name: greetingName(member) };
}
