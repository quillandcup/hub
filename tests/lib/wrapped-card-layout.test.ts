import { describe, expect, it } from "vitest";
import { BESIDE_WIDTH, cardLayout, fitChars, rowColumn, tileStyle } from "@/lib/wrapped-card-layout";
import { titleLines } from "@/lib/wrapped-share-books";

describe("cardLayout", () => {
  it.each([
    [0, 0, "numbers"],
    [0, 6, "numbers"],
    [1, 3, "book"],
    [1, 0, "book-only"],
    [2, 4, "row"],
    [3, 6, "row"],
    [2, 0, "row-only"],
    [3, 0, "row-only"],
  ])("with %i books and %i numbers is the %s layout", (books, tiles, kind) => {
    expect(cardLayout(books, tiles).kind).toBe(kind);
  });

  it("never draws more than three books, and treats a nonsense count as none", () => {
    expect(cardLayout(9, 2).kind).toBe("row");
    expect(cardLayout(-1, 2).kind).toBe("numbers");
    expect(cardLayout(Number.NaN, 2).kind).toBe("numbers");
  });

  it("keeps covers at 2:3, large for one book, and fitting the row for two and three", () => {
    for (const [books, tiles] of [[1, 3], [1, 0], [2, 3], [3, 3], [3, 0]]) {
      const { cover } = cardLayout(books, tiles);
      expect(Math.abs(cover.w / cover.h - 2 / 3)).toBeLessThan(0.01);
    }
    expect(cardLayout(1, 3).cover).toEqual({ w: 230, h: 345 });
    // The row sits beside the numbers: 1200 less the padding, the number column and its gap.
    for (const books of [2, 3]) {
      const { cover } = cardLayout(books, 6);
      expect(rowColumn(books, cover.w) * books).toBeLessThanOrEqual(1200 - 128 - 340 - 30);
      expect(cover.h).toBeLessThanOrEqual(400);
    }
  });

  it("gives every title a line length that fits the room it has, cut to the lines allowed", () => {
    const layout = cardLayout(3, 3);
    expect(layout.title.perLine).toBe(fitChars(rowColumn(3, layout.cover.w) - 16, layout.title.size));
    expect(cardLayout(1, 0).title.perLine * 56 * 0.58).toBeLessThanOrEqual(BESIDE_WIDTH);
    const long = "A Very Long Fake Title About Quiet Rivers and the Many Small Hours Before Morning Comes";
    const lines = titleLines(long, layout.title.perLine, layout.title.lines);
    expect(lines).toHaveLength(layout.title.lines);
    expect(lines.at(-1)).toMatch(/…$/);
    expect(lines.every((l) => l.length <= layout.title.perLine)).toBe(true);
  });
});

describe("tileStyle", () => {
  it("shrinks the tiles as there are more, and always leaves a gap between them", () => {
    expect(tileStyle(1, "numbers").value).toBeGreaterThan(tileStyle(5, "numbers").value);
    expect(tileStyle(2, "row").value).toBeGreaterThan(tileStyle(6, "row").value);
    for (const kind of ["numbers", "book", "row", "row-only"] as const) {
      for (const count of [1, 3, 6]) expect(tileStyle(count, kind).gap).toBeGreaterThanOrEqual(10);
    }
  });
});

describe("fitChars", () => {
  it("is never smaller than a few characters, however narrow", () => {
    expect(fitChars(10, 40)).toBe(4);
    expect(fitChars(580, 56)).toBe(17);
  });
});
