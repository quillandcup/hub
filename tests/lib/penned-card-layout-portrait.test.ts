import { describe, expect, it } from "vitest";
import { PORTRAIT, PORTRAIT_CONTENT, heroSize, packTiles, portraitAwardBand, portraitAwardStack, portraitLayout, portraitTileStyle, tileWidth } from "@/lib/penned-card-layout";

const line = (value: string, label: string) => ({ value, label });
const SIX = [line("276", "prickles"), line("51", "weeks in a row"), line("95", "prickles hosted"), line("69,412", "words"), line("4", "retreats"), line("2", "finish lines")];

describe("the portrait card is 3:4 and keeps what matters in the centre square", () => {
  it("is 1200 by 1600, the centre square is 1200 by 1200 and the 4:5 crop is the middle 1500 px", () => {
    expect(PORTRAIT.width / PORTRAIT.height).toBe(0.75);
    expect(PORTRAIT.height - PORTRAIT.safeTop - (PORTRAIT.height - PORTRAIT.safeBottom)).toBe(1500);
    expect(PORTRAIT.squareBottom - PORTRAIT.squareTop).toBe(PORTRAIT.width);
    expect(PORTRAIT.squareTop + PORTRAIT.squareBottom).toBe(PORTRAIT.height);
  });
  it("starts the content and ends it inside the square, with room before its edges", () => {
    expect(PORTRAIT.top).toBeGreaterThan(PORTRAIT.squareTop);
    expect(PORTRAIT.height - PORTRAIT.bottom).toBeLessThan(PORTRAIT.squareBottom);
    expect(PORTRAIT.bodyTop).toBeGreaterThan(PORTRAIT.top);
  });
  it("puts the wordmark above the square and the foot below it, both inside the 4:5 crop", () => {
    expect(PORTRAIT.wordmarkTop).toBeGreaterThanOrEqual(PORTRAIT.safeTop);
    expect(PORTRAIT.wordmarkTop + 40).toBeLessThan(PORTRAIT.squareTop);
    expect(PORTRAIT.footerTop).toBeGreaterThanOrEqual(PORTRAIT.squareBottom);
    expect(PORTRAIT.footerTop + PORTRAIT.footerHeight).toBeLessThanOrEqual(PORTRAIT.safeBottom);
  });
});

describe("portraitLayout", () => {
  it.each([
    [0, 0, 0, "generic"],
    [0, 0, 2, "awards-only"],
    [0, 3, 0, "numbers"],
    [0, 3, 3, "numbers"],
    [1, 0, 0, "books"],
    [3, 6, 3, "books"],
  ] as const)("picks the layout for %s books, %s numbers and %s awards: %s", (books, numbers, awards, kind) => {
    expect(portraitLayout(books, SIX.slice(0, numbers), awards).kind).toBe(kind);
  });

  it("never lets a cover be smaller than a readable one, nor wider than its column, for any mix", () => {
    for (let books = 1; books <= 3; books++)
      for (let numbers = 0; numbers <= 6; numbers++)
        for (let awards = 0; awards <= 3; awards++) {
          const { cover } = portraitLayout(books, SIX.slice(0, numbers), awards);
          expect(cover.h).toBeGreaterThanOrEqual(200);
          expect(cover.w * books + 30 * (books - 1)).toBeLessThanOrEqual(PORTRAIT_CONTENT);
          expect(cover.w).toBe(Math.round((cover.h * 2) / 3));
        }
  });

  it("leaves room for what it draws: the content and the band of awards fit between the header and the foot", () => {
    for (let books = 0; books <= 3; books++)
      for (let numbers = 0; numbers <= 6; numbers++)
        for (let awards = 0; awards <= 3; awards++) {
          const layout = portraitLayout(books, SIX.slice(0, numbers), awards);
          expect(layout.band).toBe(layout.kind === "awards-only" ? 0 : portraitAwardBand(awards).height);
          // The band stands on the foot margin, so its top is inside the safe area.
          expect(PORTRAIT.height - PORTRAIT.bottom - layout.band).toBeGreaterThan(PORTRAIT.bodyTop);
        }
  });

  it("fits everything that matters in the centre square, for every mix of books, numbers and awards", () => {
    for (let books = 0; books <= 3; books++)
      for (let numbers = 0; numbers <= 6; numbers++)
        for (let awards = 0; awards <= 3; awards++) {
          const layout = portraitLayout(books, SIX.slice(0, numbers), awards);
          expect(layout.used).toBeLessThanOrEqual(layout.room);
          // The body starts below the title, and its band ends above the foot of the square.
          expect(PORTRAIT.bodyTop + layout.room + (layout.band > 0 ? layout.band + 30 : 0)).toBeLessThanOrEqual(PORTRAIT.squareBottom);
        }
  });

  it("has the big mascot only on the generic card; every other card has the small one in the foot margin", () => {
    expect(portraitLayout(0, [], 0).mascot).toBeGreaterThan(0);
    expect(portraitLayout(0, SIX.slice(0, 2), 0).mascot).toBe(0);
    expect(portraitLayout(0, SIX, 3).mascot).toBe(0);
    expect(portraitLayout(0, [], 2).mascot).toBe(0);
    expect(portraitLayout(2, SIX, 1).mascot).toBe(0);
  });

  it("stacks the numbers beside the cover for one book, so they cost no height", () => {
    expect(portraitLayout(1, SIX, 1)).toMatchObject({ side: true, spill: false, tileRows: 5 });
    expect(portraitLayout(1, SIX.slice(0, 1), 0).side).toBe(false);
    expect(portraitLayout(1, [], 0).side).toBe(false);
    expect(portraitLayout(2, SIX, 0).side).toBe(false);
  });

  it("moves the tiles to the foot margin, and keeps the hero, covers and awards, only when three books, six numbers and three awards compete", () => {
    const dense = portraitLayout(3, SIX, 3);
    expect(dense.spill).toBe(true);
    expect(dense.cover.h).toBeGreaterThanOrEqual(240);
    expect(dense.band).toBeGreaterThan(0);
    expect(dense.tileRows).toBeLessThanOrEqual(2);
    expect(dense.tileRows * (Math.round(dense.tile.value * 1.1) + 2 * dense.tile.padY + 4) + (dense.tileRows - 1) * dense.tile.gap).toBeLessThanOrEqual(PORTRAIT.footerHeight);
    for (let books = 0; books <= 3; books++)
      for (let numbers = 0; numbers <= 6; numbers++)
        for (let awards = 0; awards <= 3; awards++) {
          const layout = portraitLayout(books, SIX.slice(0, numbers), awards);
          if (layout.spill) expect(books).toBeGreaterThan(1);
          if (!layout.spill && layout.kind === "books") expect(layout.cover.h).toBeGreaterThanOrEqual(200);
        }
    expect(portraitLayout(3, SIX.slice(0, 3), 0).spill).toBe(false);
  });

  it("clamps books and awards that are out of range or not numbers", () => {
    expect(portraitLayout(9, [], 9)).toMatchObject({ books: 3, awards: 3 });
    expect(portraitLayout(-1, [], -1)).toMatchObject({ kind: "generic", books: 0, awards: 0, band: 0 });
    expect(portraitLayout(Number.NaN, SIX, Number.NaN)).toMatchObject({ kind: "numbers", books: 0, awards: 0 });
  });

  it("draws a hero smaller when there is more under it", () => {
    expect(portraitLayout(1, SIX, 1).heroSize).toBeLessThanOrEqual(portraitLayout(1, SIX.slice(0, 2), 0).heroSize);
  });
});

