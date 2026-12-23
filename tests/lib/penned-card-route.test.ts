import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { GET } from "@/app/api/penned/card/route";
import { signShareCard } from "@/lib/penned-share-token";

const get = (query: string) => GET(new NextRequest(`http://localhost/api/penned/card${query}`));
const token = () => signShareCard({ year: 2026, stats: { prickles: 142, streak: 12 } })!;

beforeEach(() => {
  vi.stubEnv("PENNED_SHARE_SECRET", "route-test-secret");
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-28T15:00:00Z"));
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

/** What a network reads from a picture: the signature, then the width and height in the IHDR chunk. */
async function readPng(res: Response) {
  const bytes = new Uint8Array(await res.arrayBuffer());
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { bytes, signature: [...bytes.slice(0, 8)], chunk: String.fromCharCode(...bytes.slice(12, 16)), width: view.getUint32(16), height: view.getUint32(20) };
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** The same checks, whatever the address says: a picture the networks can use. */
async function expectShareablePicture(res: Response) {
  expect(res.status).toBe(200);
  expect(res.headers.get("content-type")).toBe("image/png");
  const png = await readPng(res);
  expect(png.signature).toEqual(PNG_SIGNATURE);
  expect(png.chunk).toBe("IHDR");
  expect([png.width, png.height]).toEqual([1200, 630]);
  // Networks refuse pictures near 5 to 8 MB; a card of flat colour and text is far below even one.
  expect(png.bytes.byteLength).toBeGreaterThan(1000);
  expect(png.bytes.byteLength).toBeLessThan(1_000_000);
}

describe("GET /api/penned/card", () => {
  it("draws a 1200 by 630 PNG from a signed card, with no sign-in", async () => {
    await expectShareablePicture(await get(`?c=${token()}`));
  });

  it("can be cached for a day by browsers and the CDN, since a card is a function of its address", async () => {
    const res = await get(`?c=${token()}`);
    expect(res.headers.get("cache-control")).toBe("public, max-age=86400, s-maxage=86400");
  });

  it("still fits and stays small with every number ticked, one number, or none at all", async () => {
    const all = signShareCard({ year: 2026, stats: { prickles: 142, streak: 12, hosted: 8, words: 52300, badges: 41, finished: 2 } })!;
    const one = signShareCard({ year: 2026, stats: { prickles: 1 } })!;
    for (const query of [`?c=${all}`, `?c=${one}`, ""]) await expectShareablePicture(await get(query));
  });

  it("draws different pictures for different numbers, so the numbers are really on it", async () => {
    const a = await readPng(await get(`?c=${token()}`));
    const other = signShareCard({ year: 2026, stats: { prickles: 3 } })!;
    const b = await readPng(await get(`?c=${other}`));
    expect(Buffer.from(a.bytes).equals(Buffer.from(b.bytes))).toBe(false);
  });

  it.each([
    ["no address at all", ""],
    ["an old unsigned address", "?y=2026&prickles=142&streak=12"],
    ["a made-up token", "?c=AAAAAAAAAAAAAAAAAAAA"],
    ["a token that is not one", "?c=%3Cscript%3E"],
    ["a name in the address", "?y=2026&name=Ada"],
  ])("is the generic card, the same size and never an error, for %s", async (_name, query) => {
    await expectShareablePicture(await get(query));
  });

  it("is the generic card for a tampered token, and for a token when there is no secret", async () => {
    const t = token();
    const generic = await readPng(await get(""));
    const tampered = await readPng(await get(`?c=${t.slice(0, -1)}${t.endsWith("A") ? "B" : "A"}`));
    expect(Buffer.from(tampered.bytes).equals(Buffer.from(generic.bytes))).toBe(true);
    vi.stubEnv("PENNED_SHARE_SECRET", "");
    const noSecret = await readPng(await get(`?c=${t}`));
    expect(Buffer.from(noSecret.bytes).equals(Buffer.from(generic.bytes))).toBe(true);
  });
});

describe("the badges tile", () => {
  it.each([
    ["one retreat", 1 * 8 + 1],
    ["two programs", 2 * 8 + 2],
    ["one course", 1 * 8 + 4],
    ["retreats and courses", 3 * 8 + 5],
    ["retreats, programs and courses", 12 * 8 + 7],
  ])("draws a card for %s", async (_name, badges) => {
    const t = signShareCard({ year: 2026, stats: { prickles: 142, badges } })!;
    await expectShareablePicture(await get(`?c=${t}`));
    expect((await readPng(await get(`?c=${t}&shape=portrait`))).height).toBe(1600);
  });
});

describe("the portrait picture, for Instagram", () => {
  it("is 1200 by 1600 (3:4), a PNG under 1 MB, for a signed card, one with every number, one number and the generic one", async () => {
    const all = signShareCard({ year: 2026, stats: { prickles: 142, streak: 12, hosted: 8, words: 52300, badges: 41, finished: 2 } })!;
    const big = signShareCard({ year: 2026, stats: { prickles: 10_000_000 } })!;
    for (const query of [`?c=${token()}&shape=portrait`, `?c=${all}&shape=portrait`, `?c=${big}&shape=portrait`, "?shape=portrait", "?c=AAAAAAAAAAAAAAAAAAAA&shape=portrait"]) {
      const res = await get(query);
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toBe("image/png");
      const png = await readPng(res);
      expect(png.signature).toEqual(PNG_SIGNATURE);
      expect([png.width, png.height]).toEqual([1200, 1600]);
      expect(png.bytes.byteLength).toBeLessThan(1_000_000);
    }
  });
  it("is cached for a day like the wide card, and is a different picture from it", async () => {
    const res = await get(`?c=${token()}&shape=portrait`);
    expect(res.headers.get("cache-control")).toBe("public, max-age=86400, s-maxage=86400");
    const wide = await readPng(await get(`?c=${token()}`));
    expect(Buffer.from((await readPng(res)).bytes).equals(Buffer.from(wide.bytes))).toBe(false);
  });
  it("is the wide card when the shape is anything else, including the old square", async () => {
    for (const shape of ["other", "square"]) expect((await readPng(await get(`?c=${token()}&shape=${shape}`))).height).toBe(630);
  });
});
