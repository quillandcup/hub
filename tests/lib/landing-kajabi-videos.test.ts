import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { KAJABI_PHOTO_HOSTS, WISTIA_DELIVERY_HOSTS, WISTIA_EMBED_HOST } from "@/lib/config";
import { InMemoryDataset } from "@/lib/data/in-memory";
import { createInMemoryRepos, type Repos } from "@/lib/data/repos";
import type { VideoRef } from "@/lib/landing/kajabi-lookups";
import { importKajabiExport, type FetchPicture } from "@/lib/landing/kajabi-import-service";
import {
  chooseFile,
  defaultVideoFetchers,
  findBackgroundWistiaId,
  findBlockWistiaId,
  MAX_CLIP_BYTES,
  MAX_CLIP_SECONDS,
  MAX_VIDEOS_PER_PAGE,
  migrateVideos,
  parseWistiaMedia,
  patchBlock,
  videoNote,
  type VideoFetchers,
} from "@/lib/landing/kajabi-videos";
import type { ClipMuxApi } from "@/lib/mux";
import { setNetHooks, type Transport } from "@/lib/net/safe-fetch";
import { block, exportSettings, exportZip, PNG_1X1 } from "@/tests/helpers/kajabi-export";

/** Everything here is made up: Kajabi, Wistia and Mux ids, page paths and files. Nothing was read from a real page or account. */

const DELIVERY = WISTIA_DELIVERY_HOSTS[0];
const POSTER = `https://${KAJABI_PHOTO_HOSTS[0]}/kajabi-storefronts-production/themes/1/settings_images/poster.png`;
const SECTION = "1600000000900";
const BLOCK = "1600000000700_0";
const BG_ID = "abcde12345";
const BLOCK_ID = "fghij67890";

const backgroundHtml = (id = BG_ID, poster = POSTER) => `<section><div id="wistia_${SECTION}_${id}" class="backgroundVideo" data-src="${id}" data-img="${poster}"></div></section>`;
const blockHtml = (inner: string) => `<div id="block-${BLOCK}" class="block-type--video"><div class="video">${inner}</div></div><div id="block-1600000000800_0">${`<div class="wistia_embed wistia_async_zzzzzzzzzz"></div>`}</div>`;
const page = (...parts: string[]) => `<html><body>${parts.join("")}</body></html>`;

const file = (type: string, short: number, bytes: number, over: Record<string, unknown> = {}) => ({
  type,
  container: "mp4",
  width: Math.round((short * 9) / 16),
  height: short,
  size: bytes,
  status: 2,
  url: `https://${DELIVERY}/deliveries/${type}${short}.bin`,
  ...over,
});
const media = (id: string, over: Record<string, unknown> = {}, assets: Record<string, unknown>[] = []) => ({
  media: {
    hashedId: id,
    type: "Video",
    duration: 19.6,
    assets: [
      { ...file("original", 1080, 30_000_000), container: null },
      file("mp4_video", 400, 1_000_000),
      file("md_mp4_video", 960, 4_000_000),
      file("hd_mp4_video", 1080, 12_000_000),
      { ...file("still_image", 1080, 300_000), container: null, url: `https://${DELIVERY}/deliveries/still.bin` },
      ...assets,
    ],
    ...over,
  },
});

