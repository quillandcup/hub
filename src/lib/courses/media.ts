import { createHash } from "node:crypto";
import { visibleLessonIds } from "@/lib/courses/visible";
import { durationsMatch, fingerprintSize, resolveVideosBySourceKeys, shortlistCopies } from "@/lib/courses/video-match";
import type { Repos } from "@/lib/data/repos";
import type { VideoRecord } from "@/lib/data/courses";
import type { MuxAssetStatus, MuxVideoQuality } from "@/lib/mux";
import { outboundFetch } from "@/lib/http/outbound";

type MediaPlanRepos = Pick<Repos, "courses" | "kajabiCourses">;

/**
 * Course videos -> Mux (docs/product/COURSES.md, step D). Takes the video source the Kajabi content step
 * recorded on each Bronze lesson (Kajabi's media id and a presigned download link that expires),
 * has Mux fetch it straight from that link, and records the result as a Local `videos` row.
 * Step C then links each lesson to its video.
 *
 * Videos of lessons that are visible in the Hub (open or "Coming soon") are uploaded by the normal
 * upload. A video used only by Kajabi drafts is planned too (`draft`) so staff can preview those
 * lessons, but it is never uploaded by the normal upload: every upload is billed, and drafts are
 * work in progress (some are leftovers), so uploading them is a separate, deliberate action
 * (`drafts: true`), and one staff can narrow to the exact videos they pick (`mediaIds`). A video already uploaded is never uploaded again, and a run only ever does new
 * work, so it is safe to repeat. An upload is a button press, not part of the automatic sync, for
 * the same cost reason.
 *
 * Identical recordings share one asset. Kajabi can hold the same bytes under several media ids (a course
 * duplicated inside Kajabi). Before a media id is uploaded, the existing videos are shortlisted by what is
 * known without downloading anything (a duration within 2 seconds and the same size). Only when one is
 * shortlisted are the bytes hashed (sha256, streamed), the new source and the candidate's (from its Bronze
 * link, unless the hash was kept on its `videos` row from an earlier run). Equal hashes record a
 * `video_aliases` row instead of a Mux asset; step C then links the lessons to the shared video. Different
 * hashes upload as usual and keep the hash. A candidate that needs a hash but has no usable link is
 * reported (`needsNewLink`) and nothing is uploaded for that media id until its link is fresh: a copy is
 * never uploaded as a fallback. `plan` stays cheap and only reads (see {@link findLikelyCopies}).
 *
 * Writes need a service-role client (`videos` is service-role only).
 */

/** What the media step needs from Mux, so tests can fake it. */
export interface CourseMuxApi {
  createAsset(opts: { url: string; videoId: string; quality: MuxVideoQuality }): Promise<{ assetId: string }>;
  getAsset(assetId: string): Promise<MuxAssetStatus>;
}

/** Lessons use Mux's `plus` tier: slides with small text are what `basic` softens (docs/product/COURSES.md). */
export const COURSE_VIDEO_QUALITY: MuxVideoQuality = "plus";

/** A link needs at least this long left to be worth handing to Mux. */
const LINK_MARGIN_MS = 5 * 60 * 1000;

export type VideoPlanState =
  /** Already in Mux (preparing or ready): nothing to do. */
  | "uploaded"
  /** Has a usable link: will be uploaded. */
  | "ready_to_upload"
  /** Needs uploading but the link has expired: run the Kajabi content step again to mint a new one. */
  | "link_expired"
  /** Needs uploading but the content step recorded no link. */
  | "no_link";

export interface PlannedVideo {
  mediaId: string;
  /** Only Kajabi drafts use this video: it is for staff previews and is uploaded on request, never with the rest. */
  draft: boolean;
  lessonTitles: string[];
  durationSeconds: number | null;
  state: VideoPlanState;
  downloadUrl: string | null;
  /** An existing `videos` row that failed before (errored, or never got an asset), to retry. */
  retryVideoId: string | null;
  videoStatus: "preparing" | "ready" | "errored" | null;
  /** The media id plays another media id's video (same recording): there is nothing to upload for it. */
  sharedVideoId: string | null;
}

