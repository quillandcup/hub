import { describe, expect, it } from "vitest";
import { AWARD_BAND, BESIDE_WIDTH, awardBandStyle, awardStackStyle, cardLayout, fitChars, rowColumn, tileStyle } from "@/lib/penned-card-layout";
import { titleLines } from "@/lib/penned-share-books";

describe("cardLayout with awards", () => {
  it("is the awards-only layout with no books and no numbers, with no band (the awards are the card)", () => {
    for (const awards of [1, 2, 3]) expect(cardLayout(0, 0, awards)).toMatchObject({ kind: "awards-only", awards, band: 0 });
  });

  it("keeps every other layout and adds a band for the awards", () => {
    for (const [books, tiles, kind] of [[0, 3, "numbers"], [1, 3, "book"], [1, 0, "book-only"], [2, 4, "row"], [3, 0, "row-only"]] as const) {
      const plain = cardLayout(books, tiles);
      const withAwards = cardLayout(books, tiles, 2);
      expect(withAwards.kind).toBe(kind);
      expect(plain).toMatchObject({ awards: 0, band: 0 });
      expect(withAwards).toMatchObject({ awards: 2, band: AWARD_BAND.height + AWARD_BAND.gap });
    }
  });

  it("draws covers smaller to leave room for the band, and still at 2:3 and within the height left", () => {
    // 630 high, less the card's padding top and bottom (about 48 each) and the band.
    const room = 630 - 48 - (AWARD_BAND.height + AWARD_BAND.gap);
    for (const [books, tiles] of [[1, 3], [1, 0], [2, 3], [3, 3], [2, 0], [3, 0]]) {
      const plain = cardLayout(books, tiles).cover;
      const withAwards = cardLayout(books, tiles, 3).cover;
      expect(withAwards.h).toBeLessThan(plain.h);
      expect(Math.abs(withAwards.w / withAwards.h - 2 / 3)).toBeLessThan(0.01);
      // The heading above and the caption under the covers take the rest.
      expect(withAwards.h).toBeLessThanOrEqual(room - 150);
    }
  });

  it("never draws more than three awards, and treats a nonsense count as none", () => {
    expect(cardLayout(0, 2, 9).awards).toBe(3);
    expect(cardLayout(0, 2, -1)).toMatchObject({ awards: 0, band: 0 });
    expect(cardLayout(0, 2, Number.NaN)).toMatchObject({ awards: 0, band: 0 });
    expect(cardLayout(0, 0, 0).kind).toBe("numbers");
  });

  it("fits an award name to its column: fewer awards, bigger and longer lines, two lines at most", () => {
    const [one, two, three] = [1, 2, 3].map(awardBandStyle);
    expect(one.size).toBeGreaterThan(two.size);
    expect(two.size).toBeGreaterThan(three.size);
    expect(one.perLine).toBeGreaterThan(two.perLine);
    expect(two.perLine).toBeGreaterThan(three.perLine);
    for (const style of [one, two, three]) {
      expect(style.lines).toBe(2);
      // About half an em a character: a full line is inside its column.
      expect(style.perLine * style.size * 0.5).toBeLessThanOrEqual(style.width);
    }
    const long = "The Extraordinarily Long Award For Outstanding Achievement In Speculative Fiction Writing By A Debut Author";
    const lines = titleLines(long, three.perLine, three.lines);
    expect(lines).toHaveLength(2);
    expect(lines.at(-1)).toMatch(/…$/);
    expect(lines.every((l) => l.length <= three.perLine)).toBe(true);
  });

  it("stacks awards that are the whole card: bigger the fewer, with room for three lines of one", () => {
    const [one, two, three] = [1, 2, 3].map(awardStackStyle);
    expect(one.size).toBeGreaterThan(two.size);
    expect(two.size).toBeGreaterThan(three.size);
    expect(one.lines).toBe(3);
    expect(two.lines).toBe(2);
    // The whole stack, heading and label included, is inside the card's height.
    for (const [n, style] of [[1, one], [2, two], [3, three]] as const) {
      const height = n * (style.lines * style.size * 1.1 + 30);
      expect(height + 220).toBeLessThanOrEqual(630);
    }
  });

  it("makes the numbers a step smaller when the awards take the foot of a card with no books", () => {
    expect(tileStyle(5, "numbers", true).value).toBeLessThan(tileStyle(5, "numbers").value);
    expect(tileStyle(1, "numbers", true).value).toBeLessThan(tileStyle(1, "numbers").value);
  });
});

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
