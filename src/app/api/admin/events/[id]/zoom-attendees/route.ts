import { getServiceRepos } from "@/lib/data/server";
import { findZoomAttendeesForEvent } from "@/lib/event-zoom-attendance";
import { requireApiPermission } from "@/lib/supabase/api-auth";
import { NextRequest, NextResponse } from "next/server";

// Read-only: who was in the event's Zoom room and is not on its roster yet, and whether they
// bought a ticket. Nothing is added here; the admin page adds the members staff pick through the
// attendees route (the same permission, the same audit trail).
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireApiPermission(request, "events.manage");
  if (!auth.user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (auth.forbidden) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const { id } = await params;

  // Service role after the permission check: whether someone bought a ticket reads Stripe invoices, which are service role only.
  const repos = getServiceRepos();
  try {
    if (!(await repos.events.byId(id))) return NextResponse.json({ error: "Event not found" }, { status: 404 });
    return NextResponse.json(await findZoomAttendeesForEvent(repos, id));
  } catch (error) {
    console.error("Error finding Zoom attendees for an event:", error);
    return NextResponse.json({ error: "Failed to find the Zoom attendees" }, { status: 500 });
  }
}
