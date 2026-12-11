import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requireCoursesPage } from "@/lib/courses/caller";
import { canOpenLessons, loadCourseView } from "@/lib/courses/member";
import { redirectOldCourseAddress } from "@/lib/courses/address-redirect";
import { createServiceRoleClient } from "@/lib/supabase/service";
import { SUPPORT_EMAIL } from "@/lib/config";
import PageBanner from "@/components/PageBanner";
import CourseOutline from "../CourseOutline";
import { courseTitle } from "@/lib/courses/page-title";
import { courseImageUrl } from "@/lib/courses/image-urls";
import { formatCourseDate } from "@/lib/courses/format";
import { createRepos } from "@/lib/data/repos";
import { effectiveMemberHasFeature, getUserFeaturePreviews } from "@/lib/features.server";

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  return { title: await courseTitle(slug, () => []) };
}

export default async function CoursePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const caller = await requireCoursesPage();
  const repos = createRepos(createServiceRoleClient());
  const view = await loadCourseView(repos, slug, caller.scope);
  if (!view) {
    // An address the course used to have goes to its current one.
    await redirectOldCourseAddress(repos, slug, caller.scope, "");
    notFound();
  }

  const { course, access, outline, completed, progress } = view;

  // A friendly page, not a 404: someone who just bought it, or was linked to it, needs to know what to do.
  if (access.kind === "upcoming") {
    return (
      <div className="container mx-auto max-w-2xl px-6 py-8">
        <h1 className="mb-2 text-3xl font-bold">{course.title}</h1>
        <div className="mt-6 rounded-lg border border-slate-200 bg-white p-6 text-sm text-slate-700 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300">
          <p className="font-medium">You&apos;re in. This course opens on {formatCourseDate(access.startsAt)}.</p>
          <p className="mt-2">Your access starts then, and runs for the full length of the course from that day.</p>
          <Link data-track="course-back-to-your-courses" href="/courses" className="mt-4 inline-block underline">
            Back to your courses
          </Link>
        </div>
      </div>
    );
  }

  if (!outline || !progress) {
    return (
      <div className="container mx-auto max-w-2xl px-6 py-8">
        <h1 className="mb-2 text-3xl font-bold">{course.title}</h1>
        <div className="mt-6 rounded-lg border border-slate-200 bg-white p-6 text-sm text-slate-700 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300">
          <p className="font-medium">You don&apos;t have access to this course yet.</p>
          <p className="mt-2">
            If you&apos;ve just bought it, it can take a little while to show up here. If it&apos;s been a day or more, or you think you
            should already have it, email <a data-track="course-contact-support" className="underline" href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a> and we&apos;ll sort it out.
          </p>
          <Link data-track="course-back-to-your-courses-2" href="/courses" className="mt-4 inline-block underline">
            Back to your courses
          </Link>
        </div>
      </div>
    );
  }

  const canOpen = canOpenLessons(access);
  const started = progress.completed > 0;
  const percent = progress.available > 0 ? Math.round((progress.completed / progress.available) * 100) : 0;

  const thumbnail = courseImageUrl(course.thumbnail_url);
  const hero = courseImageUrl(course.hero_url);
  const buttonLabel = progress.allDone ? "Review" : started ? "Continue" : "Start";

  // Comment counts beside the lessons (flag `lesson_comments`), only where the comments themselves can be opened.
  const commentCounts =
    canOpen && (await effectiveMemberHasFeature("lesson_comments", caller.identity, await getUserFeaturePreviews(caller.userId)))
      ? await repos.courseComments.outlineCounts(course.id, caller.identity.memberId)
      : undefined;

  return (
    <div>
      {course.is_draft && <PageBanner>This course is a draft: only staff can see it. Publish it from its admin page when it is ready for members.</PageBanner>}
      <header className="relative isolate overflow-hidden bg-plum-700 px-6 py-12 text-center text-white">
        {hero && (
          <>
            {/* The Kajabi banner, under a dark overlay so the white title stays readable. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={hero} alt="" className="absolute inset-0 -z-raised h-full w-full object-cover" />
            <div aria-hidden="true" className="absolute inset-0 -z-raised bg-black/60" />
          </>
        )}
        <div className="mx-auto max-w-3xl">
          <Link data-track="course-breadcrumb-courses" href="/courses" className="text-sm text-plum-100 hover:underline">
            ← Courses
          </Link>
          <h1 className="mt-2 text-3xl font-bold">{course.title}</h1>
          {course.description && <p className="mt-3 whitespace-pre-line text-sm leading-relaxed text-plum-50">{course.description}</p>}
          {canOpen && progress.continueLessonId && (
            <Link data-track="course-continue"
              href={`/courses/${course.slug}/lessons/${progress.continueLessonId}`}
              className="mt-6 inline-block rounded bg-white px-6 py-2.5 text-sm font-semibold text-plum-700 hover:bg-plum-50"
            >
              {buttonLabel}
            </Link>
          )}
        </div>
      </header>

      <div className="@container">
      <div className="container mx-auto grid max-w-5xl gap-6 px-6 py-8 @split:grid-cols-[1fr_18rem]">
        <div>
          {access.kind === "ended" && (
            <p role="status" className="mb-4 rounded-lg bg-slate-100 p-4 text-sm text-slate-700 dark:bg-slate-800 dark:text-slate-200">
              Your access ended on {formatCourseDate(access.endsAt)}. Your progress is saved below, but the lessons are closed.
            </p>
          )}
          <CourseOutline
            slug={course.slug}
            outline={outline}
            completed={completed}
            canOpen={canOpen}
            previewComingSoon={caller.scope.isAdminActing}
            commentCounts={commentCounts}
            showUnanswered={caller.scope.isAdminActing}
          />
        </div>

        <aside className="order-first @split:order-none">
          <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm @split:sticky @split:top-6 dark:border-slate-800 dark:bg-slate-900">
            {thumbnail && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={thumbnail} alt="" className="block w-full" />
            )}
            <div className="p-5">
            <div
              role="progressbar"
              aria-label="Course progress"
              aria-valuemin={0}
              aria-valuemax={progress.available}
              aria-valuenow={progress.completed}
              className="h-2 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-700"
            >
              <div className="h-full bg-plum-600" style={{ width: `${percent}%` }} />
            </div>
            <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">
              {progress.completed} of {progress.available} available {progress.available === 1 ? "lesson" : "lessons"} done
            </p>
            {access.kind === "open" && access.endsAt && (
              <p className="mt-2 text-xs text-slate-600 dark:text-slate-400">Your access runs until {formatCourseDate(access.endsAt)}.</p>
            )}
            </div>
          </div>
        </aside>
      </div>
      </div>
    </div>
  );
}
