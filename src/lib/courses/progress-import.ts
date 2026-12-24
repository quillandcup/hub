import type { Repos } from "@/lib/data/repos";
import { buildAliasMap, resolveEmail } from "@/lib/email-aliases";

type ProgressImportRepos = Pick<Repos, "aliases" | "courseProgress" | "courses" | "kajabiCourses" | "members">;

/**
 * Bronze (bronze.kajabi_lesson_progress) -> Silver lesson_progress (docs/product/COURSES.md, "Importing Kajabi per-lesson
 * progress"). Hub progress is member-written and Local, so this is NOT a rebuild: a member's progress is the UNION of
 * Kajabi and the Hub (a lesson counts when it was completed in either place). For each Kajabi-completed lesson of a matched
 * member:
 *  - no Hub row: insert a completed one (`imported_from = 'kajabi'`, position 0);
 *  - Hub row already completed: left as it is (the member's own `completed_at` is never moved);
 *  - Hub row not completed and `imported_from` null (started in the Hub, or un-completed before any import): set
 *    `completed_at` to Kajabi's time and `imported_from = 'kajabi'`, keeping the position and every other column, through a
 *    conditional update (`completed_at is null and imported_from is null`) so a concurrent member write is never overwritten;
 *  - Hub row not completed and `imported_from = 'kajabi'`: the import applied it once and the member then un-completed it (the
 *    member-side un-complete writes only `completed_at`, so the marker survives). NOT re-applied, or an un-complete could never
 *    stick while Kajabi still says done. Counted as "kept as the member left it".
 * Nothing is ever lowered or removed and a second run changes nothing. Kajabi gives completion only, never a watch position,
 * so there is no position to merge. It writes no member_activities rows, notifies nobody and awards nothing (the only trigger
 * on `completed_at` is the quiz guard, which lets the service role through).
 *
 * What a member completed is theirs even after Kajabi (or their access) is gone, so the match is by email only, to ANY
 * existing member (current, lapsed, cancelled, on hiatus), through their own email or an active alias (never by name; one
 * email shared by several members is ambiguous and skipped). No `course_access` row is needed: a member without access can't
 * open the lesson, and the rows are there for them if access returns. A lesson must exist in Silver under the Kajabi source key
 * (otherwise it is an orphan: counted, never guessed). A completion whose email has no member is kept in Bronze, counted
 * ("kept, no member yet"), and applied by a later run once a member with that email exists; members are never created here.
 * An address a member removal fingerprinted (`removal_tombstones`) is skipped even if a row slipped into Bronze, so a removed
 * person's progress never comes back.
 */

export interface CourseProgressImport {
  slug: string;
  /** Completed lessons in Bronze for the course (one per student and lesson). */
  completedInBronze: number;
  /** Students (distinct emails) with a completed lesson, by how their email matched a member. `keptNoMember`: no member has it yet, so it stays in Bronze for a later run. `removed`: a removal fingerprint covers it. */
  students: { matched: number; keptNoMember: number; ambiguous: number; removed: number };
  /** Completed lessons whose Kajabi lesson has no Silver lesson (deleted, or not synced yet). */
  orphanLessons: number;
  /** The member already has a completed row: left as it is. */
  alreadyCompleted: number;
  /** The row is not completed and carries `imported_from = 'kajabi'`: the import applied it before and the member un-completed it, so it stays as they left it. */
  keptUncompleted: number;
  /** Rows inserted (or, in a dry run, that would be). */
  inserted: number;
  /** Existing not-completed rows (started in the Hub) that got Kajabi's completion (or, in a dry run, would). */
  completedExisting: number;
}

export interface CourseProgressResult {
  dryRun: boolean;
  courses: CourseProgressImport[];
}

export class CourseProgressError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

