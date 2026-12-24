import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import sharp from "sharp";
import { signShareCard } from "@/lib/penned-share-token";
import { fakeCover, pennedBookSources, type FakeBook } from "@/tests/helpers/penned-books";

// The card picture with books: titles and covers are looked up when it is drawn, only for books that are public then, and no problem
// with a book, a cover or a title ever turns the picture into an error.
const current = vi.hoisted(() => ({ sources: null as null | { books: unknown; media: unknown; storage: unknown } }));
vi.mock("@/lib/data/server", () => ({ getServiceRepos: () => ({ books: current.sources!.books, media: current.sources!.media }) }));
vi.mock("@/lib/supabase/service", () => ({ createServiceRoleClient: () => ({ storage: current.sources!.storage }) }));

import { GET } from "@/app/api/penned/card/route";

const A = "book_AAAAAAAAAAA1";
const B = "book_BBBBBBBBBBB2";
const C = "book_CCCCCCCCCCC3";
const STATS = { prickles: 142, streak: 12 };

beforeEach(() => {
  vi.stubEnv("PENNED_SHARE_SECRET", "route-books-secret");
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-28T15:00:00Z"));
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const withBooks = async (books: FakeBook[]) => {
  current.sources = await pennedBookSources(books);
};
const tokenFor = (bookIds: string[], stats: Record<string, number> = STATS) => signShareCard({ year: 2026, stats, bookIds })!;
const draw = async (token?: string) => {
  const res = await GET(new NextRequest(`http://localhost/api/penned/card${token ? `?c=${token}` : ""}`));
  return { res, bytes: Buffer.from(await res.arrayBuffer()) };
};
const expectPicture = ({ res, bytes }: Awaited<ReturnType<typeof draw>>) => {
  expect(res.status).toBe(200);
  expect(res.headers.get("content-type")).toBe("image/png");
  expect([...bytes.subarray(0, 4)]).toEqual([0x89, 0x50, 0x4e, 0x47]);
  expect([bytes.readUInt32BE(16), bytes.readUInt32BE(20)]).toEqual([1200, 630]);
  expect(bytes.byteLength).toBeLessThan(1_000_000);
};

describe("GET /api/penned/card with books", () => {
  it("draws public book titles on the card, under a shorter cache than numbers alone", async () => {
    await withBooks([{ id: A, title: "The First Fake Book" }]);
    const numbersOnly = await draw(signShareCard({ year: 2026, stats: STATS })!);
    const withTitle = await draw(tokenFor([A]));
    expectPicture(withTitle);
    expect(Buffer.compare(withTitle.bytes, numbersOnly.bytes)).not.toBe(0);
    expect(withTitle.res.headers.get("cache-control")).toBe("public, max-age=3600, s-maxage=3600");
    expect(numbersOnly.res.headers.get("cache-control")).toBe("public, max-age=86400, s-maxage=86400");
  });

  it.each([
    ["0 books", []],
    ["1 book", [A]],
    ["2 books", [A, B]],
    ["3 books", [A, B, C]],
  ])("is a 1200 by 630 picture under 1 MB with covers for %s", async (_name, ids) => {
    const bytes = await fakeCover("#2f6f8f", "ONE");
    await withBooks([A, B, C].map((id, i) => ({ id, title: `Fake Book Number ${i + 1}`, file: { bytes, type: "image/webp" } })));
    expectPicture(await draw(tokenFor(ids as string[])));
  });

  it("stays under 1 MB with the busiest covers: three full-colour noisy ones and six numbers", async () => {
    const noise = await sharp(Buffer.from(Array.from({ length: 290 * 430 * 3 }, (_, i) => (i * 2654435761) % 251)), { raw: { width: 290, height: 430, channels: 3 } }).webp({ quality: 90 }).toBuffer();
    await withBooks([A, B, C].map((id, i) => ({ id, title: `Noisy Fake ${i}`, file: { bytes: noise, type: "image/webp" } })));
    const all = { prickles: 142, streak: 12, hosted: 8, words: 52300, badges: 41, finished: 2 };
    expectPicture(await draw(tokenFor([A, B, C], all)));
  });

  it.each([
    ["one book, no cover, six numbers", [A], { prickles: 142, streak: 12, hosted: 8, words: 52300, badges: 41, finished: 2 }],
    ["three books, none with a cover, one number", [A, B, C], { prickles: 142 }],
    ["three books and no numbers", [A, B, C], {}],
    ["one book and no numbers", [A], {}],
  ])("draws a cover-shaped panel for books with no cover, and a very long title, for %s", async (_name, bookIds, stats) => {
    const long = "A Very Long Fake Title About Quiet Rivers and the Many Small Hours Before Morning Comes Again";
    await withBooks([A, B, C].map((id, i) => ({ id, title: i === 0 ? long : `Fake Book ${i}` })));
    const withPanel = await draw(tokenFor(bookIds as string[], stats));
    expectPicture(withPanel);
    const numbersOnly = await draw(signShareCard({ year: 2026, stats: Object.keys(stats).length ? stats : { prickles: 1 } })!);
    expect(Buffer.compare(withPanel.bytes, numbersOnly.bytes)).not.toBe(0);
  });

  it("shows the numbers alone for a book that is private, at community level or deleted, exactly as a card with no books", async () => {
    await withBooks([
      { id: A, title: "Private Fake", visibility: "private", file: { bytes: await fakeCover("#993366"), type: "image/webp" } },
      { id: B, title: "Community Fake", visibility: "community" },
      { id: C, title: "Deleted Fake", deleted: true },
    ]);
    const numbersOnly = await draw(signShareCard({ year: 2026, stats: STATS })!);
    for (const ids of [[A], [B], [C], [A, B, C]]) {
      const drawn = await draw(tokenFor(ids));
      expectPicture(drawn);
      expect(Buffer.compare(drawn.bytes, numbersOnly.bytes), ids.join()).toBe(0);
    }
  });

  it("is the generic card for a card of books alone whose books are no longer public", async () => {
    await withBooks([{ id: A, title: "Private Fake", visibility: "private" }]);
    const generic = await draw();
    expect(Buffer.compare((await draw(tokenFor([A], {}))).bytes, generic.bytes)).toBe(0);
  });

  it("cannot be made to show another book: a changed id is a tampered token, and shows the generic card", async () => {
    await withBooks([
      { id: A, title: "Mine Fake" },
      { id: B, title: "Someone Else Fake" },
    ]);
    const token = tokenFor([A]);
    const generic = await draw();
    const raw = Buffer.from(token, "base64url");
    // Swap the id's last byte for another book's: the tag no longer matches.
    raw[raw.length - 11] ^= 0x01;
    expect(Buffer.compare((await draw(raw.toString("base64url"))).bytes, generic.bytes)).toBe(0);
  });

  it("draws a title with an emoji, or letters the built-in font cannot draw, without an error", async () => {
    await withBooks([
      { id: A, title: "Dragons \u{1F409}\u{1F4DA} of Ada" },
      { id: B, title: "漢字の本" },
      { id: C, title: "\u{1F600}" },
    ]);
    expectPicture(await draw(tokenFor([A])));
    expectPicture(await draw(tokenFor([B])));
    expectPicture(await draw(tokenFor([C])));
    expectPicture(await draw(tokenFor([A, B, C])));
  });

  it("draws markup in a title as plain letters", async () => {
    await withBooks([{ id: A, title: "<script>alert(1)</script> & <b>Bold</b>" }]);
    expectPicture(await draw(tokenFor([A])));
  });

  it("draws a very long title, cut to two lines, and a very long single word", async () => {
    await withBooks([
      { id: A, title: "The Extremely Long And Rambling Fake Title That Goes On And On Forever And Ever Without Any End In Sight At All Truly" },
      { id: B, title: "Supercalifragilisticexpialidocious".repeat(8) },
    ]);
    expectPicture(await draw(tokenFor([A])));
    expectPicture(await draw(tokenFor([B])));
    expectPicture(await draw(tokenFor([A, B, C])));
  });

  it("draws a cover-less title with a long word, on the wide and the portrait card, without an error", async () => {
    await withBooks([
      { id: A, title: "Extraordinarily Long Title" },
      { id: B, title: `${"Abcdefghij".repeat(3)} Tail` },
    ]);
    for (const ids of [[A], [B], [A, B], [A, B, C]]) {
      expectPicture(await draw(tokenFor(ids)));
      const portrait = await GET(new NextRequest(`http://localhost/api/penned/card?c=${tokenFor(ids)}&shape=portrait`));
      expect(portrait.status).toBe(200);
      expect(Buffer.from(await portrait.arrayBuffer()).readUInt32BE(20)).toBe(1600);
    }
  });

  describe("a cover that cannot be used leaves the title alone, never an error", () => {
    const titleOnly = async () => {
      await withBooks([{ id: A, title: "Same Fake Title" }]);
      return draw(tokenFor([A]));
    };

    it.each([
      ["too big", async () => ({ bytes: new Uint8Array(2_000_001), type: "image/webp" })],
      ["not an image type", async () => ({ bytes: await fakeCover("#336699"), type: "text/html" })],
      ["corrupt", async () => ({ bytes: new TextEncoder().encode("not an image"), type: "image/webp" })],
      ["missing from storage", async () => "missing" as const],
    ])("when it is %s", async (_name, file) => {
      const expected = await titleOnly();
      vi.spyOn(console, "error").mockImplementation(() => {});
      await withBooks([{ id: A, title: "Same Fake Title", file: await file() }]);
      const drawn = await draw(tokenFor([A]));
      expectPicture(drawn);
      expect(Buffer.compare(drawn.bytes, expected.bytes)).toBe(0);
    });

    it("when the book has only an old web address for a cover, nothing is fetched", async () => {
      const fetchSpy = vi.spyOn(globalThis, "fetch");
      await withBooks([{ id: A, title: "Same Fake Title" }]);
      expectPicture(await draw(tokenFor([A])));
      expect(fetchSpy).not.toHaveBeenCalled();
    });
  });

  it("draws the numbers when the lookup of books itself fails", async () => {
    await withBooks([{ id: A, title: "Fake" }]);
    const numbersOnly = await draw(signShareCard({ year: 2026, stats: STATS })!);
    vi.spyOn(console, "error").mockImplementation(() => {});
    (current.sources!.books as { publicCardBooks: () => Promise<never> }).publicCardBooks = async () => {
      throw new Error("database is down");
    };
    const drawn = await draw(tokenFor([A]));
    expectPicture(drawn);
    expect(Buffer.compare(drawn.bytes, numbersOnly.bytes)).toBe(0);
  });
});
