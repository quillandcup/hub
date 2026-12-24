import type { AdminExtras } from "@/lib/kajabi/comments-admin-run";
import type { CommentsSummary } from "@/lib/kajabi/comments-run";
import type { ProgressSummary } from "@/lib/kajabi/progress-run";
import type { ResponsesSummary } from "@/lib/kajabi/quiz-responses-run";

/**
 * The totals each Kajabi capture prints when it ends. `scripts/kajabi-course-content.ts` prints these and
 * `pnpm courses:migrate` (`src/lib/courses/migrate.ts`) reads them back, so the text is built here, once, and the
 * migrate tests parse what these functions return rather than a hand-copied string.
 */

export type CaptureVerb = "Done" | "Dry run, nothing written";

export const captureVerb = (apply: boolean): CaptureVerb => (apply ? "Done" : "Dry run, nothing written");

export interface ContentTotals {
  updated: number;
  urlsRefreshed: number;
  unchanged: number;
  missing: number;
  failed: number;
  quizzes: { total: number; created: number; updated: number; unchanged: number; noQuestionRead: number };
}

/** The lesson-content capture's totals line. */
export function formatContentTotals(apply: boolean, t: ContentTotals): string {
  const q = t.quizzes;
  return (
    `${captureVerb(apply)}: ${t.updated} updated, ${t.urlsRefreshed} links refreshed, ` +
    `${t.unchanged} unchanged, ${t.missing} not in Bronze, ${t.failed} failed; ` +
    `${q.total} quizzes (${q.created} new, ${q.updated} changed, ${q.unchanged} unchanged, ${q.noQuestionRead} with no question read)`
  );
}

/** The progress capture's two totals lines. */
export function formatProgressTotals(apply: boolean, summary: ProgressSummary): string {
  const { roster: r, lessons: l } = summary;
  return (
    `\n${captureVerb(apply)}: ${summary.members} students in the roster ` +
    `(${r.written} written, ${r.unchanged} unchanged, ${r.removed} removed; ${summary.rosterSkipped} unusable, ${summary.duplicateEmails} duplicate emails)\n` +
    `lessons: ${summary.membersCaptured} students captured, ${summary.lessonsListed} lessons listed, ${summary.lessonsCompleted} completed; ` +
    `${l.written} rows written, ${l.unchanged} unchanged, ${l.removed} removed; ` +
    `${summary.membersWithoutLessons} students with no lessons, ${summary.membersFailed} failed, ${summary.lessonsNotInBronze} lessons not in Bronze`
  );
}

/** The `source:` line that names where the comments were read; `parseCommentsSummary` (migrate.ts) reads it back. */
export const COMMENTS_SOURCE_MEMBER_LINE = "source: member lesson pages";
export const COMMENTS_SOURCE_ADMIN_LINE = "source: Kajabi admin comments list (unread and read views merged by comment id)";

/** The admin source's extra line: counts only, never a name, a text or a contact id. */
export function formatAdminCommentsLine(a: AdminExtras): string {
  return (
    `admin list: ${a.unreadListed} unread and ${a.readListed} read comments listed (${a.inBoth} in both), ${a.pagesRead.unread + a.pagesRead.read} pages read; ` +
    `read ${a.readComplete ? "complete" : "NOT shown to be complete (nothing removed)"}; ` +
    `${a.threadsRead} reply thread pages read, ${a.threadsFailed} failed, ${a.noParent} replies with no parent; ` +
    `${a.noContact} with no contact id (${a.noContactNamed} of them with the author's name), ${a.otherCourse} of another course, ${a.noLesson} with no lesson, ${a.commentsNotInBronze} on lessons not in Bronze; ` +
    `ids: ${a.sameIdConfirmed} match a member-page row with the same text, ${a.idConflicts} with different text (${a.lessonsConflicting} lessons not written: the run fails)`
  );
}

