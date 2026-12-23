import { NextRequest, NextResponse } from "next/server";
import { CHANNELS, isChannelId, type ChannelId } from "@/lib/channels";
import { clock } from "@/lib/clock";
import { createRepos } from "@/lib/data/repos";
import { membersWithFeature, membersWithFeatureForOutreach } from "@/lib/features.server";
import { requireApiPermission } from "@/lib/supabase/api-auth";
import { createServiceRoleClient } from "@/lib/supabase/service";
import { defaultPennedYear, pennedYears } from "@/lib/penned";
import { membersWithSomethingToShow } from "@/lib/penned-data";
import { sendPennedReady } from "@/lib/penned-notify";

export const maxDuration = 300;

/**
 * The one-time "your year is ready" message (src/lib/penned-notify.ts, docs/product/PENNED.md, "The notification"). It is run by an
 * admin, by opening the URL (optionally `?year=2026`); it is not on a schedule, so nothing is sent until someone runs it. Idempotent: a
 * member is claimed per year in `notification_log`, so a second run sends only what the first did not. Only members who can open the
 * page (`penned` flag) and have something in their year are told, and the `penned_notifications` flag says who gets it for real; for everyone else it only logs.
 * `?channels=in_app` (comma separated: slack, in_app, email) limits this run to those channels; a member told that way is claimed for the year.
 */
export async function GET(request: NextRequest) {
  const auth = await requireApiPermission(request, "system.internal.run");
  if (!auth.user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (auth.forbidden) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const channelsParam = request.nextUrl.searchParams.get("channels");
  let channels: ChannelId[] | undefined;
  if (channelsParam !== null) {
    const ids = channelsParam.split(",").map((c) => c.trim());
    const bad = ids.filter((c) => !isChannelId(c));
    if (bad.length > 0 || ids.length === 0) {
      return NextResponse.json({ error: `Invalid channels: ${bad.map((c) => JSON.stringify(c)).join(", ") || '""'}. Use a comma separated list of: ${CHANNELS.map((c) => c.id).join(", ")}.` }, { status: 400 });
    }
    channels = [...new Set(ids as ChannelId[])];
  }

  const now = new Date(clock.now());
  const asked = Number(request.nextUrl.searchParams.get("year"));
  const year = pennedYears(now).includes(asked) ? asked : defaultPennedYear(now);

  // The claims and the members' contact details are service-role only, whoever asked.
  const repos = createRepos(createServiceRoleClient());
  const result = await sendPennedReady(repos, {
    year,
    channels,
    canOpen: (memberIds) => membersWithFeature(repos, "penned", memberIds),
    withSomething: (memberIds) => membersWithSomethingToShow(repos, memberIds, year, now),
    liveFor: (memberIds) => membersWithFeatureForOutreach(repos, "penned_notifications", memberIds),
  });
  console.log("[penned-ready]", { year, channels: channels ?? "all", ...result });
  return NextResponse.json({ year, channels: channels ?? "all", ...result });
}
