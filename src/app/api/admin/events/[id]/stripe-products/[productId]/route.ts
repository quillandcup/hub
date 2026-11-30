import { createRepos } from "@/lib/data/repos";
import { requireApiPermission } from "@/lib/supabase/api-auth";
import { NextRequest, NextResponse } from "next/server";

// Unlinking a Stripe product leaves the attendees it helped add where they are.
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string; productId: string }> }
) {
  const auth = await requireApiPermission(request, "events.manage");
  if (!auth.user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (auth.forbidden) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const { id, productId } = await params;

  try {
    const removed = await createRepos(auth.supabase).events.unlinkStripeProduct(id, productId);
    if (!removed) return NextResponse.json({ error: "That Stripe product is not linked to this event" }, { status: 404 });
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("Error unlinking event Stripe product:", error);
    return NextResponse.json({ error: "Failed to unlink the Stripe product" }, { status: 500 });
  }
}
