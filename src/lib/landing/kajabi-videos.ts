import { KAJABI_COURSES_URL, WISTIA_DELIVERY_HOSTS, WISTIA_EMBED_HOST } from "@/lib/config";
import type { LandingVideoImportRepository } from "@/lib/data/landing-video-imports";
import { defaultLookupFetchers, validOriginalPath, type LookupFetchers, type VideoRef } from "@/lib/landing/kajabi-lookups";
import type { ImportNote } from "@/lib/landing/kajabi-import";
import type { ClipMuxApi } from "@/lib/mux";
import { safeGet } from "@/lib/net/safe-fetch";

/**
 * Moving a Kajabi page's videos to Mux (docs/product/LANDING_PAGES.md, "Importing from Kajabi", "Videos"). The export has only Kajabi's id of a video,
 * and Kajabi plays it through Wistia. So, for each video the page plays (a section's background video, a Video block):
 *
 * 1. the public Kajabi page (the path the admin gave, on the Kajabi site's own host) names the Wistia media: a background video as
 *    `<div id="wistia_<section id>_<media id>" class="backgroundVideo" ...>`, a Video block as a Wistia embed inside `id="block-<block id>"`;
 * 2. Wistia's public embed data for that media (`https://<embedHost>/embed/medias/<id>.json`, a fixed host) lists the MP4 files it serves;
 * 3. the best one under the size cap is handed to Mux by URL (public playback, an MP4 file for a background loop), and the asset is remembered
 *    per Wistia media (`landing_video_imports`), so importing the page again, or another page with the same clip, makes no second asset.
 *
 * The importer never fails because of a video: each step that can't be done says exactly why in the report and leaves the page as it was.
 * Only addresses built here from fixed hosts and strict ids are fetched, and a file address in Wistia's data is used only on a known Wistia
 * delivery host. Mux storage and encoding cost money, so a clip over the caps is refused. No clip is downloaded by us: Mux fetches it.
 */

/** A clip longer than this (seconds) is refused. A looping background or a short welcome clip; anything longer belongs on Mux by hand. */
export const MAX_CLIP_SECONDS = 180;
/** A file bigger than this is not handed to Mux (bytes); the next size down is tried first. */
export const MAX_CLIP_BYTES = 150 * 1024 * 1024;
/** More videos than this on one page: the rest are left as they were. */
export const MAX_VIDEOS_PER_PAGE = 5;
/** What Wistia's embed data may weigh. */
const MEDIA_JSON_MAX_BYTES = 512 * 1024;
const MEDIA_JSON_TIMEOUT_MS = 8_000;
/** A rendition up to this many pixels on its shorter side is taken (a 1080p class file); Mux caps what it keeps at 1080p anyway. */
const BEST_SHORT_SIDE = 1080;

/** Wistia's public id of a media: ten lower-case letters and digits. */
const WISTIA_ID = /^[a-z0-9]{10}$/;
/** The clip Kajabi's theme shows when it can't find a section's own background video (its code names this id as the default), which is never the owner's. */
const KAJABI_STAND_IN = "aifhr9jyfk";
const KEY = /^[A-Za-z0-9_]+$/;

// ---- finding the Wistia media on the live page ---------------------------------------------------------------------

/** A video's Wistia media on the live page, with the poster its element names (a background video's `data-img`), or why there is none. `absent`: the page was read and shows no video there. */
export type Found = { wistiaId: string; posterUrl?: string } | { problem: string; absent?: true };

/** The value of an attribute in one tag's text, or "". */
const attribute = (tag: string, name: string) => new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1]?.trim() ?? "";

/**
 * The Wistia media a section's background video plays, read from the live page's HTML: the element with class `backgroundVideo` whose id is
 * `wistia_<section id>_<media id>` names the media in `data-src` and its poster picture in `data-img`.
 */
