import Mux from "@mux/ts";
import { VERSION as MUX_SDK_VERSION } from "@mux/ts/version";
import { OUTBOUND_USER_AGENT } from "@/lib/config";
import type { CourseMuxApi } from "@/lib/courses/media";

/**
 * Mux helper for course videos (docs/product/COURSES.md, "Video"). Assets use a signed playback policy,
 * so nothing plays without a token minted here after the caller's access check.
 */

export type MuxVideoQuality = "basic" | "plus" | "premium";

/** The token types one lesson view needs. A token only works for its own type. */
const PLAYBACK_TOKEN_TYPES = ["video", "thumbnail", "storyboard"] as const;

export function createMuxClient(): Mux {
  return new Mux({
    tokenId: process.env.MUX_TOKEN_ID,
    tokenSecret: process.env.MUX_TOKEN_SECRET,
    jwtSigningKey: process.env.MUX_SIGNING_KEY_ID,
    jwtPrivateKey: process.env.MUX_SIGNING_KEY_PRIVATE,
    webhookSecret: process.env.MUX_WEBHOOK_SECRET,
    // `defaultHeaders` replaces the SDK's own `User-Agent` (`Mux/JS <version>`), so keep that clause after ours.
    defaultHeaders: { "User-Agent": `${OUTBOUND_USER_AGENT} Mux/JS ${MUX_SDK_VERSION}` },
  });
}

/**
 * Create an asset from a URL Mux can fetch (a short-lived link). `videoId` is our `videos.id`,
 * kept on the asset as `passthrough` so a webhook can be traced back even before we've saved the
 * asset id. Playback is signed and capped at 1080p; free auto-captions stay off (the existing
 * videos have captions burned in).
 */
export async function createVideoAsset(
  mux: Mux,
  opts: { url: string; videoId: string; quality: MuxVideoQuality },
): Promise<{ assetId: string }> {
  const asset = await mux.video.assets.create({
    inputs: [{ url: opts.url }],
    playback_policies: ["signed"],
    video_quality: opts.quality,
    max_resolution_tier: "1080p",
    passthrough: opts.videoId,
  });
  return { assetId: asset.id };
}

/**
 * A direct upload: a one-use address the browser sends the file to, so the video never passes through
 * our server. Mux makes the asset when the upload completes (same signed playback and size cap as
 * {@link createVideoAsset}); `corsOrigin` is the page the upload starts from.
 */
export async function createDirectUpload(
  mux: Mux,
  opts: { corsOrigin: string; quality: MuxVideoQuality },
): Promise<{ uploadId: string; url: string }> {
  const upload = await mux.video.uploads.create({
    cors_origin: opts.corsOrigin,
    new_asset_settings: { playback_policies: ["signed"], video_quality: opts.quality, max_resolution_tier: "1080p" },
  });
  if (!upload.url) throw new Error("Mux created an upload with no address");
  return { uploadId: upload.id, url: upload.url };
}

export interface MuxUploadStatus {
  status: "waiting" | "asset_created" | "failed";
  /** The asset Mux made from the file, once the upload is complete. */
  assetId?: string;
}

/** A direct upload's current state, read from Mux (what the webhook would have said). */
export async function getUploadStatus(mux: Mux, uploadId: string): Promise<MuxUploadStatus> {
  const upload = await mux.video.uploads.retrieve(uploadId);
  if (upload.status === "asset_created" && upload.asset_id) return { status: "asset_created", assetId: upload.asset_id };
  return { status: upload.status === "waiting" ? "waiting" : "failed" };
}

/** The upload and asset a `video.upload.asset_created` webhook links, or null for any other event. */
export function uploadAssetFromEvent(event: { type: string; data?: unknown }): { uploadId: string; assetId: string } | null {
  if (event.type !== "video.upload.asset_created") return null;
  const data = event.data as { id?: string; asset_id?: string } | undefined;
  return data?.id && data.asset_id ? { uploadId: data.id, assetId: data.asset_id } : null;
}

/** Whether a Mux client error is "not found" (the track or asset is already gone). */
const isNotFound = (error: unknown) => (error as { status?: number } | null)?.status === 404;

/**
 * Attaches a caption or subtitle file to an asset: Mux downloads it from `url` (a short-lived link to our copy) and the
 * player then offers it from the stream. Mux reads SubRip (SRT) and WebVTT. `closedCaptions` marks one that also describes sounds.
 */
export async function addTextTrack(
  mux: Mux,
  assetId: string,
  opts: { url: string; language: string; name: string; closedCaptions: boolean },
): Promise<{ trackId: string }> {
  const track = await mux.video.assets.createTrack(assetId, {
    type: "text",
    text_type: "subtitles",
    url: opts.url,
    language_code: opts.language,
    name: opts.name,
    closed_captions: opts.closedCaptions,
  });
  if (!track.id) throw new Error("Mux attached a track with no id");
  return { trackId: track.id };
}

