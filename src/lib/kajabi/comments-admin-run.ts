/**
 * The `courses:content --comments --comments-from admin` run, apart from the browser (docs/product/COURSES.md, "Lesson
 * comments", "The admin list source"): reads the course's admin comments list (unread and read views), finds each reply's
 * parent from its thread page, and saves every lesson's comments to `bronze.kajabi_lesson_comments` with the author's Kajabi
 * contact id.
 *
 * Counts only in what it logs or returns: never a name, a text or a contact id. Removal is held unless the whole read is
 * shown to be complete (both views ended by repetition, with the pagination in agreement). Relative imports only.
 */

import type { Db } from "../data/db";
import { SupabaseKajabiCourseRepository, type ImportableLessonComment } from "../data/kajabi-courses";
import { collectFilter, mergeFilterReads, parentFromThread, toAdminRows, type RawAdminListPage, type RawThread, type AdminLessonComment, type AdminFilter } from "./comments-admin";
import { CommentsSessionExpiredError, saveLessonComments, type CommentsSummary } from "./comments-run";
import { loadKnownLessonIds } from "./progress-run";

/** What the admin run adds to the shared summary. */
export interface AdminExtras {
  pagesRead: { unread: number; read: number };
  unreadListed: number;
  readListed: number;
  /** Listed in both views (counted once). */
  inBoth: number;
  /** True when both views ended by repetition and their pagination agreed: only then is anything removed. */
  readComplete: boolean;
  threadsRead: number;
  threadsFailed: number;
  /** Replies whose thread page gave no parent (written with the parent they had, or none). */
  noParent: number;
  /** Comments with no contact link on the list (author unknown: no contact id). */
  noContact: number;
  /** Of those, how many carry the author's name (an admin account's plain-text name): the Hub import matches them to staff by that name. */
  noContactNamed: number;
  /** Listed comments of another course, or with no lesson link: not rows. */
  otherCourse: number;
  noLesson: number;
  /** Comments whose id a member-page row already holds with the same text: the two captures share one id space. */
  sameIdConfirmed: number;
  /** Comments whose id a member-page row holds with DIFFERENT text: the lesson is not written (the id spaces may differ). */
  idConflicts: number;
  lessonsConflicting: number;
  /** Comments on lessons Bronze (step A) does not have. */
  commentsNotInBronze: number;
}

export type AdminCommentsSummary = CommentsSummary & { admin: AdminExtras };

export interface AdminRunOptions {
  db: Db;
  courseKajabiId: string;
  /** One page of one view of the admin list. Throws CommentsSessionExpiredError on a login redirect. */
  readListPage: (filter: AdminFilter, page: number) => Promise<RawAdminListPage>;
  /** One reply's thread page. */
  readThread: (commentId: string) => Promise<RawThread>;
  apply: boolean;
  timeZone: string;
  concurrency?: number;
  delayMs?: number;
  maxPages?: number;
  sleep?: (ms: number) => Promise<void>;
  now?: () => Date;
  log?: (line: string) => void;
}

const squash = (text: string) => text.replace(/\s+/g, "").toLowerCase();

/** The same words: equal once whitespace is gone, or one holds the other (a cut-off or an added link). */
export function sameCommentText(a: string, b: string): boolean {
  const [x, y] = [squash(a), squash(b)];
  if (x === "" || y === "") return true;
  return x === y || x.includes(y) || y.includes(x);
}

export function emptySummary(): AdminCommentsSummary {
  return {
    lessonsListed: 0,
    lessonsNotInBronze: 0,
    lessonsCaptured: 0,
    lessonsWithComments: 0,
    comments: 0,
    replies: 0,
    rows: { written: 0, unchanged: 0, removed: 0 },
    keySources: { "reply-link": 0, "reply-container": 0, "data-comment": 0, hash: 0 },
    duplicateKeys: 0,
    lessonsNoComments: 0,
    lessonsQuizzes: 0,
    lessonsLocked: 0,
    lessonsWithoutList: 0,
    lessonsCapped: 0,
    lessonsBlankRead: 0,
    commentsBlank: 0,
    commentsPartial: 0,
    lessonsMismatched: 0,
    lessonsFailed: 0,
    presses: 0,
    lessonsEmptyList: 0,
    lessonsPendingControls: 0,
    lessonsVerifiedEmpty: 0,
    lessonsWithFrames: 0,
    removalsHeld: 0,
    lessonReports: [],
    warnings: [],
    admin: {
      pagesRead: { unread: 0, read: 0 },
      unreadListed: 0,
      readListed: 0,
      inBoth: 0,
      readComplete: false,
      threadsRead: 0,
      threadsFailed: 0,
      noParent: 0,
      noContact: 0,
      noContactNamed: 0,
      otherCourse: 0,
      noLesson: 0,
      sameIdConfirmed: 0,
      idConflicts: 0,
      lessonsConflicting: 0,
      commentsNotInBronze: 0,
    },
  };
}