export function findBackgroundWistiaId(html: string, sectionKey: string): Found {
  if (!KEY.test(sectionKey)) return { problem: "the section's id is not one the live page uses" };
  const tag = new RegExp(`<[a-z]+\\b[^>]*\\sid="wistia_${sectionKey}_[A-Za-z0-9]*"[^>]*>`).exec(html)?.[0];
  if (!tag || !/\sclass="[^"]*\bbackgroundVideo\b/.test(tag)) return { problem: "the live page has no background video in that section", absent: true };
  const id = attribute(tag, "data-src");
  if (id === KAJABI_STAND_IN) return { problem: "the live page shows Kajabi's stand-in clip there, so Kajabi no longer has the section's own video", absent: true };
  if (!WISTIA_ID.test(id)) return { problem: "the live page's video id isn't one we can read" };
  const poster = attribute(tag, "data-img");
  return { wistiaId: id, ...(poster.startsWith("https://") ? { posterUrl: poster } : {}) };
}

/** Where Wistia's embed code names its media: the `wistia_async_<id>` class, a media or iframe address, or a `data-wistia-id`. */
const EMBED_PATTERNS = [/wistia_async_([a-z0-9]{10})\b/, /\/embed\/(?:medias|iframe)\/([a-z0-9]{10})\b/, /data-wistia-id="([a-z0-9]{10})"/, /wistia_embed[^"']*\bwistia_([a-z0-9]{10})\b/];

/** The Wistia media a Video block plays, read from that block's part of the live page. */
export function findBlockWistiaId(html: string, blockKey: string): Found {
  if (!KEY.test(blockKey)) return { problem: "the block's id is not one the live page uses" };
  const start = html.indexOf(`id="block-${blockKey}"`);
  if (start < 0) return { problem: "the live page has no such block", absent: true };
  const rest = html.slice(start + 1);
  const next = rest.search(/id="block-\d|<\/section>/);
  const segment = next < 0 ? rest : rest.slice(0, next);
  for (const pattern of EMBED_PATTERNS) {
    const id = pattern.exec(segment)?.[1];
    if (id) return { wistiaId: id };
  }
  return { problem: "the live page shows only a picture where this video should be (Kajabi no longer finds the video on the site), so there is no video to move", absent: true };
}

// ---- reading Wistia's embed data -----------------------------------------------------------------------------------

export type WistiaClip = {
  wistiaId: string;
  durationSeconds: number;
  /** The MP4 file to hand to Mux. */
  file: { url: string; bytes: number; width: number; height: number };
  /** The clip's own still picture, when Wistia has one. */
  stillUrl: string | null;
};

type Asset = { type?: unknown; container?: unknown; width?: unknown; height?: unknown; size?: unknown; url?: unknown; status?: unknown };

const isRecord = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const positive = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v > 0;

/** An address on one of Wistia's delivery hosts over https, or null. Anything else in Wistia's data (another host, another scheme) is never used. */
function deliveryUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && WISTIA_DELIVERY_HOSTS.includes(url.hostname) ? url.href : null;
  } catch {
    return null;
  }
}

/**
 * The file to hand to Mux among a media's assets: an MP4 rendition, the biggest up to a 1080p class (shorter side) that is under the size cap, else the next one
 * down. The original upload is the last resort, only when there is no rendition at all (and under the cap too). Null when nothing fits.
 */
export function chooseFile(assets: Asset[]): WistiaClip["file"] | null {
  const usable = assets.flatMap((a) => {
    const url = deliveryUrl(a.url);
    const bytes = a.size;
    const ready = a.status === undefined || a.status === 2;
    if (!url || !positive(bytes) || bytes > MAX_CLIP_BYTES || !ready || !positive(a.width) || !positive(a.height)) return [];
    return [{ type: a.type, container: a.container, file: { url, bytes, width: a.width, height: a.height } }];
  });
  const side = (f: { width: number; height: number }) => Math.min(f.width, f.height);
  const renditions = usable.filter((a) => a.container === "mp4" && a.type !== "original").map((a) => a.file);
  const fitting = renditions.filter((f) => side(f) <= BEST_SHORT_SIDE).sort((a, b) => side(b) - side(a));
  if (fitting[0]) return fitting[0];
  // Only larger renditions: the smallest of those.
  const larger = renditions.sort((a, b) => side(a) - side(b));
  if (larger[0]) return larger[0];
  return usable.find((a) => a.type === "original")?.file ?? null;
}

/** What a media's embed data says, or why it can't be used. */
export function parseWistiaMedia(json: unknown, wistiaId: string): { clip: WistiaClip } | { problem: string } {
  const media = isRecord(json) && isRecord(json.media) ? json.media : null;
  if (!media || media.hashedId !== wistiaId) return { problem: "Wistia's data for the video isn't the video that was asked for" };
  if (media.type !== undefined && media.type !== "Video") return { problem: "Wistia says it isn't a video" };
  const duration = media.duration;
  if (!positive(duration)) return { problem: "Wistia gives no length for the video" };
  if (duration > MAX_CLIP_SECONDS) return { problem: `the video is ${Math.round(duration)} seconds long, over the ${MAX_CLIP_SECONDS} second limit for an imported clip` };
  const assets = Array.isArray(media.assets) ? media.assets.filter(isRecord) : [];
  const file = chooseFile(assets);
  if (!file) {
    const any = assets.some((a) => positive(a.size) && a.container === "mp4");
    return { problem: any ? `every file Wistia has for the video is over ${Math.round(MAX_CLIP_BYTES / 1024 / 1024)} MB or not on a Wistia download host` : "Wistia has no MP4 file for the video" };
  }
  const still = assets.find((a) => a.type === "still_image");
  return { clip: { wistiaId, durationSeconds: duration, file, stillUrl: deliveryUrl(still?.url) } };
}

export interface VideoFetchers {
  /** The public Kajabi page's HTML (same fetcher the countdown lookup uses), or null. */
  html: LookupFetchers["html"];
  /** Wistia's embed data for a media id (already checked against a strict pattern), parsed, or null when it can't be had. */
  media(wistiaId: string): Promise<unknown | null>;
}

export const defaultVideoFetchers: VideoFetchers = {
  html: defaultLookupFetchers.html,
  async media(wistiaId) {
    if (!WISTIA_ID.test(wistiaId)) return null;
    const got = await safeGet(`https://${WISTIA_EMBED_HOST}/embed/medias/${wistiaId}.json`, { maxBytes: MEDIA_JSON_MAX_BYTES, timeoutMs: MEDIA_JSON_TIMEOUT_MS, allowHttp: false, accept: "application/json" });
    if (!got.ok || new URL(got.finalUrl).hostname !== WISTIA_EMBED_HOST) return null;
    try {
      return JSON.parse(got.bytes.toString("utf8"));
    } catch {
      return null;
    }
  },
};

// ---- the import's step ---------------------------------------------------------------------------------------------

export type VideoOutcome =
  | {
      ok: true;
      playbackId: string;
      /** Made by an earlier import (or another page) and used again: no new asset. */
      reused: boolean;
      /** The clip's own still, for a section that has none. */
      stillUrl: string | null;
    }
  | { ok: false; problem: string; /** The live page was read and shows no video there. */ absent?: true };

export interface VideoDeps {
  fetchers?: VideoFetchers;
  /** Null when Mux has no credentials here. */
  mux: ClipMuxApi | null;
  imports: LandingVideoImportRepository;
  siteUrl?: string;
}

const short = (message: string) => message.replace(/\s+/g, " ").trim().slice(0, 120);

/**
 * Moves each video the export plays to Mux. Never throws and never fails the import: the result has an outcome for every video it was given
 * (by the block that holds it). `originalPath` is the public Kajabi page the export came from, which the export itself does not say.
 */
export async function migrateVideos(refs: VideoRef[], input: { originalPath?: string; userId: string | null }, deps: VideoDeps): Promise<Map<string, VideoOutcome>> {
  const outcomes = new Map<string, VideoOutcome>();
  if (refs.length === 0) return outcomes;
  const fetchers = deps.fetchers ?? defaultVideoFetchers;
  const fail = (ref: VideoRef, problem: string) => outcomes.set(ref.blockId, { ok: false, problem });

  const path = input.originalPath ? validOriginalPath(input.originalPath) : null;
  if (!path) {
    const problem = input.originalPath ? "that isn't a page address on the Kajabi site" : "no page address was given, and the export has only Kajabi's id for the video, not where the video is";
    for (const ref of refs) fail(ref, problem);
    return outcomes;
  }
  let html: string | null = null;
  try {
    html = await fetchers.html(new URL(path, deps.siteUrl ?? KAJABI_COURSES_URL).href);
  } catch {
    html = null;
  }
  if (html === null) {
    for (const ref of refs) fail(ref, `the live page ${path} couldn't be read`);
    return outcomes;
  }

  for (const [index, ref] of refs.entries()) {
    if (index >= MAX_VIDEOS_PER_PAGE) {
      fail(ref, `the page has more than ${MAX_VIDEOS_PER_PAGE} videos and only the first ${MAX_VIDEOS_PER_PAGE} are moved`);
      continue;
    }
    try {
      outcomes.set(ref.blockId, await migrateOne(ref, html, input, { ...deps, fetchers }));
    } catch (error) {
      // Not the admin's words nor a provider's: the step failed in a way this code didn't foresee.
      console.error("kajabi video import failed:", error instanceof Error ? error.message : String(error));
      fail(ref, "something went wrong while moving it");
    }
  }
  return outcomes;
}

async function migrateOne(ref: VideoRef, html: string, input: { userId: string | null }, deps: VideoDeps & { fetchers: VideoFetchers }): Promise<VideoOutcome> {
  const found = ref.kind === "background" ? findBackgroundWistiaId(html, ref.sectionKey) : findBlockWistiaId(html, ref.blockKey ?? "");
  if ("problem" in found) return { ok: false, problem: found.problem, ...(found.absent ? { absent: true as const } : {}) };
  const wistiaId = found.wistiaId;
  // The poster the page itself names is the better still (it is what Kajabi shows first); Wistia's own still is the fallback.
  const stillOf = (clip: WistiaClip | null) => (ref.hasStill ? null : (found.posterUrl ?? clip?.stillUrl ?? null));

  // The data is read for every video: its caps apply before any asset is made, and it has the still a section may need. A clip already moved is reused.
  const data = await deps.fetchers.media(wistiaId).catch(() => null);
  const parsed = data === null ? null : parseWistiaMedia(data, wistiaId);
  const before = await deps.imports.byWistiaId(wistiaId);
  if (before) return { ok: true, playbackId: before.muxPlaybackId, reused: true, stillUrl: stillOf(parsed && "clip" in parsed ? parsed.clip : null) };
  if (parsed === null) return { ok: false, problem: "Wistia's data for the video couldn't be read" };
  if ("problem" in parsed) return { ok: false, problem: parsed.problem };
  if (!deps.mux) return { ok: false, problem: "Mux isn't set up in this environment" };

  const clip = parsed.clip;
  let made;
  try {
    made = await deps.mux.createClip({ url: clip.file.url, source: wistiaId, title: `Kajabi import: video ${ref.kajabiId}` });
  } catch (error) {
    return { ok: false, problem: `Mux didn't accept it (${short(error instanceof Error ? error.message : String(error)) || "no reason given"})` };
  }
  // Two imports at once can both make an asset; the row that was recorded first wins, and this import uses it (the spare is Mux's to age out, and is named in the log).
  const recorded = await deps.imports.record({ wistiaId, muxAssetId: made.assetId, muxPlaybackId: made.playbackId, durationSeconds: clip.durationSeconds, kajabiVideoId: ref.kajabiId, createdBy: input.userId });
  if (recorded.muxAssetId !== made.assetId) console.warn("kajabi video import made a second Mux asset for one clip: %s", made.assetId);
  return { ok: true, playbackId: recorded.muxPlaybackId, reused: false, stillUrl: stillOf(clip) };
}

// ---- changing the page ----------------------------------------------------------------------------------------------

/**
 * The page with one block changed, found by its id at any depth. `patch` is merged into its props; with `becomes`, the block takes that type and keeps
 * only its id and `patch` (an Image block that turns into a Video block drops the picture's own settings).
 */
export function patchBlock<T>(data: T, blockId: string, patch: Record<string, unknown>, becomes?: string): T {
  const visit = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(visit);
    if (!isRecord(value)) return value;
    const out: Record<string, unknown> = {};
    for (const [key, inner] of Object.entries(value)) out[key] = visit(inner);
    if (isRecord(out.props) && out.props.id === blockId) {
      return becomes ? { ...out, type: becomes, props: { id: blockId, ...patch } } : { ...out, props: { ...out.props, ...patch } };
    }
    return out;
  };
  return visit(data) as T;
}