/** Takes a text track off an asset. A track Mux no longer has is already what was wanted. */
export async function removeTextTrack(mux: Mux, assetId: string, trackId: string): Promise<void> {
  try {
    await mux.video.assets.deleteTrack(assetId, trackId);
  } catch (error) {
    if (!isNotFound(error)) throw error;
  }
}

/** Languages Mux can write subtitles for from the audio (its automatic speech recognition). */
export type GeneratedSubtitleLanguage = NonNullable<NonNullable<Parameters<Mux["video"]["assets"]["generateSubtitles"]>[2]["generated_subtitles"][number]["language_code"]>>;

/** Asks Mux to write subtitles for the asset's audio. The track appears at once and fills in when Mux has finished. */
export async function generateTextTrack(mux: Mux, assetId: string, opts: { language: GeneratedSubtitleLanguage; name: string }): Promise<{ trackId: string }> {
  const asset = await mux.video.assets.retrieve(assetId);
  const audio = asset.tracks?.find((t) => t.type === "audio" && t.id);
  if (!audio?.id) throw new Error("The asset has no audio to write subtitles for");
  const tracks = await mux.video.assets.generateSubtitles(assetId, audio.id, { generated_subtitles: [{ language_code: opts.language, name: opts.name }] });
  const made = tracks.find((t) => t.type === "text" && t.id);
  if (!made?.id) throw new Error("Mux made no subtitle track");
  return { trackId: made.id };
}

export interface MuxAssetStatus {
  status: "preparing" | "ready" | "errored";
  durationSeconds?: number;
  /** The signed playback id, once the asset has one. */
  playbackId?: string;
}

/**
 * An asset's current state, read from Mux. The webhook normally delivers this; reading it is how
 * a deployment without the webhook (a preview, or production before it's set up) catches up.
 */
export async function getAssetStatus(mux: Mux, assetId: string): Promise<MuxAssetStatus> {
  const asset = await mux.video.assets.retrieve(assetId);
  const status = asset.status === "ready" || asset.status === "errored" ? asset.status : "preparing";
  return {
    status,
    durationSeconds: typeof asset.duration === "number" ? asset.duration : undefined,
    playbackId: asset.playback_ids?.find((p) => p.policy === "signed")?.id,
  };
}

export interface PlaybackTokens {
  playback: string;
  poster: string;
  storyboard: string;
}

/**
 * The id of this Mux environment's playback restriction (`MUX_PLAYBACK_RESTRICTION_ID`), or null when
 * unset. The id differs per Mux environment (production, preview/local, checks); `pnpm mux:config:diff`
 * prints it. Not a secret.
 */
export function playbackRestrictionId(): string | null {
  return process.env.MUX_PLAYBACK_RESTRICTION_ID?.trim() || null;
}

/**
 * Three short-lived tokens for one lesson view: manifest, poster and seek-preview storyboard.
 *
 * `restrictionId` (see {@link playbackRestrictionId}) adds Mux's `playback_restriction_id` claim to the
 * **video** token only, which makes Mux enforce the referrer restriction on the stream. Mux supports the
 * claim on every token type, but the stream is what we protect; images stay unrestricted so a thumbnail
 * can never be what a wrong domain list breaks. Without it the tokens are exactly as before.
 */
export async function signPlaybackTokens(
  mux: Mux,
  playbackId: string,
  expiration = "1h",
  restrictionId: string | null = null,
): Promise<PlaybackTokens> {
  const tokens = await mux.jwt.signPlaybackId(playbackId, {
    type: [...PLAYBACK_TOKEN_TYPES],
    expiration,
  });
  const poster = tokens["thumbnail-token"];
  const storyboard = tokens["storyboard-token"];
  const playback = restrictionId
    ? await mux.jwt.signPlaybackId(playbackId, { type: "video", expiration, params: { playback_restriction_id: restrictionId } })
    : tokens["playback-token"];
  if (!playback || !poster || !storyboard) {
    throw new Error("Mux returned fewer playback tokens than requested");
  }
  return { playback, poster, storyboard };
}

/**
 * One signed thumbnail token per moment, for a still of the video at each of `times`. Mux wants a
 * signed thumbnail's options (the time, the width) inside the token's claims, not in the URL, so each
 * moment has its own token and the URL is just `thumbnail.webp?token=...`.
 */
