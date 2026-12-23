import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { requireCoursesPage } from "@/lib/courses/caller";
import { loadLessonView } from "@/lib/courses/member";
import { redirectOldCourseAddress } from "@/lib/courses/address-redirect";
import { lessonContext, lessonSection, nextModuleLesson, type OutlineLesson } from "@/lib/courses/outline";
import { createMuxClient, signPlaybackTokens } from "@/lib/mux";
import { restrictionIdForViewer } from "@/lib/mux-restriction.server";
import { muxDataConsentFor } from "@/lib/mux-data.server";
import { startSeconds } from "@/lib/courses/watch";
import { createServiceRoleClient } from "@/lib/supabase/service";
import { createClient } from "@/lib/supabase/server";
import { effectiveMemberHasFeature, getUserFeaturePreviews } from "@/lib/features.server";
import { lessonPath } from "@/lib/chat/video-link";
import { APP_URL } from "@/lib/config";
import CopyLessonLink from "../../../CopyLessonLink";
import { courseTitle, lessonTitles } from "@/lib/courses/page-title";
import { isId } from "@/lib/ids";
import PageBanner from "@/components/PageBanner";
import LessonSectionList from "../../../LessonSectionList";
import LessonDownloads from "../../../LessonDownloads";
import { type PlaybackTokens } from "@/components/courses/LessonPlayer";
import LessonViewed from "@/components/courses/LessonViewed";
import { LessonCompletionProvider } from "@/components/courses/LessonCompletion";
import { PlayerTimeProvider, TimedLessonPlayer } from "@/components/courses/PlayerTime";
import MarkCompleteButton from "../../../MarkCompleteButton";
import NextLessonPreview from "../../../NextLessonPreview";
import { createRepos } from "@/lib/data/repos";
import CommentThread from "@/components/courses/CommentThread";
import { resolveLessonCommentNotifications } from "@/lib/courses/comment-notifications";
import { countUnread } from "@/lib/courses/comments";
import { mentionNames } from "@/lib/courses/comment-mentions";
import { getUserTimezonePreference } from "@/lib/timezone";
import { isValidTimeZone } from "@/lib/time-zone";
import { ORG_TIMEZONE } from "@/lib/config";
import { clock } from "@/lib/clock";
import { sanitizeLessonHtml } from "@/lib/courses/sanitize";
import { loadMemberQuiz } from "@/lib/courses/quiz-member";
import QuizTaker from "@/components/courses/QuizTaker";

export async function generateMetadata({ params }: { params: Promise<{ slug: string; lessonId: string }> }): Promise<Metadata> {
  const { slug, lessonId } = await params;
  return { title: await courseTitle(slug, (outline) => lessonTitles(outline, lessonId)) };
}

/** Playback tokens, only for a ready video and only after the access check has passed. */
async function mintTokens(playbackId: string, restrictionId: string | null): Promise<PlaybackTokens | null> {
  try {
    return await signPlaybackTokens(createMuxClient(), playbackId, undefined, restrictionId);
  } catch (error) {
    console.error("Couldn't mint Mux playback tokens:", error instanceof Error ? error.message : error);
    return null;
  }
}

/** The lesson before or after this one: a card with its title, so the way on is clear without an outline. */
function NeighborCard({ slug, lesson, direction }: { slug: string; lesson: OutlineLesson; direction: "previous" | "next" }) {
  return (
    <Link
      href={`/courses/${slug}/lessons/${lesson.id}`}
      data-track={`lesson-${direction}-card`}
      className={`group block rounded-xl border border-slate-200 bg-white p-4 transition hover:border-plum-300 hover:shadow-sm dark:border-slate-800 dark:bg-slate-900 dark:hover:border-plum-700 ${
        direction === "next" ? "@pair:text-right" : ""
      }`}
    >
      <span className="block text-xs font-medium uppercase tracking-wide text-slate-600 dark:text-slate-400">
        {direction === "previous" ? "← Previous" : "Next →"}
      </span>
      <span className="mt-1 block font-medium group-hover:text-plum-700 dark:group-hover:text-plum-300">{lesson.title}</span>
    </Link>
  );
}