describe("finding the Wistia media on the live page", () => {
  it("reads a background video's media and poster from the element with class backgroundVideo", () => {
    expect(findBackgroundWistiaId(page(backgroundHtml()), SECTION)).toEqual({ wistiaId: BG_ID, posterUrl: POSTER });
  });

  it("does not take another section's video, a stand-in clip, or an id it cannot read", () => {
    expect(findBackgroundWistiaId(page(backgroundHtml()), "1600000000111")).toMatchObject({ absent: true });
    expect(findBackgroundWistiaId(page(backgroundHtml("aifhr9jyfk")), SECTION)).toMatchObject({ problem: expect.stringContaining("stand-in"), absent: true });
    expect(findBackgroundWistiaId(page(backgroundHtml("ABCDE12345")), SECTION)).toEqual({ problem: expect.stringContaining("isn't one we can read") });
    expect(findBackgroundWistiaId(page(backgroundHtml()), "bad key!")).toEqual({ problem: expect.stringContaining("not one the live page uses") });
    expect(findBackgroundWistiaId(`<div id="wistia_${SECTION}_${BG_ID}" class="other" data-src="${BG_ID}"></div>`, SECTION)).toMatchObject({ absent: true });
  });

  it("leaves out a poster that is not an https address", () => {
    expect(findBackgroundWistiaId(page(backgroundHtml(BG_ID, "javascript:alert(1)")), SECTION)).toEqual({ wistiaId: BG_ID });
  });

  it("reads a Video block's media from the embed inside that block only", () => {
    expect(findBlockWistiaId(page(blockHtml(`<div class="wistia_embed wistia_async_${BLOCK_ID}"></div>`)), BLOCK)).toEqual({ wistiaId: BLOCK_ID });
    expect(findBlockWistiaId(page(blockHtml(`<script src="https://${WISTIA_EMBED_HOST}/embed/medias/${BLOCK_ID}.jsonp"></script>`)), BLOCK)).toEqual({ wistiaId: BLOCK_ID });
    expect(findBlockWistiaId(page(blockHtml(`<div data-wistia-id="${BLOCK_ID}"></div>`)), BLOCK)).toEqual({ wistiaId: BLOCK_ID });
  });

  it("says the page shows only a poster picture where Kajabi has no video, and does not take the next block's video", () => {
    const found = findBlockWistiaId(page(blockHtml(`<img alt="Video Poster Image" src="${POSTER}">`)), BLOCK);
    expect(found).toMatchObject({ absent: true, problem: expect.stringContaining("only a picture") });
    expect(findBlockWistiaId(page("<div></div>"), BLOCK)).toMatchObject({ absent: true });
    expect(findBlockWistiaId(page(blockHtml("")), "bad key!")).toEqual({ problem: expect.stringContaining("not one the live page uses") });
  });
});

describe("choosing the file to hand to Mux", () => {
  it("takes the biggest rendition of a 1080p class, never the original", () => {
    const chosen = chooseFile(media("x").media.assets);
    expect(chosen).toMatchObject({ height: 1080, bytes: 12_000_000, url: `https://${DELIVERY}/deliveries/hd_mp4_video1080.bin` });
  });

  it("steps down a size when the biggest is over the byte cap", () => {
    const assets = [file("hd_mp4_video", 1080, MAX_CLIP_BYTES + 1), file("md_mp4_video", 960, 4_000_000)];
    expect(chooseFile(assets)).toMatchObject({ height: 960 });
  });

  it("takes the smallest of the larger ones when every rendition is bigger than 1080p, and the original only when there is nothing else", () => {
    expect(chooseFile([file("hd_mp4_video", 2160, 9_000_000), file("hd_mp4_video", 1440, 8_000_000)])).toMatchObject({ height: 1440 });
    expect(chooseFile([{ ...file("original", 1080, 30_000_000), container: null }])).toMatchObject({ bytes: 30_000_000 });
    expect(chooseFile([{ ...file("original", 1080, MAX_CLIP_BYTES + 1), container: null }])).toBeNull();
  });

  it("never uses a file that is not on a Wistia download host over https, or one that isn't ready", () => {
    const bad = [
      file("hd_mp4_video", 1080, 1_000_000, { url: "https://evil.example/deliveries/a.bin" }),
      file("md_mp4_video", 960, 1_000_000, { url: `http://${DELIVERY}/deliveries/a.bin` }),
      file("mp4_video", 400, 1_000_000, { url: `https://${DELIVERY}.evil.example/a.bin` }),
      file("iphone_video", 640, 1_000_000, { status: 1 }),
      file("iphone_video", 360, 0),
      file("iphone_video", 360, 1_000_000, { url: 5 }),
    ];
    expect(chooseFile(bad)).toBeNull();
  });
});

