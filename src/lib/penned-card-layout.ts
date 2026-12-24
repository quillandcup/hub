import type { AwardTextStyle } from "@/lib/penned-card-awards";

/**
 * Which picture the shared year-in-review card is, and how big its parts are (`src/lib/penned-card-image.tsx` draws it). Plain
 * functions of how many books, numbers and awards there are, so the choices are testable without drawing anything.
 *
 * Awards (up to 3, `MAX_SHARE_AWARDS`) are a band along the foot of the card, one gold-edged column each, so every arrangement below
 * has them the same way; the covers and numbers above it are drawn a little smaller to leave the room (`AWARD_BAND`). A card of
 * awards alone has no band: they are the picture (`awards-only`).
 *
 * - `awards-only`: no books and no numbers. The awards stacked and large on the left, the mascot on the right.
 * - `numbers`: no books. The first number big on the left, the mascot big on the right.
 * - `book`: one book and numbers. Numbers on the left, a large cover with its title on the right, the mascot as a small badge on the cover.
 * - `book-only`: one book, no numbers. The cover and its title side by side, centred.
 * - `row`: two or three books and numbers. A column of numbers on the left, the covers in a row on the right.
 * - `row-only`: two or three books, no numbers. The covers in a row, centred.
 */
export type CardLayoutKind = "awards-only" | "numbers" | "book" | "book-only" | "row" | "row-only";

export interface CardLayout {
  kind: CardLayoutKind;
  /** The size of each cover (2:3), or of the placeholder panel in its place. */
  cover: { w: number; h: number };
  /** Title size, characters per line and the most lines of a title under (or beside) its cover. */
  title: { size: number; perLine: number; lines: number };
  /** The same for a title drawn inside a cover-shaped placeholder (no cover to show). */
  panelTitle: { size: number; perLine: number; lines: number };
  /** How many awards are drawn (0 to 3), and the room they take along the foot of the card (0 when none, or when they are the whole card). */
  awards: number;
  band: number;
}

/** The height of the band of awards along the foot of a card, and the gap kept between it and what is above. */
export const AWARD_BAND = { height: 100, gap: 14 };
/** At most this many awards are drawn (`MAX_SHARE_AWARDS`). */
export const CARD_MAX_AWARDS = 3;

/** How wide a character of an award name is, in ems: a little under `fitChars`, which is generous, because a band column is narrow and a name is cut at two lines. */
const AWARD_CHAR = 0.52;

/** How an award is drawn in the band: the text size, characters per line and the most lines, by how many share the band. */
export function awardBandStyle(count: number): AwardTextStyle & { width: number } {
  const n = Math.min(Math.max(Math.trunc(count), 1), CARD_MAX_AWARDS);
  const size = n === 1 ? 32 : n === 2 ? 28 : 24;
  // The content is 1072 px wide; each award takes an equal column, less its medal (44 + 14) and its padding (32).
  const column = (1072 - 24 * (n - 1)) / n;
  const width = Math.floor(column - 44 - 14 - 32);
  // The second line (placement and work) is for one or two awards: three columns are too narrow for it to read.
  const detailSize = n === 1 ? 24 : n === 2 ? 22 : 0;
  return { size, perLine: Math.max(4, Math.floor(width / (size * AWARD_CHAR))), lines: 2, width, detailSize, detailPerLine: Math.max(4, Math.floor(width / (detailSize * AWARD_CHAR))), budget: AWARD_BAND.height - 16 };
}

/** How an award is drawn when awards are the whole card: bigger the fewer there are. */
export function awardStackStyle(count: number): AwardTextStyle & { medal: number } {
  const n = Math.min(Math.max(Math.trunc(count), 1), CARD_MAX_AWARDS);
  const size = n === 1 ? 56 : n === 2 ? 46 : 38;
  const medal = n === 1 ? 84 : n === 2 ? 70 : 60;
  const detailSize = Math.round(size * 0.5);
  // About 700 px of the left side is theirs, less the medal and its gap.
  return { size, perLine: fitChars(700 - medal - 24, size), lines: n === 1 ? 3 : 2, medal, detailSize, detailPerLine: fitChars(700 - medal - 24, detailSize), budget: Number.POSITIVE_INFINITY };
}

/** At most this many books are drawn (`MAX_SHARE_BOOKS`). */
export const CARD_MAX_BOOKS = 3;