export async function runAdminCommentsCapture(options: AdminRunOptions): Promise<AdminCommentsSummary> {
  const { db, courseKajabiId, apply, timeZone } = options;
  const log = options.log ?? (() => undefined);
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const now = options.now ?? (() => new Date());
  const delayMs = options.delayMs ?? 500;
  const summary = emptySummary();
  const a = summary.admin;
  const warn = (line: string) => {
    summary.warnings.push(line);
    log(`WARNING: ${line}`);
  };

  const repo = new SupabaseKajabiCourseRepository(db);
  const known = await loadKnownLessonIds(db, courseKajabiId);
  const stored = await repo.commentsOfCourse(courseKajabiId);
  const storedByKey = new Map<string, ImportableLessonComment>();
  for (const s of stored) storedByKey.set(`${s.lesson_kajabi_id}/${s.comment_key}`, s);

  // 1. Both views of the list, merged by comment id.
  const reads = {} as Record<AdminFilter, Awaited<ReturnType<typeof collectFilter>>>;
  for (const filter of ["unread", "read"] as const) {
    reads[filter] = await collectFilter(
      async (page) => {
        const result = await options.readListPage(filter, page);
        await sleep(delayMs);
        return result;
      },
      filter,
      options.maxPages,
    );
    for (const w of reads[filter].warnings) warn(w);
    log(`${filter} list: ${reads[filter].comments.size} comments on ${reads[filter].pagesRead} page(s) read`);
  }
  const merged = mergeFilterReads(reads.unread, reads.read);
  a.pagesRead = { unread: reads.unread.pagesRead, read: reads.read.pagesRead };
  a.unreadListed = reads.unread.comments.size;
  a.readListed = reads.read.comments.size;
  a.inBoth = merged.inBoth;
  a.readComplete = merged.complete;
  if (merged.inBoth > 0) warn(`${merged.inBoth} comment(s) were listed in both the unread and the read view (counted once)`);

  // 2. The parent of each reply, from its thread page.
  const replies = merged.comments.filter((c) => c.isReply && c.courseId === courseKajabiId);
  const parents = new Map<string, string | null>();
  const queue = [...replies];
  let session: Error | null = null;
  const worker = async () => {
    for (let reply = queue.shift(); reply && !session; reply = queue.shift()) {
      let thread: RawThread | null = null;
      for (let attempt = 1; attempt <= 2 && !thread; attempt++) {
        try {
          thread = await options.readThread(reply.id);
        } catch (error) {
          if (error instanceof CommentsSessionExpiredError) {
            session = error;
            return;
          }
          await sleep(delayMs * 2);
        }
      }
      if (!thread) {
        a.threadsFailed++;
      } else {
        a.threadsRead++;
        const { parentId, warning } = parentFromThread(thread, reply.id);
        if (warning) warn(`reply thread: ${warning}`);
        if (parentId) parents.set(reply.id, parentId);
        else a.noParent++;
      }
      await sleep(delayMs);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(options.concurrency ?? 2, replies.length || 1)) }, worker));
  if (session) throw session;
  if (a.threadsFailed > 0) warn(`${a.threadsFailed} reply thread page(s) could not be read: those replies keep the parent already stored, or none`);
  if (a.noParent > 0) warn(`${a.noParent} reply(ies) got no parent from their thread page`);
  // A reply with no parent read keeps the parent Bronze already has.
  for (const r of replies) {
    if (parents.has(r.id)) continue;
    const keep = r.lessonId ? storedByKey.get(`${r.lessonId}/${r.id}`)?.parent_comment_key : null;
    if (keep) parents.set(r.id, keep);
  }

  // 3. Rows, by lesson.
  const built = toAdminRows(merged.comments, courseKajabiId, parents, timeZone);
  a.otherCourse = built.otherCourse;
  a.noLesson = built.noLesson;
  a.noContact = built.noContact;
  a.noContactNamed = built.noContactNamed;
  summary.commentsBlank = built.blank;
  if (built.otherCourse > 0) warn(`${built.otherCourse} listed comment(s) belong to another course (not captured): the course filter may not have applied`);
  if (built.noLesson > 0) warn(`${built.noLesson} listed comment(s) have no lesson link (not captured)`);
  if (built.noContact > 0) warn(`${built.noContact} comment(s) have no contact id (an admin account wrote them: ${built.noContactNamed} of them carry the author's name, ${built.noContact - built.noContactNamed} have none; written with no contact id)`);

  const byLesson = new Map<string, AdminLessonComment[]>();
  for (const row of built.rows) {
    if (!known.has(row.lessonId)) {
      a.commentsNotInBronze++;
      continue;
    }
    byLesson.set(row.lessonId, [...(byLesson.get(row.lessonId) ?? []), row]);
  }
  const lessonsNotInBronze = new Set(built.rows.filter((r) => !known.has(r.lessonId)).map((r) => r.lessonId));
  summary.lessonsNotInBronze = lessonsNotInBronze.size;
  summary.lessonsListed = byLesson.size + lessonsNotInBronze.size;

  // Nothing listed at all while Bronze holds comments is not trusted as "all removed".
  const liveStored = stored.filter((s) => s.deleted_at === null).length;
  const trustRemovals = merged.complete && built.rows.length > 0;
  if (merged.complete && built.rows.length === 0 && liveStored > 0) warn("the admin list gave no comment while Bronze holds some: nothing removed");

  // 4. Save each lesson that has comments, or has stored ones to compare.
  const lessonIds = new Set<string>([...byLesson.keys(), ...stored.filter((s) => s.deleted_at === null && known.has(s.lesson_kajabi_id)).map((s) => s.lesson_kajabi_id)]);
  for (const lessonId of lessonIds) {
    const rows = byLesson.get(lessonId) ?? [];
    // Does an id the member-page capture holds mean the same comment? The same text says so; different text says the id spaces differ.
    let conflicts = 0;
    for (const r of rows) {
      const s = storedByKey.get(`${lessonId}/${r.commentKey}`);
      if (!s || s.deleted_at !== null || s.captured_from === "admin_list") continue;
      if (sameCommentText(s.body, r.body)) a.sameIdConfirmed++;
      else conflicts++;
    }
    if (conflicts > 0) {
      a.idConflicts += conflicts;
      a.lessonsConflicting++;
      warn(`lesson ${lessonId}: ${conflicts} comment id(s) match a member-page row with different text (the ids may not be the same ones): nothing written for the lesson`);
      continue;
    }
    try {
      const saved = await saveLessonComments(
        db,
        {
          courseKajabiId,
          lessonKajabiId: lessonId,
          comments: rows.map((r) => ({ ...r, authorContactKajabiId: r.contactId })),
          capturedAt: now(),
        },
        { dryRun: !apply, removeMissing: trustRemovals, source: "admin_list" },
      );
      if (!trustRemovals && saved.missing > 0) summary.removalsHeld += saved.missing;
      const replyCount = rows.filter((r) => r.parentCommentKey !== null).length;
      if (rows.length > 0) {
        summary.lessonsCaptured++;
        summary.lessonsWithComments++;
        log(`lesson ${lessonId}: ${rows.length} comments (${replyCount} replies)`);
      }
      summary.lessonReports.push({ lessonKajabiId: lessonId, comments: rows.length, replies: replyCount, presses: 0, declaredTotal: null, warnings: [] });
      summary.comments += rows.length;
      summary.replies += replyCount;
      summary.rows.written += saved.written;
      summary.rows.unchanged += saved.unchanged;
      summary.rows.removed += saved.removed;
    } catch (error) {
      summary.lessonsFailed++;
      warn(`lesson ${lessonId}: saving failed (${error instanceof Error ? error.message : "unknown error"})`);
    }
  }
  if (!trustRemovals && summary.removalsHeld > 0) warn(`${summary.removalsHeld} stored comment(s) were not listed and were NOT marked removed (the read is not shown to be complete)`);
  return summary;
}