describe("reading Wistia's embed data", () => {
  it("gives the clip, its length, the chosen file and its own still", () => {
    expect(parseWistiaMedia(media(BG_ID), BG_ID)).toEqual({
      clip: { wistiaId: BG_ID, durationSeconds: 19.6, file: expect.objectContaining({ bytes: 12_000_000 }), stillUrl: `https://${DELIVERY}/deliveries/still.bin` },
    });
  });

  it("refuses data for another video, a clip that is too long, and data with no usable file", () => {
    expect(parseWistiaMedia(media("zzzzzzzzzz"), BG_ID)).toEqual({ problem: expect.stringContaining("isn't the video that was asked for") });
    expect(parseWistiaMedia("nope", BG_ID)).toMatchObject({ problem: expect.any(String) });
    expect(parseWistiaMedia(media(BG_ID, { duration: MAX_CLIP_SECONDS + 1 }), BG_ID)).toEqual({ problem: expect.stringContaining(`over the ${MAX_CLIP_SECONDS} second limit`) });
    expect(parseWistiaMedia(media(BG_ID, { duration: 0 }), BG_ID)).toEqual({ problem: expect.stringContaining("no length") });
    expect(parseWistiaMedia(media(BG_ID, { type: "Audio" }), BG_ID)).toEqual({ problem: expect.stringContaining("isn't a video") });
    expect(parseWistiaMedia(media(BG_ID, { assets: [] }), BG_ID)).toEqual({ problem: expect.stringContaining("no MP4 file") });
    const heavy = { media: { ...media(BG_ID).media, assets: [file("hd_mp4_video", 1080, MAX_CLIP_BYTES + 1, { size: MAX_CLIP_BYTES + 1 })] } };
    expect(parseWistiaMedia(heavy, BG_ID)).toEqual({ problem: expect.stringContaining("MB or not on a Wistia download host") });
  });

  it("points the still only at a Wistia download host", () => {
    const strange = media(BG_ID, {}, [{ ...file("still_image", 1080, 1000), container: null, url: "https://evil.example/s.bin" }]);
    strange.media.assets = strange.media.assets.filter((a) => !(a.type === "still_image" && String(a.url).includes(DELIVERY)));
    expect(parseWistiaMedia(strange, BG_ID)).toMatchObject({ clip: { stillUrl: null } });
  });
});

describe("the default fetcher for Wistia's data", () => {
  const seen: string[] = [];
  const transport =
    (answer: (url: URL) => { status: number; location?: string; body?: string }): Transport =>
    async (req) => {
      seen.push(req.url.href);
      const a = answer(req.url);
      return { status: a.status, headers: { "content-type": "application/json", ...(a.location ? { location: a.location } : {}) }, body: (async function* () { yield Buffer.from(a.body ?? ""); })(), destroy: () => {} };
    };
  beforeEach(() => {
    seen.length = 0;
  });
  afterEach(() => setNetHooks());
  const open = { resolve: async () => [{ address: "93.184.216.34" }] };

  it("asks the fixed Wistia host for the media's JSON and parses it", async () => {
    setNetHooks({ ...open, transport: transport(() => ({ status: 200, body: JSON.stringify({ media: { hashedId: BG_ID } }) })) });
    expect(await defaultVideoFetchers.media(BG_ID)).toEqual({ media: { hashedId: BG_ID } });
    expect(seen).toEqual([`https://${WISTIA_EMBED_HOST}/embed/medias/${BG_ID}.json`]);
  });

  it("never asks for an id that is not a Wistia id, and gives up on a redirect to another host, bad JSON or an error", async () => {
    setNetHooks({ ...open, transport: transport(() => ({ status: 200, body: "{}" })) });
    expect(await defaultVideoFetchers.media("../../etc/passwd")).toBeNull();
    expect(await defaultVideoFetchers.media("ABCDE12345")).toBeNull();
    expect(seen).toEqual([]);
    setNetHooks({ ...open, transport: transport((u) => (u.hostname === WISTIA_EMBED_HOST ? { status: 302, location: "https://evil.example/x.json" } : { status: 200, body: "{}" })) });
    expect(await defaultVideoFetchers.media(BG_ID)).toBeNull();
    setNetHooks({ ...open, transport: transport(() => ({ status: 200, body: "not json" })) });
    expect(await defaultVideoFetchers.media(BG_ID)).toBeNull();
    setNetHooks({ ...open, transport: transport(() => ({ status: 404 })) });
    expect(await defaultVideoFetchers.media(BG_ID)).toBeNull();
  });
});