/** The videos of a course's lessons, drafts' included and marked, and what each needs. Reads only. */
export async function planCourseVideos(repos: MediaPlanRepos, courseKajabiId: string, now: Date): Promise<PlannedVideo[]> {
  const repo = repos.kajabiCourses;
  const [modules, lessons] = await Promise.all([repo.liveModules(courseKajabiId), repo.liveLessonOutlines(courseKajabiId)]);

  // Same visibility rule as members get: a video is a draft's when no visible lesson uses it.
  const visibleIds = visibleLessonIds(modules, lessons);

  const withVideo = lessons.filter((l) => l.video_media_id);
  const mediaIds = Array.from(new Set(withVideo.map((l) => l.video_media_id as string)));

  const videos = await resolveVideosBySourceKeys(repos.courses, "kajabi", mediaIds);

  return mediaIds.map((mediaId) => {
    const group = withVideo.filter((l) => l.video_media_id === mediaId);
    const source = group.map((l) => l.video_source).find(Boolean) as { download_url?: string | null; download_url_expires_at?: string | null } | undefined;
    const resolved = videos.get(mediaId);
    const row = resolved?.video;
    const inMux = !!row && !!row.mux_asset_id && row.status !== "errored";
    const expiresAt = source?.download_url_expires_at ? new Date(source.download_url_expires_at).getTime() : null;

    let state: VideoPlanState;
    if (inMux) state = "uploaded";
    else if (!source?.download_url) state = "no_link";
    else if (expiresAt !== null && expiresAt - now.getTime() < LINK_MARGIN_MS) state = "link_expired";
    else state = "ready_to_upload";

    return {
      mediaId,
      draft: group.every((l) => !visibleIds.has(l.kajabi_id)),
      lessonTitles: group.map((l) => l.title),
      durationSeconds: group.map((l) => l.video_duration_seconds).find((d) => typeof d === "number") ?? null,
      state,
      downloadUrl: source?.download_url ?? null,
      // A shared video belongs to another media id: it is never retried or updated from here.
      retryVideoId: row && !inMux && !resolved.shared ? row.id : null,
      videoStatus: (row?.status as PlannedVideo["videoStatus"] | undefined) ?? null,
      sharedVideoId: resolved?.shared ? row!.id : null,
    };
  });
}

/**
 * A cheap change check that downloads nothing: size, ETag and Last-Modified from a one-byte ranged
 * GET (the link is signed for GET only, so HEAD is refused). Stored on the video so a later run can
 * tell whether the same media id now points at different bytes.
 */
export async function fingerprintSource(url: string): Promise<string> {
  const response = await outboundFetch(url, { headers: { Range: "bytes=0-0" } });
  if (!response.ok && response.status !== 206) throw new Error(`source answered ${response.status}`);
  const total = response.headers.get("content-range")?.split("/")[1] ?? response.headers.get("content-length") ?? "";
  return [total, response.headers.get("etag") ?? "", response.headers.get("last-modified") ?? ""].join("|");
}

/**
 * The sha256 of a source's bytes, streamed (never held in memory) from its presigned link. Costs a full
 * download, so it runs only for a media id that has a shortlisted copy.
 */
export async function hashSource(url: string): Promise<string> {
  const response = await outboundFetch(url);
  if (!response.ok || !response.body) throw new Error(`source answered ${response.status}`);
  const hash = createHash("sha256");
  const reader = response.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    hash.update(value);
  }
  return hash.digest("hex");
}

export interface LikelyCopy {
  mediaId: string;
  videoId: string;
  /** Same size as the existing video; null when it could not be compared (no link, or no size recorded). */
  sameSize: boolean | null;
}

