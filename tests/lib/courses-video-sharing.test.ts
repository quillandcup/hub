import { afterEach, describe, it, expect, vi } from "vitest";
import { InMemoryDataset } from "@/lib/data/in-memory";
import { createInMemoryRepos } from "@/lib/data/repos";
import { createHash } from "node:crypto";
import {
  findLikelyCopies,
  hashSource,
  planCourseVideos,
  uploadCourseVideos,
  type CourseMuxApi,
} from "@/lib/courses/media";
import { durationsMatch, fingerprintSize, resolveVideosBySourceKeys, shortlistCopies } from "@/lib/courses/video-match";
import { processCourses } from "@/lib/courses/process";
import { videoRow } from "../helpers/course-fixtures";

/**
 * Identical recordings under different Kajabi media ids share one Mux asset: the cheap shortlist, the hash
 * that proves it, the alias that records it, and what step C and the plan then do with the alias. Fake
 * Mux, fake fetches and the in-memory repositories: nothing is downloaded or uploaded.
 */

const COURSE = "course-a";
const NOW = new Date("2026-10-20T12:00:00Z");
const link = (n: string, expiresAt = "2026-10-25T00:00:00Z") => ({ download_url: `https://kajabi.test/${n}?sig=1`, download_url_expires_at: expiresAt });

type LessonSeed = { id: string; media: string; duration?: number; source?: Record<string, unknown>; course?: string };
const lessonRow = (l: LessonSeed) =>
  ({
    kajabi_id: l.id,
    course_kajabi_id: l.course ?? COURSE,
    module_kajabi_id: null,
    position: 1,
    title: `Lesson ${l.id}`,
    publishing_option: "published",
    video_media_id: l.media,
    video_duration_seconds: l.duration ?? 600,
    video_source: l.source ?? link(l.media),
    deleted_at: null,
  }) as never;

function setup(lessons: LessonSeed[], videos: ReturnType<typeof videoRow>[] = []) {
  const dataset = new InMemoryDataset({ kajabiLessons: lessons.map(lessonRow), videos });
  const repos = createInMemoryRepos(dataset);
  let assets = 0;
  const api: CourseMuxApi = {
    createAsset: vi.fn(async () => ({ assetId: `asset-${++assets}` })),
    getAsset: vi.fn(async () => ({ status: "preparing" as const })),
  };
  return { dataset, repos, api };
}

/** Sources by link: the size the fingerprint reports and the bytes (as a label) the hash reports. */
function sources(table: Record<string, { size: number; bytes: string }>) {
  const find = (url: string) => {
    const key = Object.keys(table).find((k) => url.includes(`/${k}?`));
    if (!key) throw new Error(`unexpected source ${url}`);
    return table[key];
  };
  return {
    fingerprint: vi.fn(async (url: string) => `${find(url).size}|etag|stamp`),
    hash: vi.fn(async (url: string) => `sha:${find(url).bytes}`),
  };
}

const existingVideo = (id: string, media: string, over: Partial<ReturnType<typeof videoRow>> = {}) =>
  videoRow({ id, source_key: media, mux_asset_id: `asset-${id}`, status: "ready", duration_seconds: 600, source_fingerprint: "1000|etag|stamp", ...over });