// ---- the step ------------------------------------------------------------------------------------------------------------

const ref = (over: Partial<VideoRef> = {}): VideoRef => ({ blockId: "Section-1", kind: "background", kajabiId: "KV1", sectionKey: SECTION, name: "Section", hasStill: true, ...over });
const blockRef = (over: Partial<VideoRef> = {}) => ref({ blockId: "Image-1", kind: "block", sectionKey: "1600000000600", blockKey: BLOCK, posterPlaceholder: "kajabi-import-picture:1", ...over });

function fakes(over: { html?: string | null; media?: Record<string, unknown>; mux?: "ok" | "fail" | "none" } = {}) {
  const created: { url: string; source: string; title: string }[] = [];
  const mediaCalls: string[] = [];
  const fetchers: VideoFetchers = {
    html: async () => (over.html === undefined ? page(backgroundHtml(), blockHtml(`<div class="wistia_embed wistia_async_${BLOCK_ID}"></div>`)) : over.html),
    media: async (id) => {
      mediaCalls.push(id);
      return over.media?.[id] ?? media(id);
    },
  };
  const mux: ClipMuxApi | null =
    over.mux === "none"
      ? null
      : {
          createClip: async (opts) => {
            if (over.mux === "fail") throw new Error("Mux said no\nwith a long reason");
            created.push(opts);
            return { assetId: `asset-${created.length}`, playbackId: `PlaybackId${created.length}ABCDEF` };
          },
        };
  return { fetchers, mux, created, mediaCalls };
}

