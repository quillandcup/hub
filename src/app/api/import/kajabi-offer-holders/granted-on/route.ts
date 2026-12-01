import { requireApiPermission } from "@/lib/supabase/api-auth";
import { createServiceRoleClient } from "@/lib/supabase/service";
import { createRepos } from "@/lib/data/repos";
import { applyGrantedOn, findGrantDateTargets, MAX_GRANTED_ON_ENTRIES } from "@/lib/courses/granted-on";
import { NextRequest, NextResponse } from "next/server";

export const maxDuration = 300;

/**
 * The real day an offer was granted, for holders with no purchase (docs/product/COURSES.md, "Access from held offers").
 * Kajabi's API does not return it; the capture script (`npm run courses:content -- --course <id> --grant-dates`) reads it
 * from each contact's Products tab in the logged-in browser. Counts and Kajabi ids only: no names, no emails.
 *
 * `GET ?course=<kajabi course id>`: the course, and the contact ids that still need a date (live holder of one of its
 * offers, no active purchase of any of them, no `granted_on` yet), with counts of the rest.
 *
 * `POST { course, dates: [{ contactId, grantedOn: "YYYY-MM-DD" }], dryRun }`: writes `granted_on` of those holders' live
 * rows for the course's offers, and nothing else. A dry run (the default) only counts. Dates are validated (a real day,
 * 2015 or later, not after today in the org's timezone); a contact that is not a live holder of the course is refused;
 * the same contact with two different days is refused. Idempotent; a date different from the stored one replaces it and
 * is counted as `changed`. It changes access only on the next `/api/process/courses` run (or the Kajabi sync).
 */
async function guard(request: NextRequest) {
  const auth = await requireApiPermission(request, "data.pipeline.run");
  if (!auth.user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (auth.forbidden) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  return null;
}

export async function GET(request: NextRequest) {
  const denied = await guard(request);
  if (denied) return denied;
  const course = request.nextUrl.searchParams.get("course")?.trim();
  if (!course) return NextResponse.json({ error: "course (a Kajabi course id) is required" }, { status: 400 });
  try {
    const targets = await findGrantDateTargets(createRepos(createServiceRoleClient()), course);
    if (!targets) return NextResponse.json({ error: "Not a live Kajabi course" }, { status: 404 });
    return NextResponse.json({ success: true, ...targets });
  } catch (error: any) {
    console.error("Grant date targets failed:", error);
    return NextResponse.json({ error: error.message || "Grant date targets failed" }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  const denied = await guard(request);
  if (denied) return denied;

  let body: { course?: unknown; dates?: unknown; dryRun?: unknown };
  try {
    body = JSON.parse(await request.text());
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  if (!body || typeof body.course !== "string" || body.course.trim() === "") {
    return NextResponse.json({ error: "course (a Kajabi course id) is required" }, { status: 400 });
  }
  if (!Array.isArray(body.dates)) return NextResponse.json({ error: "dates must be a list" }, { status: 400 });
  if (body.dates.length > MAX_GRANTED_ON_ENTRIES) {
    return NextResponse.json({ error: `At most ${MAX_GRANTED_ON_ENTRIES} dates per request` }, { status: 400 });
  }
  const dryRun = body.dryRun !== false;

  try {
    const result = await applyGrantedOn(createRepos(createServiceRoleClient()), body.course.trim(), body.dates, { dryRun });
    if (!result) return NextResponse.json({ error: "Not a live Kajabi course" }, { status: 404 });
    return NextResponse.json({ success: true, ...result });
  } catch (error: any) {
    console.error("Granted-on write failed:", error);
    return NextResponse.json({ error: error.message || "Granted-on write failed" }, { status: 500 });
  }
}