describe("video matching helpers", () => {
  it("reads the size a fingerprint starts with, and nothing when it has none", () => {
    expect(fingerprintSize("1234|etag|stamp")).toBe(1234);
    expect(fingerprintSize("|etag|stamp")).toBeNull();
    expect(fingerprintSize("fp:https://x")).toBeNull();
    expect(fingerprintSize(null)).toBeNull();
  });

  it("matches durations within two seconds, and never an unknown one", () => {
    expect(durationsMatch(600, 601.9)).toBe(true);
    expect(durationsMatch(600, "602")).toBe(true);
    expect(durationsMatch(600, 602.1)).toBe(false);
    expect(durationsMatch(null, 600)).toBe(false);
    expect(durationsMatch(600, undefined)).toBe(false);
    // An empty text is not a zero-second video (Number("") is 0): found by the property test.
    expect(durationsMatch(0, "")).toBe(false);
    expect(durationsMatch(" ", 1)).toBe(false);
  });

  it("shortlists only other media ids with a similar length and a known, equal size", () => {
    const pool = [
      existingVideo("v1", "m-same"),
      existingVideo("v2", "m-other-size", { source_fingerprint: "999|e|s" }),
      existingVideo("v3", "m-other-length", { duration_seconds: 700 }),
      existingVideo("v4", "m-no-size", { source_fingerprint: null }),
      existingVideo("v5", "m-self"),
    ];
    const traits = { mediaId: "m-self", durationSeconds: 601, sizeBytes: 1000 };
    expect(shortlistCopies(traits, pool).map((v) => v.id)).toEqual(["v1"]);
    expect(shortlistCopies({ ...traits, sizeBytes: null }, pool)).toEqual([]);
  });
});

describe("resolving a media id through an alias", () => {
  it("prefers a usable own video, then the alias target, and leaves unknown ids out", async () => {
    const { repos, dataset } = setup([], [existingVideo("v1", "m-canon"), existingVideo("v2", "m-own"), videoRow({ id: "v3", source_key: "m-failed", status: "errored" })]);
    dataset.videoAliases.push(
      { id: "vali_AAAAAAAAAAA1", source_kind: "kajabi", source_key: "m-copy", video_id: "v1", source_sha256: "sha:x", created_at: "2026-01-01T00:00:00Z" },
      { id: "vali_AAAAAAAAAAA2", source_kind: "kajabi", source_key: "m-own", video_id: "v1", source_sha256: "sha:x", created_at: "2026-01-01T00:00:00Z" },
      { id: "vali_AAAAAAAAAAA3", source_kind: "kajabi", source_key: "m-failed", video_id: "v1", source_sha256: "sha:x", created_at: "2026-01-01T00:00:00Z" },
      { id: "vali_AAAAAAAAAAA4", source_kind: "kajabi", source_key: "m-dangling", video_id: "v-gone", source_sha256: "sha:x", created_at: "2026-01-01T00:00:00Z" }
    );
    const resolved = await resolveVideosBySourceKeys(repos.courses, "kajabi", ["m-canon", "m-own", "m-copy", "m-failed", "m-dangling", "m-nothing"]);
    expect([...resolved].map(([k, r]) => [k, r.video.id, r.shared]).sort()).toEqual([
      ["m-canon", "v1", false],
      ["m-copy", "v1", true],
      ["m-failed", "v1", true],
      ["m-own", "v2", false],
    ]);
  });

  it("records an alias once: a repeat changes nothing", async () => {
    const { repos, dataset } = setup([], [existingVideo("v1", "m-canon")]);
    await repos.courses.createVideoAlias({ source_kind: "kajabi", source_key: "m-copy", video_id: "v1", source_sha256: "sha:a" });
    await repos.courses.createVideoAlias({ source_kind: "kajabi", source_key: "m-copy", video_id: "v1", source_sha256: "sha:b" });
    expect(dataset.videoAliases).toHaveLength(1);
    expect(dataset.videoAliases[0]).toMatchObject({ source_sha256: "sha:a" });
    expect(dataset.videoAliases[0].id).toMatch(/^vali_/);
    expect(await repos.courses.videoAliasesBySourceKeys("upload", ["m-copy"])).toEqual([]);
  });
});