describe("migrateVideos", () => {
  let imports: Repos["landingVideoImports"];
  beforeEach(() => {
    imports = createInMemoryRepos(new InMemoryDataset()).landingVideoImports;
  });
  const run = (refs: VideoRef[], f: ReturnType<typeof fakes>, originalPath: string | undefined = "/example-page") => migrateVideos(refs, { originalPath, userId: null }, { fetchers: f.fetchers, mux: f.mux, imports });

  it("makes a Mux asset from the chosen file, named for the import, and remembers it", async () => {
    const f = fakes();
    const out = await run([ref({ hasStill: false })], f);
    expect(out.get("Section-1")).toEqual({ ok: true, playbackId: "PlaybackId1ABCDEF", reused: false, stillUrl: POSTER });
    expect(f.created).toEqual([{ url: `https://${DELIVERY}/deliveries/hd_mp4_video1080.bin`, source: BG_ID, title: "Kajabi import: video KV1" }]);
    expect(await imports.byWistiaId(BG_ID)).toMatchObject({ muxAssetId: "asset-1", muxPlaybackId: "PlaybackId1ABCDEF", durationSeconds: 19.6, kajabiVideoId: "KV1" });
  });

  it("makes no second asset for the same clip: a re-import, or another section showing it, reuses the first", async () => {
    const f = fakes();
    await run([ref()], f);
    const again = await run([ref({ blockId: "Section-9" })], f);
    expect(again.get("Section-9")).toMatchObject({ ok: true, reused: true, playbackId: "PlaybackId1ABCDEF" });
    expect(f.created).toHaveLength(1);
  });

  it("uses the clip's own still only for a section that has none, and the page's poster before Wistia's", async () => {
    const f = fakes({ html: page(backgroundHtml(BG_ID, "")) });
    const out = await run([ref({ hasStill: false })], f);
    expect(out.get("Section-1")).toMatchObject({ ok: true, stillUrl: `https://${DELIVERY}/deliveries/still.bin` });
    expect((await run([ref({ blockId: "Section-2", hasStill: true })], fakes()) ).get("Section-2")).toMatchObject({ stillUrl: null });
  });

  it("moves a Video block whose embed is on the page", async () => {
    const f = fakes();
    const out = await run([blockRef()], f);
    expect(out.get("Image-1")).toMatchObject({ ok: true, reused: false });
    expect(f.created[0].source).toBe(BLOCK_ID);
  });

  it("says why when the page's address was not given or is not on the Kajabi site", async () => {
    const f = fakes();
    expect((await run([ref()], f, "")).get("Section-1")).toEqual({ ok: false, problem: expect.stringContaining("no page address was given") });
    expect((await run([ref()], f, "https://evil.example/x")).get("Section-1")).toEqual({ ok: false, problem: "that isn't a page address on the Kajabi site" });
    expect(f.created).toEqual([]);
  });

  it("says why when the live page can't be read, or shows no video there (and that the page was read)", async () => {
    expect((await run([ref()], fakes({ html: null }))).get("Section-1")).toEqual({ ok: false, problem: "the live page /example-page couldn't be read" });
    const poster = fakes({ html: page(blockHtml(`<img src="${POSTER}">`)) });
    expect((await run([blockRef()], poster)).get("Image-1")).toMatchObject({ ok: false, absent: true });
    expect(poster.created).toEqual([]);
  });

  it("refuses a clip over the length or size caps before any asset is made", async () => {
    const long = fakes({ media: { [BG_ID]: media(BG_ID, { duration: 600 }) } });
    expect((await run([ref()], long)).get("Section-1")).toEqual({ ok: false, problem: expect.stringContaining("second limit") });
    const heavy = fakes({ media: { [BG_ID]: { media: { ...media(BG_ID).media, assets: [file("hd_mp4_video", 1080, MAX_CLIP_BYTES + 1)] } } } });
    expect((await run([ref()], heavy)).get("Section-1")).toEqual({ ok: false, problem: expect.stringContaining("MB") });
    expect(long.created.concat(heavy.created)).toEqual([]);
  });

  it("refuses data that points at a file off Wistia's hosts", async () => {
    const evil = fakes({ media: { [BG_ID]: { media: { ...media(BG_ID).media, assets: [file("hd_mp4_video", 1080, 1000, { url: "https://evil.example/a.bin" })] } } } });
    expect((await run([ref()], evil)).get("Section-1")).toMatchObject({ ok: false });
    expect(evil.created).toEqual([]);
  });

  it("says why when Wistia's data can't be had, Mux isn't set up here, or Mux refuses (short, one line)", async () => {
    const down = fakes();
    down.fetchers.media = async () => null;
    expect((await run([ref()], down)).get("Section-1")).toEqual({ ok: false, problem: "Wistia's data for the video couldn't be read" });
    expect((await run([ref()], fakes({ mux: "none" }))).get("Section-1")).toEqual({ ok: false, problem: "Mux isn't set up in this environment" });
    const refused = (await run([ref()], fakes({ mux: "fail" }))).get("Section-1");
    expect(refused).toEqual({ ok: false, problem: "Mux didn't accept it (Mux said no with a long reason)" });
    expect(await imports.byWistiaId(BG_ID)).toBeNull();
  });

  it("moves only the first few videos of a page", async () => {
    const f = fakes();
    const refs = Array.from({ length: MAX_VIDEOS_PER_PAGE + 1 }, (_, i) => ref({ blockId: `Section-${i}` }));
    const out = await run(refs, f);
    expect(out.get(`Section-${MAX_VIDEOS_PER_PAGE}`)).toEqual({ ok: false, problem: expect.stringContaining("only the first") });
  });

  it("does nothing, and fetches nothing, when the page has no videos", async () => {
    const f = fakes();
    expect((await run([], f)).size).toBe(0);
  });

  it("never throws: an unexpected failure is a plain note", async () => {
    const f = fakes();
    f.fetchers.media = async () => {
      throw new Error("boom");
    };
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect((await run([ref()], f)).get("Section-1")).toEqual({ ok: false, problem: "Wistia's data for the video couldn't be read" });
    spy.mockRestore();
  });
});

