import { getAttendedPrickleCount, getMemberBadges } from "@/lib/badges";
import { bookCoverUrl } from "@/lib/bookCover";
import type { BadgeType } from "@/lib/data/badges";
import type { MemberEnrollment } from "@/lib/data/programs";
import type { Repos } from "@/lib/data/repos";
import { getMemberDisplayName } from "@/lib/member-display-name";
import { chunk } from "@/lib/supabase/paginate";
import type { ShareAward, ShareBook } from "@/lib/penned-share";
import { computePenned, hasAnythingToShow, publishedWindow, yearBounds, type BadgeSetting, type PennedProgramInput, type PennedYear } from "@/lib/penned";

type PennedRepos = Pick<Repos, "attendance" | "awards" | "badges" | "books" | "courses" | "members" | "mentorship" | "milestones" | "prickles" | "programs" | "writing">;

/** Whether a retreat was in person or online, from its event's own type; null for any other event type or no event. */
export function badgeSetting(eventType: string | null | undefined): BadgeSetting | null {
  if (eventType === "in_person_retreat") return "in_person";
  if (eventType === "virtual_retreat") return "virtual";
  return null;
}

/**
 * The programs the member has been in, for `computePenned`: each program with its cohorts (from the member's enrollments), the icon
 * and existence of its badge type (a badge type with a `program_id`), and the dates of the `member_badges` rows a person recorded
 * for that badge type, which are the only record of a program as completed. A program known only from a recorded row is named from `programs`.
 */
export function programInputs(
  enrollments: readonly Pick<MemberEnrollment, "programId" | "programName" | "startsAt" | "expiresAt">[],
  programNames: readonly { id: string; name: string }[],
  badgeTypes: readonly Pick<BadgeType, "id" | "icon" | "program_id">[],
  awards: readonly { badgeTypeId: string; occurredAt: string }[],
): PennedProgramInput[] {
  const byId = new Map<string, PennedProgramInput>();
  const get = (id: string, name: string) => {
    const found = byId.get(id) ?? { id, name, icon: null, hasBadge: false, cohorts: [], recordedAt: [] };
    byId.set(id, found);
    return found;
  };
  for (const e of enrollments) get(e.programId, e.programName).cohorts.push({ startsAt: e.startsAt, expiresAt: e.expiresAt });
  const typeOf = new Map(badgeTypes.filter((t) => t.program_id).map((t) => [t.id, t]));
  for (const t of typeOf.values()) {
    const existing = byId.get(t.program_id as string);
    if (existing) {
      existing.hasBadge = true;
      existing.icon = existing.icon ?? t.icon;
    }
  }
  for (const a of awards) {
    const type = typeOf.get(a.badgeTypeId);
    if (!type?.program_id) continue;
    const program = get(type.program_id, programNames.find((p) => p.id === type.program_id)?.name ?? "");
    program.hasBadge = true;
    program.icon = program.icon ?? type.icon;
    program.recordedAt.push(a.occurredAt);
  }
  return [...byId.values()].filter((p) => p.name.trim() !== "");
}

/** The first word of the member's display name, for "Your 2026, Ada". Falls back to a plain word when there is no name. */
export function greetingName(member: { name: string; displayName: string | null }): string {
  const shown = getMemberDisplayName({ name: member.name, display_name: member.displayName });
  return shown.trim().split(/\s+/)[0] || "friend";
}

/**
 * Reads what one member's year is made of, through the repositories (every read pages past 1000 rows), and works it out. Used for the
 * signed-in member's own year only: the caller passes the effective member id, so an admin's sudo shows that member's page.
 */
