import { MUX_BACKGROUND_RENDITION, MUX_STREAM_URL } from "@/lib/config";

/**
 * A Section's looping background video (docs/product/LANDING_PAGES.md, "Section options"): a clip on Mux with a PUBLIC playback id,
 * because a landing page is public and a marketing clip has nothing to protect. The course videos are signed and never go through here.
 *
 * It plays the clip's MP4 file (`<id>/highest.mp4`, up to 1080p) in a plain `<video>`, not the HLS stream: a short, muted loop
 * behind words gains nothing from adaptive streaming, and the file works in every browser's `<video>` with no player script to load
 * (HLS needs a script outside Safari). The cost is that the asset needs the MP4 file, which Mux makes after the stream is ready
 * (static renditions); until it exists the section simply shows its picture.
 */

/** A Mux playback id: letters and digits only (what `parseEmbed` accepts for the Video block too). */
const PLAYBACK_ID = /^[A-Za-z0-9]{8,100}$/;

/** The playback id in `value` (trimmed), or null when it is empty or not a Mux playback id. Never builds an address from anything else. */
export function muxPlaybackId(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const id = value.trim();
  return PLAYBACK_ID.test(id) ? id : null;
}

/** Where a background clip plays from, built from the playback id alone; null for a value that is not one. */
export function backgroundVideoSrc(value: unknown): string | null {
  const id = muxPlaybackId(value);
  return id ? `${MUX_STREAM_URL}/${id}/${MUX_BACKGROUND_RENDITION}` : null;
}