describe("patchBlock and the report's words", () => {
  const data = { content: [{ type: "Section", props: { id: "s1", content: [{ type: "Image", props: { id: "i1", imageAssetId: "p", alt: "x", size: "full" } }] } }] };

  it("sets a prop on a block at any depth, or turns it into another type keeping only its id", () => {
    expect(patchBlock(data, "s1", { backgroundVideoPlaybackId: "AbCdEfGh12" }).content[0].props).toMatchObject({ backgroundVideoPlaybackId: "AbCdEfGh12", id: "s1" });
    const turned = patchBlock(data, "i1", { url: "https://player.mux.com/AbCdEfGh12", title: "" }, "Video");
    expect((turned.content[0].props.content as { type: string; props: object }[])[0]).toEqual({ type: "Video", props: { id: "i1", url: "https://player.mux.com/AbCdEfGh12", title: "" } });
    expect(JSON.stringify(data)).toContain("imageAssetId");
  });

  it("says what happened to each kind of video, precisely", () => {
    const ok = { ok: true as const, playbackId: "AbCdEfGh12", reused: false, stillUrl: null };
    expect(videoNote(ref(), ok, false)).toMatchObject({ kind: "approximated", text: expect.stringContaining("moved to Mux") });
    expect(videoNote(ref({ hasStill: false }), ok, true).text).toContain("clip's own still picture");
    expect(videoNote(ref({ hasStill: false }), ok, false).text).toContain("add one in the editor");
    expect(videoNote(ref(), { ...ok, reused: true }, false).text).toContain("already there from an earlier import");
    expect(videoNote(ref(), { ok: false, problem: "Mux isn't set up in this environment" }, false)).toMatchObject({ kind: "left_out", text: expect.stringContaining("could not be moved to Mux: Mux isn't set up") });
    expect(videoNote(ref({ hasStill: false }), { ok: false, problem: "x" }, false).text).toContain("plain background");
    expect(videoNote(blockRef(), ok, false).text).toContain("Kajabi video KV1");
    expect(videoNote(blockRef(), { ok: false, problem: "no video", absent: true }, false)).toMatchObject({ kind: "approximated", text: expect.stringContaining("nothing is lost") });
    expect(videoNote(blockRef(), { ok: false, problem: "the page couldn't be read" }, false)).toMatchObject({ kind: "todo", text: expect.stringContaining("replace the picture with a Video block") });
    expect(videoNote(blockRef({ posterPlaceholder: undefined }), { ok: false, problem: "x" }, false)).toMatchObject({ kind: "todo", text: expect.stringContaining("paste that link into the Video block") });
  });
});

// ---- the whole import --------------------------------------------------------------------------------------------------