// ---- what the report says ------------------------------------------------------------------------------------------

const PREPARING = "Mux is still preparing it, which takes a few minutes: until it is ready the editor and a preview may show the clip as unavailable.";
const PREPARING_BACKGROUND = "Mux is still preparing it, which takes a few minutes: until it is ready the page shows the picture.";

/** The note that replaces the mapper's for a video, saying what happened. */
export function videoNote(ref: VideoRef, outcome: VideoOutcome, stillImported: boolean): ImportNote {
  if (ref.kind === "background") {
    if (outcome.ok) {
      const picture = ref.hasStill ? "the section's background picture is the clip's still and shows first" : stillImported ? "the clip's own still picture is the section's background picture, and shows first" : "the section has no picture to show first, so add one in the editor";
      return { kind: "approximated", text: `The section's background video was moved to Mux${outcome.reused ? " (it was already there from an earlier import)" : ""} and plays muted on a loop behind the section; ${picture}. ${outcome.reused ? "" : `${PREPARING_BACKGROUND} `}Visitors who prefer reduced motion or are saving data see the picture only. Check the shade over it keeps the words readable.`.trim() };
    }
    return { kind: "left_out", text: `A section background video could not be moved to Mux: ${outcome.problem}. ${ref.hasStill ? "Its still picture is the section's background picture here." : "It has no still picture, so the section has a plain background."} Upload the video to Mux and paste its playback id into the section's Background video field in the editor.` };
  }
  if (ref.posterPlaceholder && !outcome.ok) {
    return outcome.absent
      ? { kind: "approximated", text: `A video (Kajabi video ${ref.kajabiId}) is a picture here: its poster. The live Kajabi page shows no video there either (${outcome.problem}), so nothing is lost. Check the picture has a description.` }
      : { kind: "todo", text: `A video (Kajabi video ${ref.kajabiId}) is a picture here: its poster. It could not be moved to Mux: ${outcome.problem}. If it plays on the live page, upload it to YouTube, Vimeo or Mux and replace the picture with a Video block.` };
  }
  if (outcome.ok) {
    return { kind: "approximated", text: `The video (Kajabi video ${ref.kajabiId}) was moved to Mux${outcome.reused ? " (it was already there from an earlier import)" : ""} and plays in a Mux player in its Video block. ${outcome.reused ? "" : PREPARING}`.trim() };
  }
  return { kind: "todo", text: `A video (Kajabi video ${ref.kajabiId}) could not be moved to Mux: ${outcome.problem}. Upload it to YouTube, Vimeo or Mux and paste that link into the Video block in the editor.` };
}
