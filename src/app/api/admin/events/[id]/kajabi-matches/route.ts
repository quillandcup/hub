import { getServiceRepos } from "@/lib/data/server";
import { findKajabiMatchesForEvent } from "@/lib/kajabi-event-matching";
import { contactOfferIds, createKajabiClient } from "@/lib/kajabi/client";
import { requireApiPermission } from "@/lib/supabase/api-auth";
import { NextRequest, NextResponse } from "next/server";

/** Reads a contact's offers live from Kajabi; none when Kajabi isn't configured here (then nobody is looked up). */
function kajabiOfferLookup() {
  try {
    const kajabi = createKajabiClient();
    return async (kajabiContactId: string) => contactOfferIds(await kajabi.fetchContactWithAttachments(kajabiContactId));
  } catch {
    return undefined;
  }
}

// `?grants=1` also asks Kajabi live whether attendees with no purchase hold the offer; without it
// (page load) no Kajabi call is made at all.
// Read-only: who bought this event's linked Kajabi offers and is not an attendee yet, purchases
// whose buyer has no member, and attendees with no ticket on record (asked of Kajabi whether it holds the offer: a grant leaves no purchase). Nothing is added here;
// the admin page adds the buyers they pick through the attendees route.
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireApiPermission(request, "events.manage");
  if (!auth.user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (auth.forbidden) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const { id } = await params;

  // Service role after the permission check: the matches read Stripe invoices and charges, which
  // are service role only (bronze.stripe_charges has no grant for signed-in users).
  const repos = getServiceRepos();
  try {
    if (!(await repos.events.byId(id))) return NextResponse.json({ error: "Event not found" }, { status: 404 });
    const grants = request.nextUrl.searchParams.get("grants") === "1";
    return NextResponse.json(await findKajabiMatchesForEvent(repos, id, grants ? kajabiOfferLookup() : undefined, { skipGrants: !grants }));
  } catch (error) {
    console.error("Error finding Kajabi matches for an event:", error);
    return NextResponse.json({ error: "Failed to find Kajabi matches" }, { status: 500 });
  }
}