/**
 * Which videos not yet in Mux look like copies of one that is: a duration within 2 seconds and, when both
 * sizes are known, the same size. A guess for staff: nothing is downloaded or hashed here (the upload
 * proves it), only a one-byte ranged request per candidate source, and only for those with a similar
 * duration. Keyed by media id; media ids without a likely copy are left out. Reads only.
 */
export async function findLikelyCopies(
  repos: MediaPlanRepos,
  plan: PlannedVideo[],
  fingerprint: (url: string) => Promise<string> = fingerprintSource
): Promise<Map<string, LikelyCopy[]>> {
  const result = new Map<string, LikelyCopy[]>();
  const waiting = plan.filter((p) => p.state !== "uploaded" && p.durationSeconds !== null);
  if (waiting.length === 0) return result;
  const existing = await repos.courses.kajabiVideosInMux();
  for (const item of waiting) {
    const similar = existing.filter((v) => v.source_key !== item.mediaId && durationsMatch(item.durationSeconds, v.duration_seconds));
    if (similar.length === 0) continue;
    const size = item.state === "ready_to_upload" && item.downloadUrl ? fingerprintSize(await fingerprint(item.downloadUrl).catch(() => null)) : null;
    const copies: LikelyCopy[] = [];
    for (const v of similar) {
      const known = fingerprintSize(v.source_fingerprint);
      const sameSize = size !== null && known !== null ? size === known : null;
      if (sameSize !== false) copies.push({ mediaId: v.source_key, videoId: v.id, sameSize });
    }
    if (copies.length > 0) result.set(item.mediaId, copies);
  }
  return result;
}

type Link = { download_url?: string | null; download_url_expires_at?: string | null };

/** The freshest recorded download link of each media id, over every course's Bronze lessons. */
async function sourceLinks(repos: MediaPlanRepos): Promise<Map<string, Link>> {
  const links = new Map<string, Link>();
  for (const l of await repos.kajabiCourses.liveLessonOutlines()) {
    const source = l.video_source as Link | null;
    if (!l.video_media_id || !source?.download_url) continue;
    const had = links.get(l.video_media_id);
    const newer = !had?.download_url_expires_at || (source.download_url_expires_at ?? "") > had.download_url_expires_at;
    if (!had || newer) links.set(l.video_media_id, source);
  }
  return links;
}

type Match =
  /** Nothing to compare with: upload it. */
  | { kind: "none" }
  /** Hashed and different from every candidate: upload it, keeping the hash. */
  | { kind: "unique"; sha256: string }
  /** The same recording as this existing video. */
  | { kind: "shared"; video: VideoRecord; sha256: string }
  /** A candidate could not be hashed for lack of a usable link: do not upload yet. */
  | { kind: "needs_link"; reason: "expired" | "missing"; candidateMediaId: string };

interface MatchContext {
  videosRepo: MediaPlanRepos["courses"];
  links: () => Promise<Map<string, Link>>;
  existing: () => Promise<VideoRecord[]>;
  hash: (url: string) => Promise<string>;
  now: Date;
}

/**
 * Whether `item` is the same recording as a video already in Mux. Downloads (to hash) only when the cheap
 * checks leave a candidate, and keeps every hash it computes on the `videos` row so a later run needn't.
 */
