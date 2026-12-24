import type { SupabaseClient } from "@supabase/supabase-js";
import { inspectImage } from "@/lib/media/inspect";

/**
 * Pictures in broadcast emails (docs/product/EMAIL_BROADCASTS.md, "Pictures"). They live in the public `broadcast-images` bucket,
 * because a mail app loads them from the web with no sign-in. Only JPEG, PNG and GIF: Outlook for Windows cannot show WebP or AVIF.
 * The object's name is the hash of its bytes, so the same picture is one object and a URL never changes under an email already sent.
 */
export const BROADCAST_IMAGE_BUCKET = "broadcast-images";
export const MAX_BROADCAST_IMAGE_BYTES = 5 * 1024 * 1024;
const MAIL_SAFE = new Set(["image/jpeg", "image/png", "image/gif"]);

export type StoredBroadcastImage = { ok: true; url: string; width: number; height: number } | { ok: false; error: string };

export async function storeBroadcastImage(storage: Pick<SupabaseClient["storage"], "from">, bytes: Buffer): Promise<StoredBroadcastImage> {
  if (bytes.byteLength > MAX_BROADCAST_IMAGE_BYTES) return { ok: false, error: `That picture is larger than ${MAX_BROADCAST_IMAGE_BYTES / (1024 * 1024)} MB. Make it smaller first.` };
  const inspected = await inspectImage(bytes);
  if (!inspected.ok) return { ok: false, error: inspected.error };
  if (!MAIL_SAFE.has(inspected.mime)) return { ok: false, error: "Use a JPEG, PNG or GIF picture: some mail apps cannot show other kinds." };

  const bucket = storage.from(BROADCAST_IMAGE_BUCKET);
  const path = `${inspected.sha256}.${inspected.extension}`;
  const { error } = await bucket.upload(path, bytes, { contentType: inspected.mime, upsert: false, cacheControl: "31536000" });
  // The same bytes uploaded before: the object is already there.
  if (error && !/already exists|duplicate/i.test(error.message)) {
    console.error("[broadcast] Picture upload failed", error.message);
    return { ok: false, error: "The picture could not be saved. Try again." };
  }
  return { ok: true, url: bucket.getPublicUrl(path).data.publicUrl, width: inspected.width, height: inspected.height };
}