describe("uploading a video that may be a copy", () => {
  it("shares an existing video whose bytes are identical: no Mux asset, an alias, the hash kept on the existing video", async () => {
    const { repos, api, dataset } = setup([{ id: "l-new", media: "m-new" }, { id: "l-old", media: "m-old", course: "course-b" }], [existingVideo("v1", "m-old")]);
    const io = sources({ "m-new": { size: 1000, bytes: "same" }, "m-old": { size: 1000, bytes: "same" } });

    const result = await uploadCourseVideos(repos, api, COURSE, NOW, io.fingerprint, {}, io.hash);

    expect(result.shared).toEqual([{ mediaId: "m-new", videoId: "v1", sharedWithMediaId: "m-old" }]);
    expect(result.uploaded).toEqual([]);
    expect(api.createAsset).not.toHaveBeenCalled();
    expect(dataset.videoAliases).toMatchObject([{ source_key: "m-new", video_id: "v1", source_sha256: "sha:same" }]);
    expect(dataset.videos.find((v) => v.id === "v1")?.source_sha256).toBe("sha:same");
    // No row of its own: the media id plays the existing video.
    expect(dataset.videos.some((v) => v.source_key === "m-new")).toBe(false);
  });

  it("is idempotent: the next run finds the alias and does nothing", async () => {
    const { repos, api, dataset } = setup([{ id: "l-new", media: "m-new" }, { id: "l-old", media: "m-old", course: "course-b" }], [existingVideo("v1", "m-old")]);
    const io = sources({ "m-new": { size: 1000, bytes: "same" }, "m-old": { size: 1000, bytes: "same" } });
    await uploadCourseVideos(repos, api, COURSE, NOW, io.fingerprint, {}, io.hash);
    io.fingerprint.mockClear();
    io.hash.mockClear();

    const again = await uploadCourseVideos(repos, api, COURSE, NOW, io.fingerprint, {}, io.hash);

    expect(again).toMatchObject({ uploaded: [], shared: [], alreadyInMux: 1 });
    expect(io.hash).not.toHaveBeenCalled();
    expect(api.createAsset).not.toHaveBeenCalled();
    expect(dataset.videoAliases).toHaveLength(1);
    const plan = await planCourseVideos(repos, COURSE, NOW);
    expect(plan[0]).toMatchObject({ mediaId: "m-new", state: "uploaded", sharedVideoId: "v1", retryVideoId: null });
  });

  it("uploads normally when nothing looks like a copy, downloads nothing, and keeps no hash", async () => {
    const { repos, api, dataset } = setup([{ id: "l-new", media: "m-new", duration: 900 }], [existingVideo("v1", "m-old")]);
    const io = sources({ "m-new": { size: 1000, bytes: "x" } });

    const result = await uploadCourseVideos(repos, api, COURSE, NOW, io.fingerprint, {}, io.hash);

    expect(result.uploaded).toHaveLength(1);
    expect(io.hash).not.toHaveBeenCalled();
    expect(dataset.videos.find((v) => v.source_key === "m-new")).toMatchObject({ source_sha256: null, source_fingerprint: "1000|etag|stamp" });
  });

  it("uploads when a candidate has the same length and size but different bytes, keeping both hashes", async () => {
    const { repos, api, dataset } = setup([{ id: "l-new", media: "m-new" }, { id: "l-old", media: "m-old", course: "course-b" }], [existingVideo("v1", "m-old")]);
    const io = sources({ "m-new": { size: 1000, bytes: "new" }, "m-old": { size: 1000, bytes: "old" } });

    const result = await uploadCourseVideos(repos, api, COURSE, NOW, io.fingerprint, {}, io.hash);

    expect(result.shared).toEqual([]);
    expect(result.uploaded).toHaveLength(1);
    expect(dataset.videoAliases).toEqual([]);
    expect(dataset.videos.find((v) => v.source_key === "m-new")?.source_sha256).toBe("sha:new");
    expect(dataset.videos.find((v) => v.id === "v1")?.source_sha256).toBe("sha:old");
  });

  it("uses the hash kept from an earlier run instead of downloading the existing video again", async () => {
    const { repos, api } = setup([{ id: "l-new", media: "m-new" }], [existingVideo("v1", "m-old", { source_sha256: "sha:same" })]);
    const io = sources({ "m-new": { size: 1000, bytes: "same" } });

    const result = await uploadCourseVideos(repos, api, COURSE, NOW, io.fingerprint, {}, io.hash);

    expect(result.shared).toHaveLength(1);
    expect(io.hash).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["expired", link("m-old", "2026-10-20T12:01:00Z"), "expired"],
    ["missing", { download_url: null, download_url_expires_at: null }, "missing"],
  ])("reports a candidate whose link is %s as needing a link and uploads nothing for it", async (_name, source, reason) => {
    const { repos, api, dataset } = setup([{ id: "l-new", media: "m-new" }, { id: "l-old", media: "m-old", course: "course-b", source }], [existingVideo("v1", "m-old")]);
    const io = sources({ "m-new": { size: 1000, bytes: "new" }, "m-old": { size: 1000, bytes: "old" } });

    const result = await uploadCourseVideos(repos, api, COURSE, NOW, io.fingerprint, {}, io.hash);

    expect(result.needsNewLink).toEqual([{ mediaId: "m-new", lessonTitles: ["Lesson l-new"], reason, candidateMediaId: "m-old" }]);
    expect(result.uploaded).toEqual([]);
    expect(api.createAsset).not.toHaveBeenCalled();
    expect(dataset.videos.some((v) => v.source_key === "m-new")).toBe(false);
  });

  it("still shares when another candidate cannot be checked but one with a kept hash matches", async () => {
    const { repos, api } = setup(
      [{ id: "l-new", media: "m-new" }],
      [existingVideo("v1", "m-unchecked"), existingVideo("v2", "m-known", { source_sha256: "sha:same" })]
    );
    const io = sources({ "m-new": { size: 1000, bytes: "same" } });

    const result = await uploadCourseVideos(repos, api, COURSE, NOW, io.fingerprint, {}, io.hash);

    expect(result.shared).toMatchObject([{ videoId: "v2" }]);
    expect(result.needsNewLink).toEqual([]);
  });

  it("does not hash when the size is unknown, and a failing hash fails that video only", async () => {
    const { repos, api } = setup([{ id: "l-a", media: "m-a" }, { id: "l-b", media: "m-b", duration: 700 }], [existingVideo("v1", "m-old"), existingVideo("v2", "m-old2", { duration_seconds: 700 })]);
    const hash = vi.fn(async () => {
      throw new Error("source answered 403");
    });
    // m-a: fingerprint fails (size unknown), so it is uploaded without a download; m-b: same size as v2, the hash fails.
    const fingerprint = vi.fn(async (url: string) => {
      if (url.includes("/m-a?")) throw new Error("nope");
      return "1000|e|s";
    });

    const result = await uploadCourseVideos(repos, api, COURSE, NOW, fingerprint, {}, hash);

    expect(result.uploaded.map((u) => u.mediaId)).toEqual(["m-a"]);
    expect(result.failed).toMatchObject([{ mediaId: "m-b", error: "source answered 403" }]);
  });

  it("recognises a copy of a video uploaded earlier in the same run", async () => {
    const { repos, api, dataset } = setup([
      { id: "l-1", media: "m-1" },
      { id: "l-2", media: "m-2" },
    ]);
    const io = sources({ "m-1": { size: 1000, bytes: "same" }, "m-2": { size: 1000, bytes: "same" } });

    const result = await uploadCourseVideos(repos, api, COURSE, NOW, io.fingerprint, {}, io.hash);

    expect(result.uploaded.map((u) => u.mediaId)).toEqual(["m-1"]);
    expect(result.shared).toMatchObject([{ mediaId: "m-2", sharedWithMediaId: "m-1" }]);
    expect(api.createAsset).toHaveBeenCalledTimes(1);
    expect(dataset.videos.map((v) => v.source_key)).toEqual(["m-1"]);
  });

  it("retries an errored video of its own into the same row when it is not a copy, and shares instead when it is", async () => {
    const errored = videoRow({ id: "v-err", source_key: "m-new", status: "errored" });
    const { repos, api, dataset } = setup([{ id: "l-new", media: "m-new" }, { id: "l-old", media: "m-old", course: "course-b" }], [existingVideo("v1", "m-old"), errored]);
    const io = sources({ "m-new": { size: 1000, bytes: "same" }, "m-old": { size: 1000, bytes: "same" } });

    const result = await uploadCourseVideos(repos, api, COURSE, NOW, io.fingerprint, {}, io.hash);

    expect(result.shared).toMatchObject([{ mediaId: "m-new", videoId: "v1" }]);
    expect(api.createAsset).not.toHaveBeenCalled();
    // The failed row stays, but the alias is what the media id plays.
    expect(dataset.videos.find((v) => v.id === "v-err")?.status).toBe("errored");
    const resolved = await resolveVideosBySourceKeys(repos.courses, "kajabi", ["m-new"]);
    expect(resolved.get("m-new")).toMatchObject({ shared: true, video: { id: "v1" } });
  });
});