const COVER_2_3 = (h: number) => ({ w: Math.round((h * 2) / 3), h });

/** About how many characters of the built-in font fit a line `width` px wide at `size` px (a bit generous about letter width, so a line never spills). */
export const fitChars = (width: number, size: number) => Math.max(4, Math.floor(width / (size * 0.58)));

/** The room a title under a cover of a row of 2 or 3 has: the cover plus what separates the columns. */
export const rowColumn = (books: number, coverWidth: number) => coverWidth + (books === 2 ? 60 : 24);
/** The room beside a single cover for its title (the card of one book and no numbers), and under it (with numbers). */
export const BESIDE_WIDTH = 580;
const UNDER_EXTRA = 110;

const spec = (cover: { w: number; h: number }, width: number, size: number, lines: number, panelSize: number): Pick<CardLayout, "cover" | "title" | "panelTitle"> => ({
  cover,
  title: { size, perLine: fitChars(width, size), lines },
  panelTitle: { size: panelSize, perLine: fitChars(cover.w - 36, panelSize), lines: 5 },
});

/** How much of its height a cover keeps when a band of awards takes room at the foot of the card. */
const WITH_AWARDS = { one: 0.8, row: 0.76 };

export function cardLayout(books: number, tiles: number, awards = 0): CardLayout {
  const n = Number.isFinite(books) ? Math.min(Math.max(Math.trunc(books), 0), CARD_MAX_BOOKS) : 0;
  const a = Number.isFinite(awards) ? Math.min(Math.max(Math.trunc(awards), 0), CARD_MAX_AWARDS) : 0;
  const band = a > 0 ? AWARD_BAND.height + AWARD_BAND.gap : 0;
  const done = (layout: Omit<CardLayout, "awards" | "band">, bandRoom = band): CardLayout => ({ ...layout, awards: a, band: bandRoom });
  if (n === 0) {
    if (tiles === 0 && a > 0) return done({ kind: "awards-only", ...spec(COVER_2_3(0), 1, 1, 1, 1) }, 0);
    return done({ kind: "numbers", ...spec(COVER_2_3(0), 1, 1, 1, 1) });
  }
  const h = (full: number, shrink: number) => Math.round(a > 0 ? full * shrink : full);
  if (n === 1) {
    if (tiles > 0) {
      const cover = COVER_2_3(h(345, WITH_AWARDS.one));
      return done({ kind: "book", ...spec(cover, cover.w + UNDER_EXTRA, 32, 2, 28) });
    }
    return done({ kind: "book-only", ...spec(COVER_2_3(h(390, WITH_AWARDS.one)), BESIDE_WIDTH, 56, 3, 32) });
  }
  // Two or three covers: the columns of the row share what the numbers leave, so three are a little smaller than two.
  const cover = COVER_2_3(h(n === 2 ? 360 : 315, WITH_AWARDS.row));
  return done({ kind: tiles > 0 ? "row" : "row-only", ...spec(cover, rowColumn(n, cover.w) - 16, n === 2 ? 28 : 22, 2, n === 2 ? 26 : 22) });
}

/** How one number tile is drawn: more numbers, smaller tiles, so six still fit. */
export interface TileStyle {
  value: number;
  label: number;
  padding: string;
  gap: number;
}

/** Tiles in the column or wrap of a card with books. */
export function tileStyle(count: number, kind: CardLayoutKind, withAwards = false): TileStyle {
  if (kind === "numbers" && withAwards) return count > 2 ? { value: 34, label: 20, padding: "6px 16px", gap: 10 } : { value: 44, label: 24, padding: "10px 24px", gap: 12 };
  if (kind === "numbers") {
    // No books: the first number is the hero, the rest are the tiles (count excludes the hero).
    if (count > 2) return { value: 40, label: 22, padding: "10px 22px", gap: 14 };
    return { value: 54, label: 26, padding: "14px 30px", gap: 14 };
  }
  if (kind === "row") return count > 4 ? { value: 28, label: 20, padding: "6px 16px", gap: 10 } : { value: 32, label: 22, padding: "8px 18px", gap: 12 };
  if (kind === "book") return { value: 36, label: 22, padding: "8px 20px", gap: 12 };
  return { value: 32, label: 22, padding: "8px 18px", gap: 12 };
}