describe("importKajabiExport with videos", () => {
  const USER = "00000000-0000-4000-a000-0000000000a1";
  const storage = { from: () => ({ upload: async () => ({ error: null }) }) } as never;
  let dataset: InMemoryDataset;
  let repos: Repos;
  const fetched: string[] = [];
  const pictures: FetchPicture = async (url) => (fetched.push(url), { bytes: Buffer.from(PNG_1X1) });

  beforeEach(() => {
    dataset = new InMemoryDataset();
    repos = createInMemoryRepos(dataset);
    fetched.length = 0;
  });

  /** A page of a section with a background video and a section with a Video block (with a poster). */
  const zip = (over: { bgImage?: string; videoImage?: string } = {}) =>
    exportZip(
      exportSettings({
        order: [SECTION, "1600000000600"],
        sections: {
          [SECTION]: { type: "section", settings: { bg_type: "video", bg_video: "KV1", bg_image: over.bgImage ?? "themes/1/settings_images/still.png", background_color: "rgba(0,0,0,0.4)" }, block_order: ["1600000000900_0"], blocks: { "1600000000900_0": block("text", { width: "7", text: "<h2>Hello</h2>" }) } },
          "1600000000600": { type: "section", settings: {}, block_order: [BLOCK], blocks: { [BLOCK]: block("video", { video: "KV2", width: "6", ...(over.videoImage === "" ? {} : { image: over.videoImage ?? "assets/photo.png" }) }) } },
        },
      }),
    );
  const settingsOrder = () => zip();

  const run = (f: ReturnType<typeof fakes>, over: Partial<{ archive: Uint8Array; originalPath: string | undefined; videos: boolean }> = {}) =>
    importKajabiExport(
      { pages: repos.landingPages, media: repos.media, storage, fetchPicture: pictures, lookupFetchers: { finalUrl: async () => null, html: async () => null }, ...(over.videos === false ? {} : { videos: { mux: f.mux, imports: repos.landingVideoImports, fetchers: f.fetchers } }) },
      { archive: over.archive ?? settingsOrder(), title: "A page", userId: USER, year: 2031, originalPath: "originalPath" in over ? over.originalPath : "/example-page" },
    );
  const blocks = async (slug: string) => {
    const content = (await repos.landingPages.bySlug(slug))!.draft_data as { content: { type: string; props: Record<string, unknown> }[] };
    return content.content.flatMap((b) => [b, ...((b.props.content as { type: string; props: Record<string, unknown> }[]) ?? [])]);
  };
  const siteHtml = () => page(backgroundHtml(), `<div id="block-${BLOCK}"><div class="wistia_embed wistia_async_${BLOCK_ID}"></div></div>`);

  it("puts the background clip on its section and plays a Video block from Mux, with the report saying so", async () => {
    const f = fakes({ html: siteHtml() });
    const outcome = await run(f);
    if (outcome.status !== "imported") throw new Error(JSON.stringify(outcome));
    const all = await blocks(outcome.slug);
    expect(all.find((b) => b.type === "Section" && b.props.backgroundVideoPlaybackId)?.props).toMatchObject({ backgroundVideoPlaybackId: "PlaybackId1ABCDEF", backgroundImageAssetId: expect.stringMatching(/^media_/) });
    expect(all.find((b) => b.type === "Video")?.props).toMatchObject({ url: "https://player.mux.com/PlaybackId2ABCDEF" });
    expect(all.filter((b) => b.type === "Image").every((b) => b.props.size !== "medium")).toBe(true); // only the header logo is left
    expect(outcome.counts.videos).toEqual({ moved: 2, kept: 0 });
    const text = outcome.notes.map((n) => n.text).join("\n");
    expect(text).toContain("background video was moved to Mux");
    expect(text).toContain("Kajabi video KV2) was moved to Mux");
    expect(text).not.toContain("is not imported");
    expect(outcome.notes.every((n) => !("video" in n))).toBe(true);
    // The poster standing in for the Video block was not imported: only the section's still.
    expect(fetched).toHaveLength(2); // the section's still and the header logo; the poster came from the export and is not stored
    expect(f.created.map((c) => c.source)).toEqual([BG_ID, BLOCK_ID]);
  });

  it("makes no second Mux asset when the same page is imported again", async () => {
    const f = fakes({ html: siteHtml() });
    await run(f);
    const second = await importKajabiExport(
      { pages: repos.landingPages, media: repos.media, storage, fetchPicture: pictures, lookupFetchers: { finalUrl: async () => null, html: async () => null }, videos: { mux: f.mux, imports: repos.landingVideoImports, fetchers: f.fetchers } },
      { archive: settingsOrder(), title: "A page", target: { kind: "new" }, userId: USER, year: 2031, originalPath: "/example-page" },
    );
    expect(second.status).toBe("imported");
    expect(f.created).toHaveLength(2);
    if (second.status === "imported") expect(second.notes.map((n) => n.text).join("\n")).toContain("already there from an earlier import");
    expect(dataset.landingVideoImports).toHaveLength(2);
  });

  it("uses the page's own poster as the section's picture when the export has none", async () => {
    const f = fakes({ html: siteHtml() });
    const outcome = await run(f, { archive: zip({ bgImage: "" }) });
    if (outcome.status !== "imported") throw new Error("expected an import");
    expect(fetched).toContain(POSTER);
    expect((await blocks(outcome.slug)).find((b) => b.props.backgroundVideoPlaybackId)?.props.backgroundImageAssetId).toMatch(/^media_/);
  });

  it("keeps a Video block as its poster picture, as on the original, when the live page has no video there", async () => {
    const f = fakes({ html: page(backgroundHtml(), `<div id="block-${BLOCK}"><div class="video"><img alt="Video Poster Image" src="${POSTER}"></div></div>`) });
    const outcome = await run(f);
    if (outcome.status !== "imported") throw new Error("expected an import");
    const all = await blocks(outcome.slug);
    expect(all.some((b) => b.type === "Video")).toBe(false);
    expect(all.find((b) => b.type === "Image" && b.props.size === "medium")?.props).toMatchObject({ imageAssetId: expect.stringMatching(/^media_/), align: "center" });
    expect(outcome.counts.videos).toEqual({ moved: 1, kept: 1 });
    expect(outcome.notes.some((n) => n.kind === "approximated" && n.text.includes("nothing is lost"))).toBe(true);
    // The picture still needs its description: the review step and the to-do cover it.
    expect(outcome.issues.some((i) => i.severity === "error" && i.message.includes("description"))).toBe(true);
  });

  it("imports anyway, keeping today's look and saying why, when the live page can't be read, Mux is missing or Mux refuses", async () => {
    for (const [f, why] of [
      [fakes({ html: null }), "the live page /example-page couldn't be read"],
      [fakes({ html: siteHtml(), mux: "none" }), "Mux isn't set up in this environment"],
      [fakes({ html: siteHtml(), mux: "fail" }), "Mux didn't accept it"],
    ] as const) {
      dataset = new InMemoryDataset();
      repos = createInMemoryRepos(dataset);
      const outcome = await run(f);
      if (outcome.status !== "imported") throw new Error("expected an import");
      const all = await blocks(outcome.slug);
      expect(all.some((b) => b.props.backgroundVideoPlaybackId)).toBe(false);
      expect(all.some((b) => b.type === "Image" && b.props.size === "medium")).toBe(true);
      expect(outcome.counts.videos).toEqual({ moved: 0, kept: 2 });
      const text = outcome.notes.map((n) => n.text).join("\n");
      expect(text).toContain(why);
      expect(text).toContain("A section background video could not be moved to Mux");
      expect(text).toContain("its still picture is the section's background picture here".replace("its", "Its"));
    }
  });

  it("says no page address was given, and leaves the videos as they were, without fetching anything", async () => {
    const f = fakes({ html: siteHtml() });
    const outcome = await run(f, { originalPath: undefined });
    if (outcome.status !== "imported") throw new Error("expected an import");
    expect(outcome.notes.map((n) => n.text).join("\n")).toContain("no page address was given");
    expect(f.created).toEqual([]);
    expect(f.mediaCalls).toEqual([]);
  });

  it("keeps the mapper's own notes when no video step is wired in", async () => {
    const outcome = await run(fakes(), { videos: false });
    if (outcome.status !== "imported") throw new Error("expected an import");
    expect(outcome.notes.some((n) => n.text.includes("A section background video is not imported"))).toBe(true);
    expect(outcome.counts.videos).toEqual({ moved: 0, kept: 2 });
  });

  it("a Video block with no poster that does resolve is a Video block, and one that doesn't stays an empty one with its to-do", async () => {
    const withMux = await run(fakes({ html: siteHtml() }), { archive: zip({ videoImage: "" }) });
    if (withMux.status !== "imported") throw new Error("expected an import");
    expect((await blocks(withMux.slug)).find((b) => b.type === "Video")?.props.url).toBe("https://player.mux.com/PlaybackId2ABCDEF");
    dataset = new InMemoryDataset();
    repos = createInMemoryRepos(dataset);
    const without = await run(fakes({ html: null }), { archive: zip({ videoImage: "" }) });
    if (without.status !== "imported") throw new Error("expected an import");
    expect((await blocks(without.slug)).find((b) => b.type === "Video")?.props.url).toBe("");
    expect(without.notes.some((n) => n.kind === "todo" && n.text.includes("could not be moved to Mux"))).toBe(true);
  });
});
