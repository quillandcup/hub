import { describe, expect, it } from "vitest";
import { contrastRatio } from "@/lib/landing/button-contrast";
import {
  CARD_BACKGROUND_STOPS,
  CARD_BAND_FILL,
  CARD_CREAM,
  CARD_GOLD,
  CARD_GOLD_GLOW,
  CARD_PANEL_STOPS,
  CARD_ROSE_GLOW,
  CARD_TILE_FILL,
  CARD_WHITE,
  type CardOverlay,
} from "@/lib/penned-card-colors";

type Rgb = [number, number, number];

const rgb = (hex: string): Rgb => {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};
const blend = (over: CardOverlay, under: Rgb): Rgb => rgb(over.hex).map((c, i) => Math.round(c * over.alpha + under[i] * (1 - over.alpha))) as Rgb;

/**
 * Every ground a word on the card can sit on: each stop of the berry gradient (the darkest, the middle and the lightest), bare and
 * under the soft circles. The gradient runs at 135 degrees, so its lightest stop is only in the bottom right corner, while both
 * circles sit over the middle of it: the rose one (top right) and the gold one (foot, left) are tried over the darkest and the
 * middle stop. The rose circle is behind the heading and the mascot, never behind a number tile or the awards band (they
 * are lower on the card), so it only counts for words on the bare background.
 */
const ALL_SURFACES = ["the background", "a number tile", "the awards band"];
const GROUNDS: { name: string; color: Rgb; surfaces: string[] }[] = CARD_BACKGROUND_STOPS.flatMap((hex, i) => {
  const stop = rgb(hex);
  return [
    { name: `gradient stop ${i + 1}`, color: stop, surfaces: ALL_SURFACES },
    ...(i < 2 ? [{ name: `gradient stop ${i + 1} under the rose circle`, color: blend(CARD_ROSE_GLOW, stop), surfaces: ["the background"] }] : []),
    ...(i < 2 ? [{ name: `gradient stop ${i + 1} under the gold circle`, color: blend(CARD_GOLD_GLOW, stop), surfaces: ALL_SURFACES }] : []),
  ];
});

/** What a word sits on: the ground itself, the tile fill over it (numbers) or the award band's fill over it (awards). */
const SURFACES = [
  { surface: "the background", of: (ground: Rgb) => ground },
  { surface: "a number tile", of: (ground: Rgb) => blend(CARD_TILE_FILL, ground) },
  { surface: "the awards band", of: (ground: Rgb) => blend(CARD_BAND_FILL, ground) },
];

/**
 * The text colors the picture uses, and where (`src/lib/penned-card-image.tsx`, wide and portrait cards). All are held to 4.5:1, the
 * bar for normal text, even where the type is clearly large (the hero number and the tile values are 40 to 290 px, which would only
 * need 3:1): it is a card shared as a picture and seen small on a phone, so the larger bar costs nothing.
 */
const TEXT: { color: string; name: string; on: ("the background" | "a number tile" | "the awards band")[] }[] = [
  { color: CARD_WHITE, name: "white (tile numbers, award names on the stack, titles)", on: ["the background", "a number tile", "the awards band"] },
  { color: CARD_CREAM, name: "cream (headings, labels, tile labels, award names in the band, captions)", on: ["the background", "a number tile", "the awards band"] },
  { color: CARD_GOLD, name: "gold (hero number, wordmark, labels, the placement and work line)", on: ["the background", "a number tile", "the awards band"] },
];

describe("the year card's text is readable on every ground it is drawn on", () => {
  for (const { color, name, on } of TEXT) {
    for (const { surface, of } of SURFACES.filter((s) => on.includes(s.surface as never))) {
      it(`${name} on ${surface} is at least 4.5:1`, () => {
        for (const ground of GROUNDS.filter((g) => g.surfaces.includes(surface))) {
          const ratio = contrastRatio(rgb(color), of(ground.color));
          expect(ratio, `${ground.name}: ${ratio.toFixed(2)}`).toBeGreaterThanOrEqual(4.5);
        }
      });
    }
  }

  it("white and gold on the cover-shaped panel that carries the title of a book with no cover are at least 4.5:1", () => {
    for (const stop of CARD_PANEL_STOPS) for (const color of [CARD_WHITE, CARD_GOLD]) expect(contrastRatio(rgb(color), rgb(stop)), `${color} on ${stop}`).toBeGreaterThanOrEqual(4.5);
  });

  it("holds the gradient to what it was designed as: a dark berry, darkest first", () => {
    const lum = (hex: string) => contrastRatio(rgb(hex), [0, 0, 0]);
    expect(lum(CARD_BACKGROUND_STOPS[0])).toBeLessThan(lum(CARD_BACKGROUND_STOPS[1]));
    expect(lum(CARD_BACKGROUND_STOPS[1])).toBeLessThan(lum(CARD_BACKGROUND_STOPS[2]));
  });
});
