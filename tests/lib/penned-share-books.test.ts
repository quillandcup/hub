import { afterEach, describe, expect, it, vi } from "vitest";
import fc from "fast-check";
import { COVER_TIMEOUT_MS, MAX_COVER_BYTES, drawableTitle, shareBooks, fitTitle, shareTitles, titleLines } from "@/lib/penned-share-books";
import type { ShareCard } from "@/lib/penned-share";
import { fakeCover, pennedBookSources } from "@/tests/helpers/penned-books";

const A = "book_AAAAAAAAAAA1";
const B = "book_BBBBBBBBBBB2";
const C = "book_CCCCCCCCCCC3";
const card = (...bookIds: string[]): ShareCard => ({ year: 2026, stats: { prickles: 5 }, bookIds });
const PNG_URI = /^data:image\/png;base64,/;

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("shareTitles", () => {
  it("gives the titles of the public books, in the order the member ticked them", async () => {
    const s = await pennedBookSources([
      { id: A, title: "The First Fake" },
      { id: B, title: "The Second Fake" },
    ]);
    expect(await shareTitles(card(B, A), s.books)).toEqual(["The Second Fake", "The First Fake"]);
  });

  it("drops, silently, a book that is private, at community level, deleted or not there", async () => {
    const s = await pennedBookSources([
      { id: A, title: "Public Fake" },
      { id: B, title: "Private Fake", visibility: "private" },
      { id: C, title: "Community Fake", visibility: "community" },
      { id: "book_DDDDDDDDDDD4", title: "Deleted Fake", deleted: true },
    ]);
    expect(await shareTitles(card(A, B, C, "book_DDDDDDDDDDD4"), s.books)).toEqual(["Public Fake"]);
    expect(await shareTitles(card(B, C), s.books)).toEqual([]);
    expect(await shareTitles(card("book_EEEEEEEEEEE5"), s.books)).toEqual([]);
  });

  it("looks nothing up for a card with no books, or no card", async () => {
    const publicCardBooks = vi.fn(async () => []);
    expect(await shareTitles({ year: 2026, stats: { prickles: 1 } }, { publicCardBooks })).toEqual([]);
    expect(await shareTitles(null, { publicCardBooks })).toEqual([]);
    expect(publicCardBooks).not.toHaveBeenCalled();
  });

  it("leaves out a title with nothing a built-in font can draw, and keeps the rest of the letters of one that has some", async () => {
    const s = await pennedBookSources([
      { id: A, title: "\u{1F4D6}\u{1F4D6}" },
      { id: B, title: "Dragons \u{1F409} of Ada" },
      { id: C, title: "漢字" },
    ]);
    expect(await shareTitles(card(A, B, C), s.books)).toEqual(["Dragons of Ada"]);
  });
});