export async function signThumbnailTokens(
  mux: Mux,
  playbackId: string,
  times: number[],
  options: { width?: number; expiration?: string } = {},
): Promise<string[]> {
  const { width = 640, expiration = "1h" } = options;
  return Promise.all(
    times.map((time) =>
      mux.jwt.signPlaybackId(playbackId, { type: "thumbnail", expiration, params: { time: String(Math.round(time * 10) / 10), width: String(width) } }),
    ),
  );
}

/**
 * Verify a webhook's signature and parse it. Throws on a bad or missing signature, an old
 * timestamp, or an unset secret. The body must be the raw text, not re-serialized JSON.
 */
export async function unwrapWebhook(mux: Mux, rawBody: string, headers: Headers) {
  return await mux.webhooks.unwrap(rawBody, headers);
}

export interface MuxAssetUpdate {
  muxAssetId: string;
  status: "ready" | "errored";
  /** Signed playback id, set once the asset is ready. */
  playbackId?: string;
  durationSeconds?: number;
}

/**
 * Reduce an asset webhook to what `videos` stores, or null for events we don't track.
 * Only `video.asset.ready` and `video.asset.errored` change a row.
 */
export function assetUpdateFromEvent(event: {
  type: string;
  data?: unknown;
}): MuxAssetUpdate | null {
  const data = event.data as
    | { id?: string; duration?: number; playback_ids?: { id: string; policy: string }[] }
    | undefined;
  if (!data?.id) return null;
  if (event.type === "video.asset.errored") {
    return { muxAssetId: data.id, status: "errored" };
  }
  if (event.type === "video.asset.ready") {
    const signed = data.playback_ids?.find((p) => p.policy === "signed");
    return {
      muxAssetId: data.id,
      status: "ready",
      playbackId: signed?.id,
      durationSeconds: typeof data.duration === "number" ? data.duration : undefined,
    };
  }
  return null;
}

/** The two Mux calls the course media step makes, over a real client. */
export function courseMuxApi(mux: Mux): CourseMuxApi {
  return {
    createAsset: (opts) => createVideoAsset(mux, opts),
    getAsset: (assetId) => getAssetStatus(mux, assetId),
  };
}

// ---- public marketing clips (landing pages) -----------------------------------------------------------------------------

/** What a clip's `passthrough` starts with, so the webhook can tell a landing page's clip from a course video (which carries its `videos.id`). */
export const LANDING_CLIP_PASSTHROUGH = "landing-import:";

export interface PublicClipAsset {
  assetId: string;
  /** The PUBLIC playback id: it plays with no token, so only marketing clips are made this way. */
  playbackId: string;
}

/**
 * A clip for a public landing page (a section's looping background, or a Video block), ingested from a URL Mux can fetch. Unlike
 * {@link createVideoAsset} (course video, signed) its playback is public: the page is public and the clip has nothing to protect.
 * Basic quality capped at 1080p keeps the cost down, and the "highest" static rendition makes the MP4 file a background clip plays
 * (src/lib/landing/background-video.ts). `passthrough` and `meta` name where it came from, so an asset in the Mux dashboard is traceable.
 */
export async function createPublicClipAsset(mux: Mux, opts: { url: string; source: string; title: string }): Promise<PublicClipAsset> {
  const asset = await mux.video.assets.create({
    inputs: [{ url: opts.url }],
    playback_policies: ["public"],
    video_quality: "basic",
    max_resolution_tier: "1080p",
    static_renditions: [{ resolution: "highest" }],
    passthrough: `${LANDING_CLIP_PASSTHROUGH}${opts.source}`.slice(0, 255),
    meta: { title: opts.title.slice(0, 512), external_id: opts.source.slice(0, 128) },
  });
  const playbackId = asset.playback_ids?.find((p) => p.policy === "public")?.id;
  if (!playbackId) throw new Error("Mux made the asset with no public playback id");
  return { assetId: asset.id, playbackId };
}

/** The one Mux call the Kajabi page import makes, over a real client (tests pass a fake). */
export interface ClipMuxApi {
  createClip(opts: { url: string; source: string; title: string }): Promise<PublicClipAsset>;
}

export function clipMuxApi(mux: Mux): ClipMuxApi {
  return { createClip: (opts) => createPublicClipAsset(mux, opts) };
}

/** Whether Mux has the credentials to make an asset here (a preview or a local run may not). */
export function muxConfigured(): boolean {
  return Boolean(process.env.MUX_TOKEN_ID?.trim() && process.env.MUX_TOKEN_SECRET?.trim());
}

/** Whether a webhook event is about a landing page's clip (made by {@link createPublicClipAsset}), not a course video. */
export function isLandingClipEvent(event: { type: string; data?: unknown }): boolean {
  const passthrough = (event.data as { passthrough?: unknown } | undefined)?.passthrough;
  return typeof passthrough === "string" && passthrough.startsWith(LANDING_CLIP_PASSTHROUGH);
}
