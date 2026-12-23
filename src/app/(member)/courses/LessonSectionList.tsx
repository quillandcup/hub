import Link from "next/link";
import { courseImageUrl } from "@/lib/courses/image-urls";
import type { Outline } from "@/lib/courses/outline";
import LessonSectionRows from "./LessonSectionRows";

interface Props {
  slug: string;
  /** A one-module outline (see lessonSection): the module the lesson is in, with its own lessons. */
  section: Outline;
  completed: Set<string>;
  currentLessonId: string;
  /** Staff: coming-soon lessons open too, as a preview. */
  previewComingSoon?: boolean;
  /** The first lesson of the next module, when there is one: the "Next Module" button goes there. */
  nextModule?: { id: string } | null;
}

/**
 * The lessons of the section (week or module) the current lesson is in, as the panel beside the
 * video: always dark, like the player, so the two read as one component. The caller sizes and
 * scrolls it. A long section shows a window around the current lesson (LessonSectionRows). Lessons that aren't released show dimmed, without a label: the number and the dimming
 * are enough here.
 */
export default function LessonSectionList({ slug, section, completed, currentLessonId, previewComingSoon, nextModule }: Props) {
  const node = section.modules[0];
  const lessons = section.lessons;
  return (
    // The list block is a shade lighter than the panel around it, so where the list ends and the empty
    // panel carries on below it reads as a slightly different tone (as in Kajabi's).
    <nav aria-label="Lessons in this section" className="bg-neutral-800/60 pb-5 text-slate-100">
      <div className="flex items-baseline justify-between gap-3 px-5 py-4">
        <h2 className="font-semibold leading-snug">{node.module.title}</h2>
        <span className="shrink-0 text-xs font-semibold text-slate-400">
          {lessons.length} {lessons.length === 1 ? "Lesson" : "Lessons"}
        </span>
      </div>
      <LessonSectionRows
        slug={slug}
        currentLessonId={currentLessonId}
        rows={lessons.map((lesson) => ({
          id: lesson.id,
          title: lesson.title,
          thumbnail: courseImageUrl(lesson.thumbnail_url),
          quiz: Boolean(lesson.quiz),
          completed: completed.has(lesson.id),
          openable: lesson.state === "open" || !!previewComingSoon,
        }))}
      />
      {nextModule && (
        <div className="mt-4 flex justify-center">
          <Link
            href={`/courses/${slug}/lessons/${nextModule.id}`}
            data-track="lesson-next-module"
            className="rounded bg-white/10 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-white/20"
          >
            Next Module
          </Link>
        </div>
      )}
    </nav>
  );
}