async function matchExistingVideo(ctx: MatchContext, item: PlannedVideo, sizeBytes: number | null): Promise<Match> {
  const existing = await ctx.existing();
  const candidates = shortlistCopies({ mediaId: item.mediaId, durationSeconds: item.durationSeconds, sizeBytes }, existing);
  if (candidates.length === 0) return { kind: "none" };

  const sha256 = await ctx.hash(item.downloadUrl!);
  const known = existing.find((v) => v.source_key !== item.mediaId && v.source_sha256 === sha256);
  if (known) return { kind: "shared", video: known, sha256 };

  let blocked: Extract<Match, { kind: "needs_link" }> | null = null;
  for (const candidate of candidates) {
    if (candidate.source_sha256) continue;
    const link = (await ctx.links()).get(candidate.source_key);
    if (!link?.download_url) {
      blocked ??= { kind: "needs_link", reason: "missing", candidateMediaId: candidate.source_key };
      continue;
    }
    const expiresAt = link.download_url_expires_at ? new Date(link.download_url_expires_at).getTime() : null;
    if (expiresAt !== null && expiresAt - ctx.now.getTime() < LINK_MARGIN_MS) {
      blocked ??= { kind: "needs_link", reason: "expired", candidateMediaId: candidate.source_key };
      continue;
    }
    candidate.source_sha256 = await ctx.hash(link.download_url);
    await ctx.videosRepo.updateVideo(candidate.id, { source_sha256: candidate.source_sha256 });
    if (candidate.source_sha256 === sha256) return { kind: "shared", video: candidate, sha256 };
  }
  // Not a copy of what could be checked, but a candidate was left unchecked: wait for its link rather than upload a possible copy.
  if (blocked) return blocked;
  return { kind: "unique", sha256 };
}

export interface UploadResult {
  uploaded: { mediaId: string; videoId: string; assetId: string }[];
  /** Same recording as an existing video: linked to it, no Mux asset created. */
  shared: { mediaId: string; videoId: string; sharedWithMediaId: string }[];
  alreadyInMux: number;
  /** Needs a fresh link: run the Kajabi content step again. */
  /** `candidateMediaId` is set when the link that is missing or expired is that other video's, needed to prove or rule out a copy. */
  needsNewLink: { mediaId: string; lessonTitles: string[]; reason: "expired" | "missing"; candidateMediaId?: string }[];
  failed: { mediaId: string; lessonTitles: string[]; error: string }[];
  /** Picked videos (`mediaIds`) that this upload doesn't cover: not in the course, or the other kind (draft or not). Nothing was done for them. */
  notAvailable: string[];
}

