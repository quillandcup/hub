import type { CourseRepository, VideoRecord } from "@/lib/data/courses";

/**
 * Two Kajabi media ids can hold the same recording (a course duplicated inside Kajabi). A video that is a copy
 * of one already in Mux shares its asset through a `video_aliases` row instead of being uploaded again
 * (docs/product/COURSES.md, step D). This file is the pure part: how a video is resolved through an alias, and
 * the cheap check, with no download, that shortlists which videos could be copies.
 */

/** Durations of copies agree to the second; Kajabi's figure and Mux's measure rounding apart. */
export const COPY_DURATION_TOLERANCE_SECONDS = 2;

/** The size (Content-Length) a `fingerprintSource` string starts with, or null when it has none. */
export function fingerprintSize(fingerprint: string | null | undefined): number | null {
  const first = (fingerprint ?? "").split("|")[0];
  return /^\d+$/.test(first) ? Number(first) : null;
}

export function durationsMatch(a: number | string | null | undefined, b: number | string | null | undefined): boolean {
  const blank = (v: unknown) => v === null || v === undefined || (typeof v === "string" && v.trim() === "");
  if (blank(a) || blank(b)) return false;
  const x = Number(a);
  const y = Number(b);
  return Number.isFinite(x) && Number.isFinite(y) && Math.abs(x - y) <= COPY_DURATION_TOLERANCE_SECONDS;
}

/** What is known about a source before any download. */
export interface SourceTraits {
  mediaId: string;
  durationSeconds: number | string | null;
  /** From the source's fingerprint; null when unknown. */
  sizeBytes: number | null;
}

/**
 * The existing videos that could be copies of `source`: another media id, a duration within
 * {@link COPY_DURATION_TOLERANCE_SECONDS}, and the same size. A size unknown on either side rules the video out:
 * only a known match is worth the download that proves it.
 */
export function shortlistCopies(source: SourceTraits, existing: VideoRecord[]): VideoRecord[] {
  if (source.sizeBytes === null) return [];
  return existing.filter(
    (v) => v.source_key !== source.mediaId && durationsMatch(source.durationSeconds, v.duration_seconds) && fingerprintSize(v.source_fingerprint) === source.sizeBytes
  );
}

type AliasRepo = Pick<CourseRepository, "videosBySourceKeys" | "videoAliasesBySourceKeys" | "videosByIds">;

export interface ResolvedVideo {
  video: VideoRecord;
  /** True when the media id has no video of its own and shares another's. */
  shared: boolean;
}

/** A video that is in Mux and has not failed. */
export const hasUsableAsset = (v: Pick<VideoRecord, "mux_asset_id" | "status">) => !!v.mux_asset_id && v.status !== "errored";

/**
 * The video each media id plays: its own `videos` row, else the video its alias points to. A media id with
 * neither is left out. A usable own row wins over an alias, so uploading a media id later never changes what
 * it plays; an own row that never got an asset (a failed upload) does not hide the alias.
 */
export async function resolveVideosBySourceKeys(repo: AliasRepo, kind: string, keys: string[]): Promise<Map<string, ResolvedVideo>> {
  const resolved = new Map<string, ResolvedVideo>();
  for (const v of await repo.videosBySourceKeys(kind, keys)) resolved.set(v.source_key, { video: v, shared: false });

  const missing = keys.filter((k) => !resolved.has(k) || !hasUsableAsset(resolved.get(k)!.video));
  if (missing.length === 0) return resolved;
  const aliases = await repo.videoAliasesBySourceKeys(kind, missing);
  if (aliases.length === 0) return resolved;
  const targets = new Map((await repo.videosByIds(Array.from(new Set(aliases.map((a) => a.video_id))))).map((v) => [v.id, v]));
  for (const a of aliases) {
    const video = targets.get(a.video_id);
    if (video && (hasUsableAsset(video) || !resolved.has(a.source_key))) resolved.set(a.source_key, { video, shared: true });
  }
  return resolved;
}
