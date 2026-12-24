import type { Metadata } from "next";
import { APP_URL } from "@/lib/config";
import { coursePath, lessonPath } from "@/lib/courses/preview-path";
import type { PublicCoursePreview, PublicLessonPreview } from "@/lib/courses/public-preview";

/** A picture's address on this site, or as it is when it is already an absolute address (Kajabi's own, until the copy step has run). */
const absolute = (src: string) => (src.startsWith("/") ? `${APP_URL}${src}` : src);

/** The picture of a preview, as Open Graph describes it; none when there is no thumbnail (the card is then the small `summary`). */
function previewImages(src: string | null, alt: string, size: { width: number; height: number } | null) {
  return src ? [{ url: absolute(src), alt, ...size }] : undefined;
}

/**
 * What a signed-out visitor, a link unfurler (Slack, iMessage) or a social card sees for a course address (`/course-preview/<slug>`, which
 * the proxy rewrites signed-out visits to `/courses/<slug>` to). Not for search engines (a members' course); link unfurlers ignore that.
 * The page's `generateMetadata` and the Demo gallery both call this.
 */
export function coursePreviewMetadata(preview: Pick<PublicCoursePreview, "slug" | "title" | "excerpt" | "thumbnailSrc" | "thumbnailSize">): Metadata {
  const description = preview.excerpt ?? `${preview.title}, a course for Quill & Cup members. Sign in to open it.`;
  const images = previewImages(preview.thumbnailSrc, preview.title, preview.thumbnailSize);
  return {
    title: preview.title,
    description,
    robots: { index: false, follow: false },
    openGraph: { title: preview.title, description, type: "website", url: `${APP_URL}${coursePath(preview.slug)}`, images },
    twitter: { card: images ? "summary_large_image" : "summary", title: preview.title, description, images: images?.map((i) => i.url) },
  };
}

/** The same for a lesson address (`/lesson-preview/<course>/<lesson>`): the lesson's title in its course's, a teaser, and its thumbnail. */
export function lessonPreviewMetadata(preview: Pick<PublicLessonPreview, "courseSlug" | "courseTitle" | "title" | "excerpt" | "thumbnailSrc" | "thumbnailSize">, lessonId: string): Metadata {
  const title = `${preview.title} · ${preview.courseTitle}`;
  const description = preview.excerpt ?? `A lesson in ${preview.courseTitle}. Sign in to watch.`;
  const images = previewImages(preview.thumbnailSrc, preview.title, preview.thumbnailSize);
  return {
    title,
    description,
    robots: { index: false, follow: false },
    openGraph: { title, description, type: "article", url: `${APP_URL}${lessonPath(preview.courseSlug, lessonId)}`, images },
    twitter: { card: images ? "summary_large_image" : "summary", title, description, images: images?.map((i) => i.url) },
  };
}