/**
 * The portrait card, 3:4, for Instagram (`PennedPortraitCardImage` in `src/lib/penned-card-image.tsx`, `?shape=portrait` on the card
 * route). Instagram's grid and composer show a post as a 3:4 tile, a feed post as 4:5 (it trims 50 px off the top and the foot) and a
 * member can pick a centre square 1:1 (it trims 200 px off each). So everything that matters sits inside the centre square, y from
 * `squareTop` to `squareBottom` (1200 x 1200): the title, the hero number and its label, the tiles, the covers and their titles and the
 * awards. The two margins hold what costs nothing to lose: the wordmark above the square, the mascot and the tagline below it (and,
 * on the very fullest cards, the number tiles, which then trade places with the mascot: see `spill`). The top and foot margins are
 * both there at 3:4 and 4:5, so those crops look designed rather than empty.
 *
 * Everything is a plain function of how many books, numbers and awards there are, with the sizes worked out from the room that is
 * left, so a card never overflows however much is on it: the title takes a fixed room at the top of the square, the award band a room
 * that depends on how many awards there are at the foot of it, and the hero, the tiles, the covers share what is between.
 *
 * - `generic`: no numbers, books or awards (the unsigned card). The mascot big, with a line.
 * - `awards-only`: awards stacked and large.
 * - `numbers`: no books. The hero number large and the tiles, spread over the square.
 * - `books`: one to three books, with or without numbers. The hero and tiles above, the covers in a row below (one big cover, or a row
 *   of two or three).
 */
export const PORTRAIT = {
  width: 1200,
  height: 1600,
  marginX: 72,
  /** The centre square 1:1 of the card: what a square crop keeps. */
  squareTop: 200,
  squareBottom: 1400,
  /** Where the content of the square starts and how far its floor is above the foot (a little inside the square). */
  top: 240,
  bottom: 240,
  /** Where the title ends and the body starts. */
  bodyTop: 360,
  /** Where the wordmark line is (the top margin) and where the foot (mascot and tagline, or the spilled tiles) starts. */
  wordmarkTop: 110,
  footerTop: 1418,
  footerHeight: 130,
  /** What a 4:5 feed post keeps. */
  safeTop: 50,
  safeBottom: 1550,
};
/** The width the content has between the side margins. */
export const PORTRAIT_CONTENT = PORTRAIT.width - 2 * PORTRAIT.marginX;
/** The bottom of the content, above the foot margin: inside the centre square. */
const PORTRAIT_FLOOR = PORTRAIT.height - PORTRAIT.bottom;

export type PortraitKind = "generic" | "awards-only" | "numbers" | "books";

type PortraitLine = { value: string; label: string };

export interface PortraitTileStyle extends TileStyle {
  padX: number;
  padY: number;
}

/** A tile for the portrait card: the fewer numbers, the bigger the tiles. */
export function portraitTileStyle(count: number, kind: PortraitKind): PortraitTileStyle {
  const few = count <= 2;
  const [value, label, padX, padY] = kind === "numbers" ? (few ? [56, 32, 30, 14] : [48, 28, 26, 12]) : few ? [50, 32, 28, 12] : count >= 5 ? [42, 28, 22, 10] : [46, 30, 24, 11];
  return { value, label, padX, padY, padding: `${padY}px ${padX}px`, gap: 14 };
}

const tileHeight = (s: PortraitTileStyle) => Math.round(s.value * 1.1) + 2 * s.padY + 4;
/** About how wide a tile is: its two texts at the built-in font's widths (a little generous) plus its padding and border. */
export const tileWidth = (line: PortraitLine, s: PortraitTileStyle) => Math.ceil(line.value.length * s.value * 0.6 + 10 + line.label.length * s.label * 0.56 + 2 * s.padX + 4);

/** The tiles in rows that fit the width of the content, packed in order (a tile wider than a row has a row to itself). */
export function packTiles<T extends PortraitLine>(lines: readonly T[], style: PortraitTileStyle, maxWidth = PORTRAIT_CONTENT): T[][] {
  const rows: T[][] = [];
  let used = 0;
  for (const line of lines) {
    const w = tileWidth(line, style);
    if (rows.length === 0 || used + style.gap + w > maxWidth) {
      rows.push([line]);
      used = w;
    } else {
      rows[rows.length - 1].push(line);
      used += style.gap + w;
    }
  }
  return rows;
}

