"use server";

import { requireActionPermission, type ActionAuth } from "@/lib/admin-auth";
import { withAction } from "@/lib/analytics/server";
import { getEffectiveIdentity } from "@/lib/sudo";
import { createServiceRoleClient } from "@/lib/supabase/service";
import { sendTestCheckinDM, type CheckinDMKind } from "@/lib/prickle-checkin-dms";
import { prickleTitle } from "@/lib/domain/prickle";
import { createRepos } from "@/lib/data/repos";
import { applyPrickleEdits, type PrickleEdits } from "@/lib/prickle-edits";
import { revalidatePath } from "next/cache";
import type { Db } from "@/lib/data/db";
import { isId } from "@/lib/ids";
import { normalizeZoomMeetingId } from "@/lib/zoom-pins";
import { triggerAttendanceReprocessing } from "@/lib/processing/trigger";

/**
 * Sends the signed-in admin a test check-in or check-out DM for this prickle, to see what members
 * get without waiting for the cron (see sendTestCheckinDM). Always to the admin's own Slack and
 * email: refused in sudo, so a test can't land in a member's inbox.
 */
export async function sendTestPrickleDM(prickleId: string, kind: CheckinDMKind) {
  const auth = await requireActionPermission("prickle.test_dms");
  if (!auth.ok) return { error: auth.error };
  if (kind !== "prickle_checkin" && kind !== "prickle_checkout") return { error: "Unknown DM kind" };

  const identity = await getEffectiveIdentity(auth.user);
  if (!identity) return { error: "Your account has no member record to send to." };
  if (identity.isSudo) return { error: "Exit sudo first: test sends go to your own Slack and email." };

  const prickle = await createRepos(auth.supabase).prickles.byId(prickleId);
  const type = prickle?.type;
  if (!prickle || !type?.name) return { error: "Prickle not found" };

  // Service role for the Slack user match (bronze.slack_users), as the cron does; every query is
  // scoped to the admin's own member id.
  const result = await sendTestCheckinDM(
    createRepos(createServiceRoleClient()),
    identity.memberId,
    { id: prickle.id, typeName: type.name, title: prickleTitle(prickle) },
    kind
  );
  return "error" in result ? { error: result.error } : { success: true as const, delivered: result.delivered, skipped: result.skipped, failed: result.failed };
}

/**
 * Saves an admin's edit of a calendar prickle from the prickle page. The work is `applyPrickleEdits`, which the
 * event page uses too, so the two pages edit the same decision (see there).
 */
export async function updatePrickle(prickleId: string, edits: PrickleEdits) {
  const auth = await requireActionPermission("prickle.edit");
  if (!auth.ok) return { error: auth.error };

  const result = await applyPrickleEdits(auth.supabase, prickleId, edits);
  if (!result.ok) return { error: result.error };

  revalidatePath(`/admin/prickles/${prickleId}`);
  return { success: true as const };
}

type ZoomLinkResult = { success: true; changed: boolean; reprocessError?: string } | { error: string };

/**
 * The stretch of time a pin change touches: the prickle's own span, widened over every imported occurrence of the link (a pin is
 * keyed by the link, so its other days change too). Attendance is rebuilt from Bronze for that range.
 */
async function reprocessForPin(supabase: Db, prickle: { startTime: string; endTime: string }, zoomMeetingId: string): Promise<string | null> {
  const zoom = createRepos(supabase).zoom;
  let from = prickle.startTime;
  let to = prickle.endTime;
  try {
    for (const account of await zoom.accounts()) {
      const span = await zoom.meetingSpan({ zoomAccount: account.id, scope: "series", zoomKey: zoomMeetingId });
      if (!span) continue;
      if (span.from < from) from = span.from;
      if (span.to > to) to = span.to;
    }
    await triggerAttendanceReprocessing({ from: new Date(from), to: new Date(to) });
    return null;
  } catch (error) {
    console.error("Error reprocessing attendance after a Zoom link pin change:", error);
    return error instanceof Error ? error.message : String(error);
  }
}

