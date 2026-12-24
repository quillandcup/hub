import { requireApiPermission } from "@/lib/supabase/api-auth";
import { createServiceRoleClient } from "@/lib/supabase/service";
import { CourseProgressError, importKajabiLessonProgress } from "@/lib/courses/progress-import";
import { NextRequest, NextResponse } from "next/server";
import { createRepos } from "@/lib/data/repos";

export const maxDuration = 300;

/**
 * Bronze Kajabi per-lesson progress -> Silver `lesson_progress` (docs/product/COURSES.md, "Importing Kajabi per-lesson
 * progress"). Body: `{ "course": "self-editing-academy", "dryRun": true }`; `course` is the Silver slug (omit it
 * for every Kajabi course); `dryRun` counts without writing.
 *
 * Union of Kajabi and the Hub: for any existing member (with or without course access) it adds a completed row where
 * there is none and completes a started, not-yet-imported row, marked imported; it never lowers or removes Hub
 * progress and never re-applies a lesson the member un-completed after an import (see `importKajabiLessonProgress`).
 * The caller is checked as an admin, then the writes use the service role.
 */
export async function POST(request: NextRequest) {
  const auth = await requireApiPermission(request, "data.pipeline.run");
  if (!auth.user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (auth.forbidden) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const body = await request.json().catch(() => undefined);
  if (body === undefined) return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });

  const courseSlug = typeof body?.course === "string" && body.course ? body.course : undefined;
  const dryRun = body?.dryRun === true;

  try {
    const result = await importKajabiLessonProgress(createRepos(createServiceRoleClient()), { courseSlug, dryRun });
    return NextResponse.json({ success: true, ...result });
  } catch (error: any) {
    if (error instanceof CourseProgressError) return NextResponse.json({ error: error.message }, { status: error.status });
    console.error("Course progress import failed:", error);
    return NextResponse.json({ error: error.message || "Processing failed" }, { status: 500 });
  }
}