/** The size of the hero number: `base`, or smaller when the number is so long (up to "10,000,000") that it would not fit a line. */
export const heroSize = (chars: number, base: number) => Math.min(base, Math.floor(PORTRAIT_CONTENT / (Math.max(chars, 1) * 0.62)));

/** The band of awards along the foot of the portrait card: a row each (a medal, then the name over up to two lines), stacked. */
export function portraitAwardBand(count: number): AwardTextStyle & { rows: number; rowHeight: number; medal: number; height: number } {
  const rows = Math.min(Math.max(Math.trunc(Number.isFinite(count) ? count : 0), 0), CARD_MAX_AWARDS);
  if (rows === 0) return { rows, rowHeight: 0, size: 0, perLine: 0, lines: 0, medal: 0, height: 0, detailSize: 0, detailPerLine: 0, budget: 0 };
  const size = [40, 34, 30][rows - 1];
  const medal = [56, 50, 44][rows - 1];
  const rowHeight = [138, 116, 96][rows - 1];
  const detailSize = [28, 24, 22][rows - 1];
  // The band is the content wide, with 28 px of padding each side, the medal and a 20 px gap before the name.
  const width = PORTRAIT_CONTENT - 56 - medal - 20;
  return {
    rows,
    rowHeight,
    size,
    perLine: Math.max(4, Math.floor(width / (size * AWARD_CHAR))),
    lines: 2,
    medal,
    height: rows * rowHeight + 28,
    detailSize,
    detailPerLine: Math.max(4, Math.floor(width / (detailSize * AWARD_CHAR))),
    budget: rowHeight - 8,
  };
}

/** Awards that are the whole card, stacked and large: the fewer, the bigger. */
export function portraitAwardStack(count: number): AwardTextStyle & { medal: number; height: number } {
  const n = Math.min(Math.max(Math.trunc(Number.isFinite(count) ? count : 1), 1), CARD_MAX_AWARDS);
  const size = [72, 58, 48][n - 1];
  const medal = [120, 96, 80][n - 1];
  const lines = [4, 3, 2][n - 1];
  const detailSize = Math.round(size * 0.5);
  const gap = 40;
  const width = PORTRAIT_CONTENT - medal - 30;
  // Each award is reserved its name's lines and a second line under them.
  const item = Math.max(lines * Math.round(size * 1.1) + Math.round(detailSize * 1.3) + 6, medal);
  return { size, perLine: fitChars(width, size), lines, medal, height: n * (item + gap), detailSize, detailPerLine: fitChars(width, detailSize), budget: Number.POSITIVE_INFINITY };
}

export interface PortraitLayout {
  kind: PortraitKind;
  books: number;
  awards: number;
  /** The room the band of awards takes at the foot of the centre square (0 when there are none, or they are the card). */
  band: number;
  heroSize: number;
  tile: PortraitTileStyle;
  tileRows: number;
  /** True when the tiles do not fit the centre square beside the covers and the awards and are drawn in the foot margin instead (the fullest cards only). */
  spill: boolean;
  /** True for one book with numbers: the numbers are stacked beside the cover instead of above it. */
  side: boolean;
  /** The size of the cover (2:3), or of the placeholder panel in its place; the title under it, and the title inside a panel. */
  cover: { w: number; h: number };
  title: { size: number; perLine: number; lines: number };
  panelTitle: { size: number; perLine: number; lines: number };
  /** The big mascot in the body: only the generic card has one (every other card has the small one in the foot margin). */
  mascot: number;
  /** About how much of the room between the title and the band the body needs; never more than `room`. */
  used: number;
  room: number;
}

const heroHeight = (size: number) => size + 58;
const BOOK_LABEL = 60;
const SECTION_GAP = 44;
/** The smallest cover height a card keeps; when the tiles would shrink the covers below it, they go to the foot margin. */
export const PORTRAIT_MIN_COVER = 300;
/** How much wider than its cover the title under it may be, when the numbers are beside it. */
export const SIDE_CAPTION_EXTRA = 150;
/** The tiles of a card whose tiles are in the foot margin: smaller, in at most two rows between `footerTop` and the 4:5 crop. */
const SPILL_TILE: PortraitTileStyle = { value: 36, label: 24, padX: 20, padY: 7, padding: "7px 20px", gap: 12 };