/**
 * Back / Next right under the video (compact, so it works on a phone; disabled at the ends). Where the
 * section's lessons sit beside the video they are the way to move around, so these hide there
 * (`hideOnWide`) and only show once that list is gone.
 */
function StepButtons({ slug, previous, next, hideOnWide }: { slug: string; previous: OutlineLesson | null; next: OutlineLesson | null; hideOnWide: boolean }) {
  const base = "rounded-lg px-4 py-2 text-sm font-medium";
  const enabled = "bg-plum-600 text-white hover:bg-plum-700";
  const disabled = "cursor-not-allowed bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-600";
  return (
    <div className={`mt-3 flex items-center justify-between gap-3 ${hideOnWide ? "@outline:hidden" : ""}`}>
      {previous ? (
        <Link href={`/courses/${slug}/lessons/${previous.id}`} data-track="lesson-previous" aria-label={`Back: ${previous.title}`} className={`${base} ${enabled}`}>
          ← Back
        </Link>
      ) : (
        <span aria-disabled="true" className={`${base} ${disabled}`}>
          ← Back
        </span>
      )}
      {next ? (
        <Link href={`/courses/${slug}/lessons/${next.id}`} data-track="lesson-next" aria-label={`Next: ${next.title}`} className={`${base} ${enabled}`}>
          Next →
        </Link>
      ) : (
        <span aria-disabled="true" className={`${base} ${disabled}`}>
          Next →
        </span>
      )}
    </div>
  );
}

