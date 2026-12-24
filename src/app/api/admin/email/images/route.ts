import { NextRequest, NextResponse } from "next/server";
import { requireActionPermission } from "@/lib/admin-auth";
import { MAX_BROADCAST_IMAGE_BYTES, storeBroadcastImage } from "@/lib/email-broadcast-images";
import { createServiceRoleClient } from "@/lib/supabase/service";

/**
 * A picture for a broadcast email (docs/product/EMAIL_BROADCASTS.md). Multipart form data with `file` (JPEG, PNG or GIF, at most 5 MB).
 * Answers `{ url }`, the public address the editor puts in the email, or `{ error }`. A route and not a server action because the
 * upload outgrows an action's default body limit; the permission check is the one actions use (`email.send`).
 */
export async function POST(request: NextRequest) {
  const auth = await requireActionPermission("email.send");
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.error === "Not authenticated" ? 401 : 403 });

  const declared = Number(request.headers.get("content-length") ?? "0");
  if (declared > MAX_BROADCAST_IMAGE_BYTES + 64 * 1024) return NextResponse.json({ error: "That picture is too large. Make it smaller first." }, { status: 413 });
  const form = await request.formData().catch(() => undefined);
  const file = form?.get("file");
  if (!(file instanceof File) || file.size === 0) return NextResponse.json({ error: "Choose a picture." }, { status: 400 });

  const stored = await storeBroadcastImage(createServiceRoleClient().storage, Buffer.from(await file.arrayBuffer()));
  if (!stored.ok) return NextResponse.json({ error: stored.error }, { status: 400 });
  return NextResponse.json({ url: stored.url, width: stored.width, height: stored.height });
}
