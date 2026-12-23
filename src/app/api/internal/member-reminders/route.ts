import { NextRequest, NextResponse } from "next/server";
import { createServiceRoleClient } from "@/lib/supabase/service";
import { bearerMatches } from "@/lib/webhook-auth";
import { withCronHeartbeat } from "@/lib/cron-heartbeats";
import { sendMemberReminders } from "@/lib/member-reminders";
import { createRepos } from "@/lib/data/repos";

// Triggered hourly by the Supabase pg_cron job `send-member-reminders`
// (created in 20261105000000 as send-onboarding-nudges, renamed in
// supabase/migrations/20261106000000_member_reminders_rename.sql).
export const maxDuration = 60;

/**
 * Member reminders: newcomers introduce themselves in #start-here, and members without a prickle
 * coming up are asked to schedule one (src/lib/member-reminders.ts). Each member's reminders go out in
 * their own hour, so most runs send nothing.
 */
export async function POST(request: NextRequest) {
  return withCronHeartbeat("member-reminders", await runMemberReminders(request));
}

async function runMemberReminders(request: NextRequest): Promise<NextResponse> {
  const auth = request.headers.get("authorization");
  const expected = process.env.CRON_INTERNAL_SECRET;
  if (!bearerMatches(expected, auth)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const supabase = createServiceRoleClient();
  const result = await sendMemberReminders(createRepos(supabase), new Date());
  return NextResponse.json(result);
}