export async function loadPenned(repos: PennedRepos, memberId: string, year: number, now: Date): Promise<{ penned: PennedYear; name: string; fullName: string; shareBooks: ShareBook[]; shareAwards: ShareAward[] } | null> {
  const member = await repos.members.byId(memberId);
  if (!member) return null;
  const { start, end } = yearBounds(year);
  // A day either side of the year, because the year's own limit is applied in `computePenned` on the join time, in Eastern.
  const dayMs = 24 * 60 * 60 * 1000;
  const since = new Date(start.getTime() - dayMs).toISOString();

  const window = publishedWindow(year, now);
  const [attendance, hostedPrickles, entries, activeProjects, pastProjects, milestones, awards, books, totalAttended, enrollments, programNames, badgeTypes, badgeAwards, purchasedCourses] = await Promise.all([
    repos.attendance.forMemberWithPrickles(memberId, { prickleStartedSince: since }),
    repos.prickles.startingBetween({ from: start.toISOString(), to: end.toISOString(), hostId: memberId }),
    repos.writing.entries(memberId),
    repos.writing.projectSummaries(memberId),
    repos.writing.projectSummaries(memberId, { past: true }),
    repos.milestones.ofMember(memberId),
    // The member's own awards, whatever their level (the viewer is the member).
    repos.awards.ofMember(memberId, memberId),
    // The member's own books, whatever their bookshelf level: this is their own page, and titles never go on a card.
    window ? repos.books.publishedBetween(window.from, window.to, memberId) : Promise.resolve([]),
    getAttendedPrickleCount(repos.attendance, memberId),
    repos.programs.enrollmentsOf(memberId),
    repos.programs.names(),
    repos.badges.types(),
    repos.badges.awardsOf(memberId),
    repos.courses.purchasedBy(memberId),
  ]);
  // A program's badge is not drawn as a badge: the program itself is read from its cohorts and from the rows a person recorded by hand.
  const earned = (await getMemberBadges(repos, memberId, totalAttended, member.firstJoinedAt, "self")).filter((b) => !b.badgeType.program_id);
  const programs = programInputs(enrollments, programNames, badgeTypes, badgeAwards);

  const penned = computePenned({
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
    badges: earned.map((b) => ({ name: b.levelName, icon: b.badgeType.icon, category: b.badgeType.category, setting: badgeSetting(b.badgeType.event_type), firstAwardedAt: b.firstAwardedAt, lastAwardedAt: b.lastAwardedAt })),
    programs,
    courses: purchasedCourses.map((c) => ({ title: c.title, startsAt: c.startsAt })),
    milestones: milestones.map((m) => ({ kind: m.kind, status: m.status, achievedOn: m.achievedOn })),
    awards: awards.map((a) => ({ award_name: a.award_name, award_date: a.award_date, category: a.category, work_title: a.work_title })),
    books: books.map((b) => ({ title: b.title, publishedDate: b.published_date, coverUrl: bookCoverUrl(b.cover_url) })),
  });
  // The books of the year (already in its window, oldest first), for the share step: only a public one may be ticked, and its title
  // is never put in the link (`src/lib/penned-share-books.ts`).
  const shareBooks = books.map((b) => ({ id: b.id, title: b.title, isPublic: b.visibility === "public" }));
  // The awards of the year (the slides' own rule: the award date falls in it), latest first as the repository gives them. The member's
  // page sees every one of its own, whatever the level; only a public one goes on a card, and its name is never put in the link.
  const shareAwards = awards.filter((a) => a.award_date.startsWith(`${year}-`)).map((a) => ({ id: a.id, name: a.award_name, isPublic: a.visibility === "public" }));
  return { penned, name: greetingName(member), fullName: getMemberDisplayName({ name: member.name, display_name: member.displayName }), shareBooks, shareAwards };
}

const SOMETHING_BATCH = 10;

/**
 * Which of these members have anything to show for the year (`hasAnythingToShow`), for deciding whom to tell that their year is ready
 * (`src/lib/penned-notify.ts`). Two steps so that a run is not a hundred members times a dozen reads: one read each, for everyone, of
 * the year's attendance, of the words logged in it and of the books published in it, which settles most members (a prickle, any words
 * or a book is a slide); only the few left, who might still have a badge, an award or a finish line, are worked out in full with
 * `loadPenned`, a few at a time.
 */
export async function membersWithSomethingToShow(repos: PennedRepos, memberIds: string[], year: number, now: Date): Promise<Set<string>> {
  const wanted = new Set(memberIds);
  const { start, end } = yearBounds(year);
  const window = publishedWindow(year, now);
  const [joins, words, books] = await Promise.all([
    repos.attendance.joinedBetween(start.toISOString(), new Date(end.getTime() - 1).toISOString()),
    repos.writing.wordsLoggedBetween(`${year}-01-01`, `${year}-12-31`),
    window ? repos.books.publishedBetween(window.from, window.to) : Promise.resolve([]),
  ]);
  const found = new Set<string>();
  for (const join of joins) if (wanted.has(join.memberId)) found.add(join.memberId);
  const wordTotals = new Map<string, number>();
  for (const w of words) wordTotals.set(w.memberId, (wordTotals.get(w.memberId) ?? 0) + w.amount);
  for (const [memberId, total] of wordTotals) if (wanted.has(memberId) && total > 0) found.add(memberId);
  for (const book of books) if (wanted.has(book.member_id)) found.add(book.member_id);

  const rest = memberIds.filter((id) => !found.has(id));
  for (const batch of chunk(rest, SOMETHING_BATCH)) {
    await Promise.all(
      batch.map(async (memberId) => {
        const loaded = await loadPenned(repos, memberId, year, now);
        if (loaded && hasAnythingToShow(loaded.penned)) found.add(memberId);
      }),
    );
  }
  return found;
}