export default async function LessonPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string; lessonId: string }>;
  searchParams?: Promise<{ track?: string; t?: string }>;
}) {
  const { slug, lessonId } = await params;
  const query = await searchParams;
  const trackPreview = query?.track === "1";
  if (!isId(lessonId, "les")) notFound();
  const caller = await requireCoursesPage();
  const repos = createRepos(createServiceRoleClient());
  const result = await loadLessonView(repos, slug, lessonId, caller.scope);

  if (result.kind === "not_found") {
    // An address the course used to have goes to its current one (nothing happens for any other missing page).
    await redirectOldCourseAddress(repos, slug, caller.scope, `/lessons/${lessonId}`);
    notFound();
  }
  // Lessons that can't be opened (no access, ended access, coming soon for members) go back to the course page, which says why.
  if (result.kind !== "ok") redirect(`/courses/${slug}`);

  const { view, lesson, neighbors, completed, video, preview, files, resumeSeconds } = result;

  // Watching is recorded for members' open lessons, and nowhere else (sudo, a staff preview) unless staff turn it on for a preview.
  const watchRecorded = !caller.identity.isSudo && (!preview || (caller.scope.isAdminActing && trackPreview));

  // "Copy link": not in sudo (read-only), on a lesson whose video is ready. Pasted into a Hub Chat message, the address becomes the video card.
  let shareButton: React.ReactNode = null;
  if (video?.status === "ready" && !caller.identity.isSudo) {
    shareButton = <CopyLessonLink url={`${APP_URL}${lessonPath(view.course.slug, lesson.id)}`} />;
  }

  // Comments (flag `lesson_comments`): on a lesson members can open, and, read-only, on a staff preview of one that is not
  // (a draft or unreleased course), so staff can check imported or early comments. `loadLessonView` only answers `preview`
  // for staff acting as themselves; the check here is the second lock. The thread comes from the same repository call, so
  // held and hidden comments follow the same rules.
  const staffPreview = preview && caller.scope.isAdminActing;
  let comments: React.ReactNode = null;
  if ((!preview || staffPreview) && (await effectiveMemberHasFeature("lesson_comments", caller.identity, await getUserFeaturePreviews(caller.userId)))) {
    const [thread, timezonePreference, following] = await Promise.all([
      repos.courseComments.threadFor(lesson.id, { memberId: caller.identity.memberId, isStaff: caller.scope.isAdminActing }),
      getUserTimezonePreference(),
      staffPreview ? false : repos.courseComments.isFollowing(caller.identity.memberId, lesson.id),
    ]);
    // Opening the thread is reading it (never in sudo or a staff preview, which are read-only): "N new" counts what came since
    // the last visit, and the thread's in-app notifications are marked read.
    let unread = 0;
    if (!caller.identity.isSudo && !staffPreview) {
      const previous = await repos.courseComments.markRead(caller.identity.memberId, lesson.id, new Date(clock.now()).toISOString());
      unread = countUnread(thread.entries, caller.identity.memberId, previous);
      await resolveLessonCommentNotifications(repos, caller.identity.memberId, lesson.id);
    }
    comments = (
      <CommentThread
        lessonId={lesson.id}
        courseId={view.course.id}
        entries={thread.entries}
        count={thread.count}
        following={following}
        unread={unread}
        currentMemberId={caller.identity.memberId}
        isStaff={caller.scope.isAdminActing}
        readOnly={caller.identity.isSudo || staffPreview}
        canSeek={video?.status === "ready" && Boolean(video.playbackId)}
        mentionNames={await mentionNames(repos, view.course.id, thread.entries)}
        timeZone={isValidTimeZone(timezonePreference) ? timezonePreference : ORG_TIMEZONE}
        nowMs={clock.now()}
      />
    );
  }

  // A quiz lesson: the questions come without their right answers (the server scores), and passing is what completes the lesson.
  const quiz = await loadMemberQuiz(repos, lesson.id, caller.identity.memberId);
  const quizTimeZone = quiz ? await getUserTimezonePreference() : null;

  let player: React.ReactNode = null;
  if (video) {
    const restrictionId = video.status === "ready" && video.playbackId ? await restrictionIdForViewer(caller.userId, caller.identity) : null;
    const tokens = video.status === "ready" && video.playbackId ? await mintTokens(video.playbackId, restrictionId) : null;
    const muxData = tokens ? await muxDataConsentFor(caller.userId, caller.identity) : null;
    player =
      tokens && video.playbackId ? (
        <TimedLessonPlayer
          // A new player per lesson, so the watch tracker flushes the old lesson and starts clean on the next one.
          key={lesson.id}
          title={lesson.title}
          playbackId={video.playbackId}
          tokens={tokens}
          restricted={restrictionId !== null}
          muxData={muxData}
          posterUrl={lesson.thumbnail_url}
          lessonId={lesson.id}
          resumeSeconds={startSeconds(query?.t, resumeSeconds)}
          trackProgress={watchRecorded}
        />
      ) : (
        <p role="status" className="rounded-lg bg-slate-100 p-6 text-sm text-slate-600 dark:bg-slate-800 dark:text-slate-300">
          {video.status === "errored" ? "This video couldn't be prepared. We've been told." : "This video is still being prepared. Check back soon."}
        </p>
      );
  }

  const context = lessonContext(view.outline, lesson.id);
  const section = lessonSection(view.outline, lesson.id);
  const nextModule = nextModuleLesson(view.outline, lesson.id, { includeComingSoon: caller.scope.isAdminActing });
  const sectionList = section && (
    <LessonSectionList
      slug={view.course.slug}
      section={section}
      completed={view.completed}
      currentLessonId={lesson.id}
      previewComingSoon={caller.scope.isAdminActing}
      nextModule={nextModule}
    />
  );
  // Completion can't be changed in sudo (read-only) or in a staff preview (progress isn't tracked there).
  const readOnlyReason = preview
    ? "Progress isn't tracked for lessons members can't open yet"
    : caller.identity.isSudo
      ? "Progress can't be changed while viewing as a member"
      : null;
  // The next lesson, with its thumbnail, for the "keep going" card once this one is complete.
  const nextLesson = neighbors.next && { id: neighbors.next.id, title: neighbors.next.title, thumbnail_url: neighbors.next.thumbnail_url };

  const parent = context?.trail.at(-1);
  const backHref = parent ? `/courses/${view.course.slug}/modules/${parent.id}` : `/courses/${view.course.slug}`;
  const backTitle = parent?.title ?? view.course.title;

  // The lesson's title and text: one heading per page, then the lesson's own words (sanitized with an allowlist when imported and again here, never rendered raw).
  const titleAndText = (
    <>
      <h1 className="text-3xl font-bold leading-tight">{lesson.title}</h1>
      {lesson.body_html && <div className="prose prose-slate prose-lg mt-6 max-w-none dark:prose-invert" dangerouslySetInnerHTML={{ __html: sanitizeLessonHtml(lesson.body_html) ?? "" }} />}
    </>
  );

  return (
    <>
      {preview && (
        <PageBanner>
          {lesson.state === "hidden"
            ? "Draft: this lesson is a draft, so members can't see it at all."
            : "Preview: members see this lesson as “Coming soon” until it's published."}{" "}
          {watchRecorded ? "Your watching is recorded (completion isn't)." : "Progress isn't tracked here."}
        </PageBanner>
      )}

      {!preview && <LessonViewed lessonId={lesson.id} hasVideo={Boolean(video)} />}

      <div className="@container mx-auto w-full max-w-screen-2xl px-6 py-6">
        <nav aria-label="Breadcrumb" className="text-sm text-slate-600 dark:text-slate-400">
          <Link data-track="lesson-breadcrumb-back" href={backHref} className="block truncate hover:underline @pair:hidden">
            ← {backTitle}
          </Link>
          <ol className="hidden flex-wrap items-center gap-x-2 gap-y-1 @pair:flex">
            <li>
              <Link data-track="lesson-breadcrumb-course" href={`/courses/${view.course.slug}`} className="hover:underline">
                {view.course.title}
              </Link>
            </li>
            {(context?.trail ?? []).map((crumb) => (
              <li key={crumb.id} className="flex gap-2">
                <span aria-hidden="true">/</span>
                <Link data-track="lesson-breadcrumb-module" href={`/courses/${view.course.slug}/modules/${crumb.id}`} className="hover:underline">
                  {crumb.title}
                </Link>
              </li>
            ))}
            <li aria-current="page" className="flex gap-2 text-slate-900 dark:text-slate-100">
              <span aria-hidden="true">/</span>
              <span>{lesson.title}</span>
            </li>
          </ol>
        </nav>

        {/* Completion is shared by the player (which sets it at ~90% watched), the button and the next-lesson card. */}
        <LessonCompletionProvider lessonId={lesson.id} initiallyCompleted={completed} readOnlyReason={readOnlyReason}>
        <PlayerTimeProvider>
        <div className="mt-4 grid grid-cols-[minmax(0,1fr)] @outline:grid-cols-[minmax(0,1fr)_22rem]">
          {/* The video and this section's lessons are one component: a dark panel flush against the player, the same height. */}
          {player && (
            <div className="overflow-hidden rounded-2xl bg-neutral-900 shadow-lg ring-1 ring-black/5 dark:ring-white/10 @outline:col-span-2 @outline:grid @outline:grid-cols-[minmax(0,1fr)_22rem]">
              <div>{player}</div>
              {sectionList && (
                <aside className="relative hidden @outline:block">
                  <div className="absolute inset-0 overflow-y-auto">{sectionList}</div>
                </aside>
              )}
            </div>
          )}

          <div className="@outline:col-start-1">
            {shareButton}
            <StepButtons slug={view.course.slug} previous={neighbors.previous} next={neighbors.next} hideOnWide={Boolean(player && sectionList)} />
            {/* Where the list isn't beside the video, it follows it, closed: the way around the section stays one tap away. */}
            {sectionList && section && (
              <details className="group mt-3 overflow-hidden rounded-2xl bg-neutral-900 @outline:hidden">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-5 py-3 text-sm font-semibold text-slate-100 [&::-webkit-details-marker]:hidden">
                  <span>Lessons in this section</span>
                  <span className="flex items-center gap-2 text-xs font-semibold text-slate-400">
                    {section.lessons.length} {section.lessons.length === 1 ? "Lesson" : "Lessons"}
                    <svg aria-hidden="true" viewBox="0 0 20 20" className="h-4 w-4 transition-transform group-open:rotate-180" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="m5 8 5 5 5-5" />
                    </svg>
                  </span>
                </summary>
                {sectionList}
              </details>
            )}
          </div>

          {/* The main action, title and text sit together in one bounded card below the video and its controls, like the Downloads
              card beside it (and Kajabi's). Once the lesson is complete, a preview of the next lesson follows the button. */}
          <article className="mt-6 rounded-xl border border-slate-200 bg-white p-6 @pair:p-8 dark:border-slate-800 dark:bg-slate-900 @outline:col-start-1 @outline:row-start-3 @outline:mr-8">
            {quiz ? (
              <>
                {/* A quiz lesson opens with its title and text, then the questions: the title is what the page is about, so it comes first (a video lesson keeps it under the player and its button). */}
                {titleAndText}
                <div className={lesson.body_html ? "mt-8" : "mt-6"}>
                  <QuizTaker
                    lessonId={lesson.id}
                    questions={quiz.questions}
                    passingPercent={quiz.passingPercent}
                    hideAnswers={quiz.hideAnswers}
                    attempts={quiz.attempts}
                    passedBefore={quiz.passed}
                    readOnlyReason={readOnlyReason}
                    timeZone={isValidTimeZone(quizTimeZone) ? quizTimeZone : ORG_TIMEZONE}
                  />
                </div>
                <NextLessonPreview slug={view.course.slug} next={nextLesson} />
              </>
            ) : (
              <>
                <MarkCompleteButton />
                <NextLessonPreview slug={view.course.slug} next={nextLesson} />
                <div className="mt-8">{titleAndText}</div>
              </>
            )}

            <div className="mt-10 border-t border-slate-200 pt-6 dark:border-slate-800">
              {(neighbors.previous || neighbors.next) && (
                <div className="grid gap-3 @pair:grid-cols-2">
                  {neighbors.previous ? <NeighborCard slug={view.course.slug} lesson={neighbors.previous} direction="previous" /> : <span />}
                  {neighbors.next ? <NeighborCard slug={view.course.slug} lesson={neighbors.next} direction="next" /> : <span />}
                </div>
              )}
              <p className="mt-8 text-center text-sm">
                <Link data-track="lesson-id-view-the-full-course-outline" href={`/courses/${view.course.slug}`} className="text-slate-600 underline hover:text-plum-700 dark:text-slate-400 dark:hover:text-plum-300">
                  View the full course outline
                </Link>
              </p>
            </div>
          </article>

          {/* Downloads: beside the text on a wide screen, after it on a phone ("available below"). The section list stands in for
              the player panel when a lesson has no video. */}
          {(files.length > 0 || (!player && sectionList)) && (
            <div className="mt-6 space-y-4 @outline:col-start-2 @outline:row-start-3">
              {!player && sectionList && <div className="hidden overflow-hidden rounded-2xl bg-neutral-900 @outline:block">{sectionList}</div>}
              <LessonDownloads slug={view.course.slug} lessonId={lesson.id} files={files} />
            </div>
          )}

          {/* An explicit row (the card and downloads sit on row 3): without a video row 1 is free, and auto-placement would pull the comments above the lesson. */}
          {comments && <div data-testid="lesson-comments" className="mt-6 @outline:col-start-1 @outline:row-start-4 @outline:mr-8">{comments}</div>}
        </div>
        </PlayerTimeProvider>
        </LessonCompletionProvider>
      </div>
    </>
  );
}