describe("planning shows likely copies without downloading", () => {
  it("lists existing videos of the same length, with whether the size agrees", async () => {
    const { repos } = setup(
      [
        { id: "l-1", media: "m-1" },
        { id: "l-2", media: "m-2" },
        { id: "l-3", media: "m-3", duration: 100 },
      ],
      [existingVideo("v1", "m-old")]
    );
    const io = sources({ "m-1": { size: 1000, bytes: "a" }, "m-2": { size: 5, bytes: "b" } });
    const plan = await planCourseVideos(repos, COURSE, NOW);

    const copies = await findLikelyCopies(repos, plan, io.fingerprint);

    expect([...copies]).toEqual([["m-1", [{ mediaId: "m-old", videoId: "v1", sameSize: true }]]]);
    // Only the sources with a similar length were asked for their size, and nothing was hashed.
    expect(io.fingerprint).toHaveBeenCalledTimes(2);
    expect(io.hash).not.toHaveBeenCalled();
  });

  it("keeps a candidate whose size could not be compared (expired link) and nothing when no video is in Mux", async () => {
    const withExpired = setup([{ id: "l-1", media: "m-1", source: link("m-1", "2026-10-20T12:01:00Z") }], [existingVideo("v1", "m-old")]);
    const plan = await planCourseVideos(withExpired.repos, COURSE, NOW);
    expect([...(await findLikelyCopies(withExpired.repos, plan, vi.fn()))]).toEqual([["m-1", [{ mediaId: "m-old", videoId: "v1", sameSize: null }]]]);

    const empty = setup([{ id: "l-1", media: "m-1" }]);
    expect((await findLikelyCopies(empty.repos, await planCourseVideos(empty.repos, COURSE, NOW), vi.fn())).size).toBe(0);
    expect((await findLikelyCopies(empty.repos, [], vi.fn())).size).toBe(0);
  });
});