export function portraitLayout(books: number, lines: readonly PortraitLine[], awards: number): PortraitLayout {
  const n = Number.isFinite(books) ? Math.min(Math.max(Math.trunc(books), 0), CARD_MAX_BOOKS) : 0;
  const a = Number.isFinite(awards) ? Math.min(Math.max(Math.trunc(awards), 0), CARD_MAX_AWARDS) : 0;
  const hasNumbers = lines.length > 0;
  const kind: PortraitKind = n > 0 ? "books" : hasNumbers ? "numbers" : a > 0 ? "awards-only" : "generic";
  const band = kind === "awards-only" ? 0 : portraitAwardBand(a).height;
  // The room between the title and the floor of the centre square (the band, with a gap above it).
  const bodyHeight = PORTRAIT_FLOOR - (band > 0 ? band + 30 : 0) - PORTRAIT.bodyTop;
  const [hero, ...rest] = lines;
  let tile = portraitTileStyle(rest.length, kind);
  // One book with numbers: the cover on the left and the numbers stacked beside it, so the numbers cost no height.
  const side = n === 1 && rest.length > 0;
  let rows = side ? rest.length : rest.length > 0 ? packTiles(rest, tile).length : 0;
  const tilesOf = (t: PortraitTileStyle, r: number) => (r > 0 ? r * tileHeight(t) + (r - 1) * t.gap : 0);
  let size = heroSize(hero?.value.length ?? 1, kind === "numbers" ? 290 : a > 0 || (rows > 1 && !side) ? 190 : 215);
  const aboveWith = (r: number, t: PortraitTileStyle) => (hasNumbers ? heroHeight(size) + (r > 0 ? 30 + tilesOf(t, r) : 0) : 0);
  const none = { w: 0, h: 0 };
  const noTitle = { size: 1, perLine: 1, lines: 1 };
  const base = { books: n, awards: a, band, heroSize: size, mascot: 0, room: bodyHeight };

  if (kind === "books") {
    const caption = [0, side ? 40 : 46, 30, 26][n];
    const captionH = Math.round(caption * 1.12 * 2) + 14;
    const roomFor = (above: number) => bodyHeight - above - (hasNumbers ? SECTION_GAP : 0) - BOOK_LABEL - captionH;
    let above = aboveWith(side ? 0 : rows, tile);
    let spill = false;
    if (!side && rows > 0 && roomFor(above) < PORTRAIT_MIN_COVER) {
      // Too full for the centre square: the hero, the covers and the awards stay, the tiles move to the foot margin.
      spill = true;
      tile = SPILL_TILE;
      const spilled = packTiles(rest, tile);
      rows = spilled.length;
      size = Math.min(size, 150);
      above = aboveWith(0, tile);
    }
    if (hasNumbers && roomFor(above) < 240) {
      // Still short (three awards under a book): a smaller hero gives the cover its room.
      size = Math.min(size, 150);
      above = aboveWith(side || spill ? 0 : rows, tile);
    }
    const room = roomFor(above);
    // A row of covers shares the width (a gap of 30 between), so each is at most a third or half of it.
    const byWidth = Math.floor(((PORTRAIT_CONTENT - 30 * (n - 1)) / n) * 1.5);
    const h = Math.max(200, Math.min(room, byWidth, hasNumbers ? [0, 700, 560, 480][n] : [0, 800, 640, 500][n]));
    const w = Math.round((h * 2) / 3);
    const column = side ? w + SIDE_CAPTION_EXTRA : n === 1 ? PORTRAIT_CONTENT : Math.floor((PORTRAIT_CONTENT - 30 * (n - 1)) / n);
    const panel = Math.round(w * 0.12);
    return {
      ...base,
      kind,
      tile,
      tileRows: rows,
      spill,
      side,
      heroSize: size,
      used: above + (hasNumbers ? SECTION_GAP : 0) + BOOK_LABEL + h + captionH,
      cover: { w, h },
      title: { size: caption, perLine: fitChars(column - 10, caption), lines: 2 },
      panelTitle: { size: panel, perLine: fitChars(w - 36, panel), lines: 6 },
    };
  }
  const flat = { ...base, tile, tileRows: rows, spill: false, side: false, cover: none, title: noTitle, panelTitle: noTitle };
  if (kind === "numbers") return { ...flat, kind, used: aboveWith(rows, tile) };
  if (kind === "awards-only") return { ...flat, kind, used: 60 + portraitAwardStack(a).height };
  return { ...flat, kind, mascot: 420, used: 420 + 56 + 120 };
}
