import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { signShareCard } from "@/lib/penned-share-token";
import { fakeCover, pennedBookSources } from "@/tests/helpers/penned-books";
import { pennedAwardSources, type FakeAward } from "@/tests/helpers/penned-awards";

// The card picture with awards: names are looked up when it is drawn, only for awards that are public and not deleted then, and no
// problem with an award or a name ever turns the picture into an error.
const current = vi.hoisted(() => ({
  books: null as null | { books: unknown; media: unknown; storage: unknown },
  awards: null as null | { publicCardAwards: (ids: string[]) => Promise<unknown> },
}));
vi.mock("@/lib/data/server", () => ({ getServiceRepos: () => ({ books: current.books?.books, media: current.books?.media, awards: current.awards }) }));
vi.mock("@/lib/supabase/service", () => ({ createServiceRoleClient: () => ({ storage: current.books?.storage }) }));

import { GET } from "@/app/api/penned/card/route";

const A = "book_AAAAAAAAAAA1";
const B = "book_BBBBBBBBBBB2";
const C = "book_CCCCCCCCCCC3";
const STATS = { prickles: 142, streak: 12 };
const ALL = { prickles: 142, streak: 12, hosted: 8, words: 52300, badges: 41, finished: 2 };
const LONG = "The Extraordinarily Long Award For Outstanding Achievement In Speculative Fiction Writing By A Debut Author In The Year";