export async function importKajabiLessonProgress(
  repos: ProgressImportRepos,
  options: { courseSlug?: string; dryRun?: boolean } = {},
): Promise<CourseProgressResult> {
  const dryRun = options.dryRun ?? false;
  const only = options.courseSlug ? await repos.courses.courseBySlug(options.courseSlug, { source: "kajabi" }) : null;
  const courses = options.courseSlug ? (only ? [only] : []) : await repos.courses.courses({ source: "kajabi" });
  if (options.courseSlug && courses.length === 0) throw new CourseProgressError(`No Kajabi course has the slug "${options.courseSlug}"`, 404);

  const [identities, aliases] = await Promise.all([repos.members.identities(), repos.aliases.emailAliases({ activeOnly: true })]);
  const aliasMap = buildAliasMap(aliases);
  const memberIdsByEmail = new Map<string, string[]>();
  for (const m of identities) {
    const key = m.email.trim().toLowerCase();
    memberIdsByEmail.set(key, [...(memberIdsByEmail.get(key) ?? []), m.id]);
  }

  const result: CourseProgressResult = { dryRun, courses: [] };
  for (const course of courses) {
    const summary: CourseProgressImport = {
      slug: course.slug,
      completedInBronze: 0,
      students: { matched: 0, keptNoMember: 0, ambiguous: 0, removed: 0 },
      orphanLessons: 0,
      alreadyCompleted: 0,
      keptUncompleted: 0,
      inserted: 0,
      completedExisting: 0,
    };
    result.courses.push(summary);

    if (!course.source_key) continue;
    const bronze = await repos.kajabiCourses.completedLessons(course.source_key);
    summary.completedInBronze = bronze.length;
    if (bronze.length === 0) continue;

    const lessons = await repos.courses.lessonsOf([course.id], { source: "kajabi", includeHidden: true });
    const lessonIdByKey = new Map<string, string>(lessons.flatMap((l) => (l.source_key ? [[l.source_key, l.id] as [string, string]] : [])));

    // Who each Bronze email is, once per email. A removed person's address never matches, even if a row is still in Bronze.
    const memberOfEmail = new Map<string, string | null>();
    const emails = [...new Set<string>(bronze.map((r) => r.email))];
    const removed = await repos.kajabiCourses.removedEmails(emails);
    for (const email of emails) {
      if (removed.has(email)) {
        memberOfEmail.set(email, null);
        summary.students.removed++;
        continue;
      }
      const ids = memberIdsByEmail.get(resolveEmail(email, aliasMap)) ?? [];
      memberOfEmail.set(email, ids.length === 1 ? ids[0] : null);
      if (ids.length === 0) summary.students.keptNoMember++;
      else if (ids.length > 1) summary.students.ambiguous++;
    }
    const matchedMembers = new Set<string>();

    // One candidate per (member, lesson); a member with two emails in Bronze keeps the earlier completion.
    const candidates = new Map<string, { memberId: string; lessonId: string; completedAt: string }>();
    for (const row of bronze) {
      const memberId = memberOfEmail.get(row.email);
      if (!memberId) continue;
      matchedMembers.add(memberId);
      const lessonId = lessonIdByKey.get(row.kajabi_lesson_id);
      if (!lessonId) {
        summary.orphanLessons++;
        continue;
      }
      const completedAt = new Date(row.completed_at ?? row.captured_at).toISOString();
      const key = `${memberId}|${lessonId}`;
      const earlier = candidates.get(key);
      if (!earlier || completedAt < earlier.completedAt) candidates.set(key, { memberId, lessonId, completedAt });
    }
    summary.students.matched = matchedMembers.size;

    // What the members already have for these lessons.
    const existing = new Map<string, { completedAt: string | null; importedFrom: string | null }>();
    const lessonIds = [...new Set([...candidates.values()].map((c) => c.lessonId))];
    for (const r of await repos.courseProgress.progressOfLessons(lessonIds)) existing.set(`${r.member_id}|${r.lesson_id}`, { completedAt: r.completed_at, importedFrom: r.imported_from });

    const toInsert: { member_id: string; lesson_id: string; completed_at: string; last_position_seconds: number; imported_from: string }[] = [];
    const toComplete: { member_id: string; lesson_id: string; completed_at: string }[] = [];
    for (const [key, c] of candidates) {
      const row = existing.get(key);
      if (row) {
        if (row.completedAt) summary.alreadyCompleted++;
        else if (row.importedFrom !== null) summary.keptUncompleted++;
        else toComplete.push({ member_id: c.memberId, lesson_id: c.lessonId, completed_at: c.completedAt });
        continue;
      }
      toInsert.push({ member_id: c.memberId, lesson_id: c.lessonId, completed_at: c.completedAt, last_position_seconds: 0, imported_from: "kajabi" });
    }

    // A row the member made or changed since the read above is never overwritten (insert if absent, update if still open).
    if (!dryRun) {
      await repos.courseProgress.insertProgressIfAbsent(toInsert);
      await repos.courseProgress.completeKajabiProgressIfOpen(toComplete);
    }
    summary.inserted = toInsert.length;
    summary.completedExisting = toComplete.length;
  }
  return result;
}