describe("step C links a lesson to the shared video", () => {
  it("points a lesson whose media id is an alias at the canonical video", async () => {
    const { repos, dataset } = setup([{ id: "l-new", media: "m-new" }], [existingVideo("v1", "m-old")]);
    dataset.videoAliases.push({ id: "vali_AAAAAAAAAAA1", source_kind: "kajabi", source_key: "m-new", video_id: "v1", source_sha256: "sha:x", created_at: "2026-01-01T00:00:00Z" });
    dataset.kajabiCourses.push({ kajabi_id: COURSE, title: "Course A", publishing_option: "published", raw_payload: {}, fetched_at: "2026-01-01T00:00:00Z", deleted_at: null } as never);

    await processCourses(repos, { courseKajabiId: COURSE });

    const lesson = dataset.courseLessons.find((l) => l.source_key === "l-new");
    expect(lesson?.video_id).toBe("v1");
  });
});

describe("hashSource", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("hashes the bytes of the source as they stream in, in any chunking", async () => {
    const chunks = ["part one, ", "part two, ", "and the rest"].map((c) => new TextEncoder().encode(c));
    vi.stubGlobal("fetch", async () => new Response(new ReadableStream({ start(c) { chunks.forEach((x) => c.enqueue(x)); c.close(); } })));
    expect(await hashSource("https://kajabi.test/a")).toBe(createHash("sha256").update("part one, part two, and the rest").digest("hex"));
  });

  it("refuses a source that answers with an error", async () => {
    vi.stubGlobal("fetch", async () => new Response("denied", { status: 403 }));
    await expect(hashSource("https://kajabi.test/a")).rejects.toThrow("source answered 403");
  });
});
