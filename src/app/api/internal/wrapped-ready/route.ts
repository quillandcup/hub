import { NextRequest, NextResponse } from "next/server";
import { clock } from "@/lib/clock";
import { createRepos } from "@/lib/data/repos";
import { membersWithFeature, membersWithFeatureForOutreach } from "@/lib/features.server";
import { requireApiPermission } from "@/lib/supabase/api-auth";
import { createServiceRoleClient } from "@/lib/supabase/service";
import { defaultWrappedYear, wrappedYears } from "@/lib/wrapped";
import { membersWithSomethingToShow } from "@/lib/wrapped-data";
import { sendWrappedReady } from "@/lib/wrapped-notify";

export const maxDuration = 300;

/**
 * The one-time "your year is ready" message (src/lib/wrapped-notify.ts, docs/product/WRAPPED.md, "The notification"). It is run by an
 * admin, by opening the URL (optionally `?year=2026`); it is not on a schedule, so nothing is sent until someone runs it. Idempotent: a
 * member is claimed per year in `notification_log`, so a second run sends only what the first did not. Only members who can open the
 * page (`wrapped` flag) and have something in their year are told, and the `wrapped_notifications` flag says who gets it for real; for everyone else it only logs.
 */
export async function GET(request: NextRequest) {
  const auth = await requireApiPermission(request, "system.internal.run");
  if (!auth.user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (auth.forbidden) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const now = new Date(clock.now());
  const asked = Number(request.nextUrl.searchParams.get("year"));
  const year = wrappedYears(now).includes(asked) ? asked : defaultWrappedYear(now);

  // The claims and the members' contact details are service-role only, whoever asked.
  const repos = createRepos(createServiceRoleClient());
  const result = await sendWrappedReady(repos, {
    year,
    canOpen: (memberIds) => membersWithFeature(repos, "wrapped", memberIds),
    withSomething: (memberIds) => membersWithSomethingToShow(repos, memberIds, year, now),
    liveFor: (memberIds) => membersWithFeatureForOutreach(repos, "wrapped_notifications", memberIds),
  });
  console.log("[wrapped-ready]", { year, ...result });
  return NextResponse.json({ year, ...result });
}