beforeEach(() => {
  vi.stubEnv("PENNED_SHARE_SECRET", "route-awards-secret");
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-28T15:00:00Z"));
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const withAwards = async (awards: FakeAward[]) => {
  const s = await pennedAwardSources(awards);
  current.awards = s.awards;
  return s.ids;
};
const tokenFor = (awardIds: string[], stats: Record<string, number> = STATS, bookIds: string[] = []) =>
  signShareCard({ year: 2026, stats, awardIds, ...(bookIds.length ? { bookIds } : {}) })!;
const draw = async (token?: string, shape = "") => {
  const res = await GET(new NextRequest(`http://localhost/api/penned/card${token ? `?c=${token}` : ""}${shape ? `${token ? "&" : "?"}shape=${shape}` : ""}`));
  return { res, bytes: Buffer.from(await res.arrayBuffer()) };
};
const expectPicture = ({ res, bytes }: Awaited<ReturnType<typeof draw>>, height = 630) => {
  expect(res.status).toBe(200);
  expect(res.headers.get("content-type")).toBe("image/png");
  expect([...bytes.subarray(0, 4)]).toEqual([0x89, 0x50, 0x4e, 0x47]);
  expect([bytes.readUInt32BE(16), bytes.readUInt32BE(20)]).toEqual([1200, height]);
  expect(bytes.byteLength).toBeLessThan(1_000_000);
};
const same = (a: { bytes: Buffer }, b: { bytes: Buffer }) => Buffer.compare(a.bytes, b.bytes) === 0;

describe("GET /api/penned/card with awards", () => {
  it("draws public award names on the card, under the shorter cache that books have", async () => {
    const ids = await withAwards([{ name: "Golden Fake Quill" }]);
    const numbersOnly = await draw(signShareCard({ year: 2026, stats: STATS })!);
    const withAward = await draw(tokenFor(ids));
    expectPicture(withAward);
    expect(same(withAward, numbersOnly)).toBe(false);
    expect(withAward.res.headers.get("cache-control")).toBe("public, max-age=3600, s-maxage=3600");
    expect(numbersOnly.res.headers.get("cache-control")).toBe("public, max-age=86400, s-maxage=86400");
  });

  it.each([
    ["no awards", 0],
    ["1 award", 1],
    ["2 awards", 2],
    ["3 awards", 3],
  ])("is a 1200 by 630 picture under 1 MB for %s, and a 1200 by 1600 portrait one", async (_name, n) => {
    const ids = await withAwards(["One Fake Prize", "Two Fake Prize", "Three Fake Prize"].map((name) => ({ name })));
    const token = tokenFor(ids.slice(0, n));
    expectPicture(await draw(token));
    expectPicture(await draw(token, "portrait"), 1600);
  });

  it.each([
    ["six numbers", ALL, []],
    ["two numbers", STATS, []],
    ["no numbers at all", {}, []],
    ["one book, six numbers", ALL, [A]],
    ["one book, no numbers", {}, [A]],
    ["two books, two numbers", STATS, [A, B]],
    ["two books, no numbers", {}, [A, B]],
    ["three books, six numbers", ALL, [A, B, C]],
    ["three books, no numbers", {}, [A, B, C]],
  ])("draws three awards with %s, differently from the same card without them", async (_name, stats, bookIds) => {
    const bytes = await fakeCover("#2f6f8f", "ONE");
    current.books = await pennedBookSources([A, B, C].map((id, i) => ({ id, title: `Fake Book Number ${i + 1}`, file: { bytes, type: "image/webp" } })));
    const ids = await withAwards([{ name: "Golden Fake Quill" }, { name: "Reader Fake Pick" }, { name: "Another Fake Winner" }]);
    const token = tokenFor(ids, stats as Record<string, number>, bookIds);
    const drawn = await draw(token);
    expectPicture(drawn);
    expectPicture(await draw(token, "portrait"), 1600);
    const without = await draw(signShareCard({ year: 2026, stats, ...(bookIds.length ? { bookIds } : {}), ...(Object.keys(stats).length || bookIds.length ? {} : { awardIds: [ids[0]] }) } as never) ?? undefined);
    expect(same(drawn, without)).toBe(false);
  });

  it("draws a card of awards alone, and a very long award name, cut to fit", async () => {
    const ids = await withAwards([{ name: LONG }, { name: LONG }, { name: LONG }]);
    for (const n of [1, 2, 3]) {
      expectPicture(await draw(tokenFor(ids.slice(0, n), {})));
      expectPicture(await draw(tokenFor(ids.slice(0, n), ALL)));
    }
  });

  it("draws the placement and the work under the name, on the wide card and the portrait one, and nothing breaks when they are very long or missing", async () => {
    const plain = await withAwards([{ name: "Golden Fake Quill", work: "" }]);
    const detailed = await withAwards([{ name: "Golden Fake Quill", placement: "Finalist", work: "Whispers of Fake" }]);
    for (const shape of ["", "portrait"]) {
      const height = shape ? 1600 : 630;
      const without = await draw(tokenFor(plain), shape);
      const withDetail = await draw(tokenFor(detailed), shape);
      expectPicture(withDetail, height);
      expect(same(withDetail, without), shape || "wide").toBe(false);
    }
    const long = await withAwards([1, 2, 3].map((n) => ({ name: `${LONG} ${n}`, placement: "P".repeat(150), work: LONG })));
    for (const shape of ["", "portrait"]) for (const n of [1, 2, 3]) expectPicture(await draw(tokenFor(long.slice(0, n), {}), shape), shape ? 1600 : 630);
  });

  it("draws one very long single word, markup and a name with an emoji or letters the built-in font cannot draw, without an error", async () => {
    const ids = await withAwards([{ name: "W".repeat(200) }, { name: "<script>alert(1)</script> & <b>Bold</b>" }, { name: "Golden \u{1F3C6} 漢字 Quill" }]);
    expectPicture(await draw(tokenFor(ids)));
    expectPicture(await draw(tokenFor(ids, {})));
    const emojiOnly = await withAwards([{ name: "\u{1F3C6}" }]);
    // Nothing drawable is left of the name: the card is as if it had no award.
    const numbersOnly = await draw(signShareCard({ year: 2026, stats: STATS })!);
    expect(same(await draw(tokenFor(emojiOnly)), numbersOnly)).toBe(true);
  });

  it("shows the numbers alone, exactly as a card with no awards, for an award that is private, at community level or deleted", async () => {
    const ids = await withAwards([{ name: "Private Fake", visibility: "private" }, { name: "Community Fake", visibility: "community" }, { name: "Deleted Fake", deleted: true }]);
    const numbersOnly = await draw(signShareCard({ year: 2026, stats: STATS })!);
    for (const list of [[ids[0]], [ids[1]], [ids[2]], ids]) {
      const drawn = await draw(tokenFor(list));
      expectPicture(drawn);
      expect(same(drawn, numbersOnly), list.join()).toBe(true);
    }
  });

  it("drops an award that was public when the link was made and is private or deleted now, and shows the rest", async () => {
    const s = await pennedAwardSources([{ name: "Stays Public" }, { name: "Goes Private" }, { name: "Gets Deleted" }]);
    current.awards = s.awards;
    const token = tokenFor(s.ids);
    const before = await draw(token);
    const keepsOne = await draw(tokenFor([s.ids[0]]));
    expect(same(before, keepsOne)).toBe(false);
    await s.awards.update(s.ids[1], { award_name: "Goes Private", work_title: "A Fake Work", award_date: "2026-02-10", visibility: "private" });
    await s.awards.remove(s.ids[2]);
    const after = await draw(token);
    expect(same(after, keepsOne)).toBe(true);
    expect(same(after, before)).toBe(false);
  });

  it("is the generic card for a card of awards alone whose awards are no longer public", async () => {
    const ids = await withAwards([{ name: "Private Fake", visibility: "private" }]);
    expect(same(await draw(tokenFor(ids, {})), await draw())).toBe(true);
  });

  it("keeps a card of books and awards with no numbers when only the awards are gone", async () => {
    current.books = await pennedBookSources([{ id: A, title: "Public Fake" }]);
    const ids = await withAwards([{ name: "Private Fake", visibility: "private" }]);
    const drawn = await draw(tokenFor(ids, {}, [A]));
    const booksOnly = await draw(signShareCard({ year: 2026, stats: {}, bookIds: [A] })!);
    expect(same(drawn, booksOnly)).toBe(true);
  });

  it("cannot be made to show another award: a changed id is a tampered token, and shows the generic card", async () => {
    const ids = await withAwards([{ name: "Mine Fake" }, { name: "Someone Else Fake" }]);
    const raw = Buffer.from(tokenFor([ids[0]]), "base64url");
    raw[raw.length - 11] ^= 0x01;
    expect(same(await draw(raw.toString("base64url")), await draw())).toBe(true);
  });

  it("still draws the picture, with the numbers, when the lookup fails, and logs it", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    current.awards = {
      publicCardAwards: async () => {
        throw new Error("database is down");
      },
    };
    const ids = ["11111111-1111-4111-8111-111111111111"];
    const drawn = await draw(tokenFor(ids));
    expectPicture(drawn);
    expect(same(drawn, await draw(signShareCard({ year: 2026, stats: STATS })!))).toBe(true);
    expect(error).toHaveBeenCalledWith("Couldn't look up the awards on a shared card:", "database is down");
  });

  it("logs a failure that is not an Error by its value", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    current.awards = { publicCardAwards: () => Promise.reject("boom") };
    expectPicture(await draw(tokenFor(["11111111-1111-4111-8111-111111111111"])));
    expect(error).toHaveBeenCalledWith("Couldn't look up the awards on a shared card:", "boom");
  });
});
