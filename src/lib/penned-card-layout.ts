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
export function awardBandStyle(count: number): { size: number; perLine: number; lines: number; width: number } {
  const n = Math.min(Math.max(Math.trunc(count), 1), CARD_MAX_AWARDS);
  const size = n === 1 ? 32 : n === 2 ? 28 : 24;
  // The content is 1072 px wide; each award takes an equal column, less its medal (44 + 14) and its padding (32).
  const column = (1072 - 24 * (n - 1)) / n;
  const width = Math.floor(column - 44 - 14 - 32);
  return { size, perLine: Math.max(4, Math.floor(width / (size * AWARD_CHAR))), lines: 2, width };
}

/** How an award is drawn when awards are the whole card: bigger the fewer there are. */
export function awardStackStyle(count: number): { size: number; perLine: number; lines: number; medal: number } {
  const n = Math.min(Math.max(Math.trunc(count), 1), CARD_MAX_AWARDS);
  const size = n === 1 ? 56 : n === 2 ? 46 : 38;
  const medal = n === 1 ? 84 : n === 2 ? 70 : 60;
  // About 700 px of the left side is theirs, less the medal and its gap.
  return { size, perLine: fitChars(700 - medal - 24, size), lines: n === 1 ? 3 : 2, medal };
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