export async function uploadCourseVideos(
  repos: MediaPlanRepos,
  api: CourseMuxApi,
  courseKajabiId: string,
  now: Date,
  fingerprint: (url: string) => Promise<string> = fingerprintSource,
  /**
   * `drafts` uploads the videos only drafts use, and only those: the normal upload never does.
   * `mediaIds` narrows either kind to exactly the videos picked (Kajabi media ids); every other video
   * is left alone. Without it, every video of that kind is considered.
   */
  options: { drafts?: boolean; mediaIds?: string[] } = {},
  /** Hashes a source's bytes; faked in tests. */
  hash: (url: string) => Promise<string> = hashSource
): Promise<UploadResult> {
  const plan = await planCourseVideos(repos, courseKajabiId, now);
  const videosRepo = repos.courses;
  const wantDrafts = options.drafts ?? false;
  const picked = options.mediaIds ? new Set(options.mediaIds) : null;
  const result: UploadResult = {
    uploaded: [],
    shared: [],
    alreadyInMux: 0,
    needsNewLink: [],
    failed: [],
    notAvailable: picked ? [...picked].filter((id) => !plan.some((p) => p.mediaId === id && p.draft === wantDrafts)) : [],
  };

  // Read once, and only if something needs uploading; a video uploaded during this run is added so a copy later in the run finds it.
  let existingRows: Promise<VideoRecord[]> | null = null;
  const existing = () => (existingRows ??= videosRepo.kajabiVideosInMux());
  let linkMap: Promise<Map<string, Link>> | null = null;
  const links = () => (linkMap ??= sourceLinks(repos));

  for (const item of plan) {
    if (item.draft !== wantDrafts) continue;
    if (picked && !picked.has(item.mediaId)) continue;
    if (item.state === "uploaded") {
      result.alreadyInMux++;
      continue;
    }
    if (item.state === "no_link" || item.state === "link_expired") {
      result.needsNewLink.push({ mediaId: item.mediaId, lessonTitles: item.lessonTitles, reason: item.state === "link_expired" ? "expired" : "missing" });
      continue;
    }

    let videoId = item.retryVideoId;
    try {
      const sourceFingerprint = await fingerprint(item.downloadUrl!).catch(() => null);

      const match = await matchExistingVideo({ videosRepo, links, existing, hash, now }, item, fingerprintSize(sourceFingerprint));
      if (match.kind === "shared") {
        await videosRepo.createVideoAlias({ source_kind: "kajabi", source_key: item.mediaId, video_id: match.video.id, source_sha256: match.sha256 });
        result.shared.push({ mediaId: item.mediaId, videoId: match.video.id, sharedWithMediaId: match.video.source_key });
        continue;
      }
      if (match.kind === "needs_link") {
        result.needsNewLink.push({ mediaId: item.mediaId, lessonTitles: item.lessonTitles, reason: match.reason, candidateMediaId: match.candidateMediaId });
        continue;
      }
      const sourceSha256 = match.kind === "unique" ? match.sha256 : null;

      if (videoId) {
        await videosRepo.updateVideo(videoId, { status: "preparing", source_fingerprint: sourceFingerprint, source_sha256: sourceSha256 });
      } else {
        videoId = await videosRepo.createVideo({
          source_kind: "kajabi",
          source_key: item.mediaId,
          status: "preparing",
          quality: COURSE_VIDEO_QUALITY,
          source_fingerprint: sourceFingerprint,
          source_sha256: sourceSha256,
          duration_seconds: item.durationSeconds,
          has_burned_in_captions: true,
        });
      }

      const { assetId } = await api.createAsset({ url: item.downloadUrl!, videoId: videoId!, quality: COURSE_VIDEO_QUALITY });
      // Saved straight away: the webhook looks the video up by this id.
      await videosRepo.updateVideo(videoId!, { mux_asset_id: assetId }).catch((saveError: Error) => {
        throw new Error(`couldn't save the Mux asset id ${assetId}: ${saveError.message}`);
      });
      result.uploaded.push({ mediaId: item.mediaId, videoId: videoId!, assetId });
      const created = await videosRepo.videosByIds([videoId!]);
      if (created[0]) (await existing()).push(created[0]);
    } catch (error: any) {
      // Left errored so the next run retries it; a row that never got an asset id counts as failed too.
      if (videoId) await videosRepo.updateVideo(videoId, { status: "errored" }).catch((markError: Error) => console.error("Couldn't mark a video errored:", markError.message));
      result.failed.push({ mediaId: item.mediaId, lessonTitles: item.lessonTitles, error: error?.message ?? "upload failed" });
    }
  }
  return result;
}

export interface RefreshResult {
  checked: number;
  ready: number;
  errored: number;
  stillPreparing: number;
}

/** Brings videos still "preparing" up to date from Mux, for when the webhook hasn't (or can't) deliver. */
export async function refreshVideoStatuses(repos: MediaPlanRepos, api: CourseMuxApi): Promise<RefreshResult> {
  const videosRepo = repos.courses;
  const preparing = await videosRepo.preparingVideos();

  const result: RefreshResult = { checked: 0, ready: 0, errored: 0, stillPreparing: 0 };
  for (const video of preparing) {
    result.checked++;
    const status = await api.getAsset(video.mux_asset_id);
    if (status.status === "preparing") {
      result.stillPreparing++;
      continue;
    }
    await videosRepo.updateVideo(video.id, {
      status: status.status,
      ...(status.playbackId ? { mux_playback_id: status.playbackId } : {}),
      ...(status.durationSeconds !== undefined ? { duration_seconds: status.durationSeconds } : {}),
    });
    if (status.status === "ready") result.ready++;
    else result.errored++;
  }
  return result;
}