describe("packTiles", () => {
  const style = portraitTileStyle(5, "books");
  it("packs in order and never past the width", () => {
    const rows = packTiles(SIX.slice(1), style);
    expect(rows.flat()).toEqual(SIX.slice(1));
    for (const row of rows) expect(row.reduce((sum, l) => sum + tileWidth(l, style), style.gap * (row.length - 1))).toBeLessThanOrEqual(PORTRAIT_CONTENT);
    expect(rows.length).toBeGreaterThan(1);
  });
  it("is empty for no tiles, and gives a tile wider than the row a row of its own", () => {
    expect(packTiles([], style)).toEqual([]);
    expect(packTiles([line("1", "x".repeat(100)), line("2", "b")], style, 300).map((r) => r.length)).toEqual([1, 1]);
  });
  it("makes tiles bigger the fewer there are, and bigger still on a card of numbers", () => {
    expect(portraitTileStyle(1, "books").value).toBeGreaterThan(portraitTileStyle(5, "books").value);
    expect(portraitTileStyle(3, "numbers").value).toBeGreaterThan(portraitTileStyle(3, "books").value);
  });
});

describe("heroSize", () => {
  it("is the base size, or smaller for a number too long to fit a line", () => {
    expect(heroSize(3, 230)).toBe(230);
    expect(heroSize(10, 290) * 10 * 0.62).toBeLessThanOrEqual(PORTRAIT_CONTENT);
    expect(heroSize(10, 290)).toBeLessThan(290);
    expect(heroSize(0, 100)).toBe(100);
  });
});

describe("the awards on the portrait card", () => {
  it("is a band that grows with each award and none for none", () => {
    expect(portraitAwardBand(0).height).toBe(0);
    expect(portraitAwardBand(9)).toMatchObject({ rows: 3 });
    expect(portraitAwardBand(Number.NaN).rows).toBe(0);
    expect(portraitAwardBand(1).height).toBeLessThan(portraitAwardBand(2).height);
    expect(portraitAwardBand(2).height).toBeLessThan(portraitAwardBand(3).height);
    expect(portraitAwardBand(1).size).toBeGreaterThan(portraitAwardBand(3).size);
  });
  it("is a stack that is bigger the fewer awards there are and fits above the foot", () => {
    expect(portraitAwardStack(1).size).toBeGreaterThan(portraitAwardStack(3).size);
    for (const n of [0, 1, 2, 3, 7]) expect(portraitAwardStack(n).height).toBeLessThan(PORTRAIT.height - PORTRAIT.bodyTop - 300);
  });
});