describe("shareBooks", () => {
  it("gives a public book's cover as a PNG address, made from its shelf image in our own storage", async () => {
    const bytes = await fakeCover("#336699", "ONE");
    const s = await pennedBookSources([{ id: A, title: "Covered Fake", file: { bytes, type: "image/webp" } }]);
    const [book] = await shareBooks(card(A), s);
    expect(book.title).toBe("Covered Fake");
    expect(book.cover).toMatch(PNG_URI);
    expect(Buffer.from(book.cover!.split(",")[1], "base64").subarray(1, 4).toString()).toBe("PNG");
    // Only the library's own bucket was read, by the image's id.
    expect(s.reads.every((path) => path.includes(s.assetIds.get(A)!))).toBe(true);
  });

  it("shows a book with no cover image as its title alone, and never fetches a web address", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const s = await pennedBookSources([{ id: A, title: "Uncovered Fake" }]);
    expect(await shareBooks(card(A), s)).toEqual([{ title: "Uncovered Fake", cover: null }]);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("never reads the cover of a book that is not public", async () => {
    const bytes = await fakeCover("#993366");
    const s = await pennedBookSources([
      { id: A, title: "Private Fake", visibility: "private", file: { bytes, type: "image/webp" } },
      { id: B, title: "Community Fake", visibility: "community", file: { bytes, type: "image/webp" } },
      { id: C, title: "Deleted Fake", deleted: true, file: { bytes, type: "image/webp" } },
    ]);
    const mediaRead = vi.spyOn(s.media, "byId");
    expect(await shareBooks(card(A, B, C), s)).toEqual([]);
    expect(mediaRead).not.toHaveBeenCalled();
    expect(s.reads).toEqual([]);
  });

  it("falls back to the title alone, without an error, for a cover that is too big", async () => {
    const s = await pennedBookSources([{ id: A, title: "Big Fake", file: { bytes: new Uint8Array(MAX_COVER_BYTES + 1), type: "image/webp" } }]);
    expect(await shareBooks(card(A), s)).toEqual([{ title: "Big Fake", cover: null }]);
  });

  it("falls back to the title alone for a file that is not an image type", async () => {
    const s = await pennedBookSources([{ id: A, title: "Wrong Type Fake", file: { bytes: await fakeCover("#336699"), type: "text/html" } }]);
    expect(await shareBooks(card(A), s)).toEqual([{ title: "Wrong Type Fake", cover: null }]);
  });

  it("falls back to the title alone for a file that is missing from storage", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const s = await pennedBookSources([{ id: A, title: "Missing Fake", file: "missing" }]);
    expect(await shareBooks(card(A), s)).toEqual([{ title: "Missing Fake", cover: null }]);
  });

  it("falls back to the title alone for a corrupt image", async () => {
    const s = await pennedBookSources([{ id: A, title: "Corrupt Fake", file: { bytes: new TextEncoder().encode("this is not an image at all"), type: "image/webp" } }]);
    expect(await shareBooks(card(A), s)).toEqual([{ title: "Corrupt Fake", cover: null }]);
  });

  it("falls back to the title alone when storage is too slow, after a short wait", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const s = await pennedBookSources([
      { id: A, title: "Slow Fake", file: "hang" },
      { id: B, title: "Quick Fake", file: { bytes: await fakeCover("#336699"), type: "image/webp" } },
    ]);
    const pending = shareBooks(card(A, B), s);
    await vi.advanceTimersByTimeAsync(COVER_TIMEOUT_MS);
    // The slow cover holds up the card for the wait, then the card is drawn with titles alone: no card is ever blocked longer.
    expect((await pending).map((b) => b.title)).toEqual(["Slow Fake", "Quick Fake"]);
  });

  it("falls back to the title alone when the image's record cannot be read, or is deleted", async () => {
    const bytes = await fakeCover("#336699");
    const s = await pennedBookSources([
      { id: A, title: "Broken Record Fake", file: { bytes, type: "image/webp" } },
      { id: B, title: "Deleted Image Fake", file: { bytes, type: "image/webp" } },
    ]);
    vi.spyOn(s.media, "byId").mockImplementation(async (id) => {
      if (id === s.assetIds.get(A)) throw new Error("database is down");
      return { id, deleted_at: "2026-05-01T00:00:00Z" } as never;
    });
    expect(await shareBooks(card(A, B), s)).toEqual([
      { title: "Broken Record Fake", cover: null },
      { title: "Deleted Image Fake", cover: null },
    ]);
  });

  it("gives a card with no books nothing at all", async () => {
    const s = await pennedBookSources([]);
    expect(await shareBooks({ year: 2026, stats: { prickles: 1 } }, s)).toEqual([]);
    expect(await shareBooks(null, s)).toEqual([]);
  });
});