/**
 * Pins a Zoom meeting link to a calendar prickle: attendance of that link counts only for the prickles it is pinned to, and the
 * prickle counts only the links pinned to it (src/lib/zoom-pins.ts). `input` is what staff paste, a Zoom link or a meeting id.
 * Written as the signed-in admin, so the Activity Log names them, and followed by an attendance rebuild for the time it touches.
 */
async function pinZoomLinkImpl(auth: Extract<ActionAuth, { ok: true }>, prickleId: string, input: string): Promise<ZoomLinkResult> {
  if (!isId(prickleId, "prkl")) return { error: "Prickle not found" };

  const zoomMeetingId = normalizeZoomMeetingId(input);
  if (!zoomMeetingId) return { error: "That doesn't look like a Zoom link or meeting ID. Paste the full link, or the 9 to 11 digit meeting ID." };

  const prickle = await createRepos(auth.supabase).prickles.byId(prickleId);
  if (!prickle) return { error: "Prickle not found" };
  if (!prickle.calendarEventId) return { error: "Only a prickle from the calendar can have a Zoom link pinned" };

  let changed: boolean;
  try {
    changed = await createRepos(auth.supabase).zoom.addMeetingPin({ zoomMeetingId, prickleId, createdBy: auth.user.id });
  } catch (error) {
    console.error("Error pinning a Zoom link to a prickle:", error);
    return { error: "Couldn't save the Zoom link. Try again." };
  }
  revalidatePath(`/admin/prickles/${prickleId}`);
  if (!changed) return { success: true, changed: false };

  const reprocessError = await reprocessForPin(auth.supabase, prickle, zoomMeetingId);
  return reprocessError ? { success: true, changed, reprocessError } : { success: true, changed };
}

/** Takes a pinned Zoom link off a prickle and rebuilds the attendance it touched: both go back to matching by time. */
async function unpinZoomLinkImpl(auth: Extract<ActionAuth, { ok: true }>, prickleId: string, zoomMeetingId: string): Promise<ZoomLinkResult> {
  if (!isId(prickleId, "prkl")) return { error: "Prickle not found" };
  const id = normalizeZoomMeetingId(zoomMeetingId);
  if (!id) return { error: "That doesn't look like a Zoom meeting ID" };

  const prickle = await createRepos(auth.supabase).prickles.byId(prickleId);
  if (!prickle) return { error: "Prickle not found" };

  let changed: boolean;
  try {
    changed = await createRepos(auth.supabase).zoom.removeMeetingPin({ zoomMeetingId: id, prickleId });
  } catch (error) {
    console.error("Error removing a Zoom link pin from a prickle:", error);
    return { error: "Couldn't remove the Zoom link. Try again." };
  }
  revalidatePath(`/admin/prickles/${prickleId}`);
  if (!changed) return { success: true, changed: false };

  const reprocessError = await reprocessForPin(auth.supabase, prickle, id);
  return reprocessError ? { success: true, changed, reprocessError } : { success: true, changed };
}

// Usage analytics: each action records whether it worked (src/lib/analytics/server.ts).
/** Pins a Zoom link (a pasted link or meeting id) to a calendar prickle and rebuilds the attendance it touches. */
export async function pinZoomLink(prickleId: string, input: string): Promise<ZoomLinkResult> {
  const auth = await requireActionPermission("prickle.zoom_link");
  if (!auth.ok) return { error: auth.error };
  return withAction("zoom_link_pinned", () => pinZoomLinkImpl(auth, prickleId, input));
}

/** Takes a pinned Zoom link off a prickle and rebuilds the attendance it touched. */
export async function unpinZoomLink(prickleId: string, zoomMeetingId: string): Promise<ZoomLinkResult> {
  const auth = await requireActionPermission("prickle.zoom_link");
  if (!auth.ok) return { error: auth.error };
  return withAction("zoom_link_unpinned", () => unpinZoomLinkImpl(auth, prickleId, zoomMeetingId));
}