/** The comments capture's totals lines (the admin source adds its own two). */
export function formatCommentsTotals(apply: boolean, summary: CommentsSummary & { admin?: AdminExtras }): string {
  const k = summary.keySources;
  return (
    `\n${summary.admin ? COMMENTS_SOURCE_ADMIN_LINE : COMMENTS_SOURCE_MEMBER_LINE}\n` +
    (summary.admin ? `${formatAdminCommentsLine(summary.admin)}\n` : "") +
    `${captureVerb(apply)}: ${summary.lessonsCaptured} lessons captured, ${summary.lessonsWithComments} with comments; ` +
    `${summary.comments} comments and replies (${summary.replies} replies); ` +
    `${summary.rows.written} rows written, ${summary.rows.unchanged} unchanged, ${summary.rows.removed} removed\n` +
    `comment ids: ${k["reply-link"] + k["reply-container"] + k["data-comment"]} from the page (${k["reply-link"]} reply link, ${k["reply-container"]} reply container, ${k["data-comment"]} data-comment), ${k.hash} hashed, ${summary.duplicateKeys} repeated within a lesson\n` +
    `lessons: ${summary.lessonsCapped} cut off at the Show More limit, ${summary.lessonsMismatched} with a different total on the page, ` +
    `${summary.lessonsNoComments} with no comments (the page has a comment box), ${summary.lessonsQuizzes} quizzes (no comments by design), ${summary.lessonsLocked} locked until an earlier lesson is completed (their comments cannot be read from this preview), ${summary.lessonsWithoutList} with none of those (look at these), ${summary.lessonsFailed} failed, ${summary.lessonsNotInBronze} not in Bronze (skipped)\n` +
    `blank: ${summary.lessonsBlankRead} lessons with comments read with no author or text (${summary.commentsBlank} comments, never written; the page's comment template is not recognised: the run fails), ${summary.commentsPartial} comments written with an author or a text missing\n` +
    `empty: ${summary.lessonsVerifiedEmpty} lessons with no comments, as the page's own total says (a list with a total of 0, nothing left to open; no warning for these)\n` +
    `seen: ${summary.lessonsListed} lessons in the posts list, ${summary.lessonsCaptured} read, ${summary.lessonsWithComments} with comments, ${summary.comments} comments and replies (${summary.replies} replies), ${summary.presses} Show More or similar controls pressed\n` +
    `warnings: ${summary.warnings.length}` +
    (summary.warnings.length === 0
      ? " (none)"
      : ` (${summary.lessonsEmptyList} comments list empty or with a total but nothing read, ${summary.lessonsPendingControls} with a Show More or replies control still on the page, ${summary.lessonsWithFrames} with a frame that could hold comments, ${summary.removalsHeld} stored comments not marked removed because the read was not shown to be complete, ${summary.lessonsMismatched} total mismatches, ${summary.lessonsCapped} cut off, ${summary.lessonsBlankRead} read with blank comments, ${summary.commentsPartial} comments missing an author or text, ${summary.lessonsFailed} failed). Compare the lessons and comment counts above with Kajabi, and open the lessons named in the WARNING lines above`)
  );
}

/** The quiz responses capture's totals line: counts only, never an email, a name, an answer or a file name. */
export function formatResponsesTotals(apply: boolean, s: ResponsesSummary): string {
  const failedFiles = Object.entries(s.files.failed)
    .map(([reason, n]) => `${n} ${reason}`)
    .join(", ");
  return (
    `${apply ? "Written" : "Dry run, nothing written"}: ${s.quizzes} quizzes (${s.quizzesFailed} could not be read), ${s.listed} submissions listed, ${s.read} read from ${s.responders} responders ` +
    `(${s.unreadable} unreadable, ${s.removedResponders} skipped because the member was removed on request, ${s.openFailed} could not be opened, ${s.notOpened} listed but never opened); rows ${s.rows.created} new, ${s.rows.updated} changed, ${s.rows.unchanged} unchanged; ${s.answers} answers; ` +
    `files ${s.files.copied} ${apply ? "copied" : "would copy"}, ${s.files.alreadyCopied} already copied${failedFiles ? `, could not copy: ${failedFiles}` : ""}.`
  );
}