describe("drawableTitle", () => {
  it("keeps Latin letters with accents, digits and punctuation, and makes whitespace single", () => {
    expect(drawableTitle("  Les  Misérables:\n Part 2 (A Tale) ")).toBe("Les Misérables: Part 2 (A Tale)");
  });

  it("removes emoji and letters of other scripts, and may leave nothing", () => {
    expect(drawableTitle("Hello \u{1F600} World ❤️")).toBe("Hello World");
    expect(drawableTitle("\u{1F600}\u{1F4DA}")).toBe("");
  });

  it("removes a pictograph that is also punctuation (the wavy dash a property test found)", () => {
    expect(drawableTitle("〰")).toBe("");
    expect(drawableTitle("Ada \u3030 and \u303D Bob")).toBe("Ada and Bob");
  });

  it("never returns an emoji or a character outside what it keeps, whatever the input", () => {
    fc.assert(
      fc.property(fc.string({ unit: "binary" }), (text) => {
        const out = drawableTitle(text);
        expect(out).not.toMatch(/\p{Extended_Pictographic}/u);
        expect(out).toBe(out.trim());
        expect(out).not.toMatch(/\s{2}/);
      }),
      { numRuns: 300 },
    );
  });
});

describe("titleLines", () => {
  it("keeps a short title on one line", () => {
    expect(titleLines("Short One", 40, 2)).toEqual(["Short One"]);
  });

  it("breaks a longer title on spaces into at most two lines", () => {
    expect(titleLines("The Very Long Fake Adventures of Ada Example and Her Hedgehog", 40, 2)).toEqual(["The Very Long Fake Adventures of Ada", "Example and Her Hedgehog"]);
  });

  it("ends the second line with an ellipsis when the title is still longer", () => {
    const lines = titleLines("An Extremely Long And Rambling Fake Title That Goes On And On Forever And Ever Without Any End In Sight At All", 40, 2);
    expect(lines).toHaveLength(2);
    expect(lines[1].endsWith("…")).toBe(true);
    expect(lines.every((l) => l.length <= 41)).toBe(true);
  });

  it("cuts a single word longer than a line", () => {
    const lines = titleLines("A".repeat(100), 40, 2);
    expect(lines).toEqual([`${"A".repeat(39)}…`]);
  });

  it("never gives more lines than asked, or lines far past the width, for any text", () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 300 }), fc.integer({ min: 10, max: 50 }), (text, perLine) => {
        const lines = titleLines(text, perLine, 2);
        expect(lines.length).toBeLessThanOrEqual(2);
        for (const line of lines) expect(line.length).toBeLessThanOrEqual(perLine + 1);
      }),
      { numRuns: 300 },
    );
  });

  it("cuts a word longer than a line at the end of its own line, and does not carry the rest of it over", () => {
    expect(titleLines("Extraordinarily Long Title", 12, 3)).toEqual(["Extraordina…", "Long Title"]);
    expect(titleLines("Extraordinarily", 12, 3)).toEqual(["Extraordina…"]);
  });

  it("gives up whole words, not pieces of one, when the title runs past its last line", () => {
    expect(titleLines("One Two Three Four Five Six", 10, 2)).toEqual(["One Two", "Three…"]);
    expect(titleLines("Alpha Beta Gamma Delta", 10, 1)).toEqual(["Alpha…"]);
  });
});

describe("fitTitle", () => {
  it("keeps the size the layout gives when every word fits", () => {
    expect(fitTitle("A Fake Title", { size: 40, perLine: 20, lines: 3 })).toEqual({ size: 40, lines: ["A Fake Title"] });
  });

  it("steps the size down until the longest word fits a line whole", () => {
    const fit = fitTitle("Extraordinarily Long Title", { size: 40, perLine: 10, lines: 4 });
    expect(fit.size).toBeLessThan(40);
    expect(fit.lines).toEqual(["Extraordinarily", "Long Title"]);
  });

  it("stops at a readable minimum and cuts the word with an ellipsis there", () => {
    const fit = fitTitle("Abcdefghijklmnopqrstuvwxyzabcd Next", { size: 40, perLine: 10, lines: 3 });
    expect(fit.size).toBe(22);
    expect(fit.lines[0].endsWith("…")).toBe(true);
    expect(fit.lines[1]).toBe("Next");
  });

  it("is empty for a title with nothing in it", () => {
    expect(fitTitle("", { size: 40, perLine: 10, lines: 3 }).lines).toEqual([]);
  });
});
