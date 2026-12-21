/**
 * Which picture the shared year-in-review card is, and how big its parts are (`src/lib/wrapped-card-image.tsx` draws it). Plain
 * functions of how many books and numbers there are, so the choices are testable without drawing anything.
 *
 * - `numbers`: no books. The first number big on the left, the mascot big on the right.
 * - `book`: one book and numbers. Numbers on the left, a large cover with its title on the right, the mascot as a small badge on the cover.
 * - `book-only`: one book, no numbers. The cover and its title side by side, centred.
 * - `row`: two or three books and numbers. A column of numbers on the left, the covers in a row on the right.
 * - `row-only`: two or three books, no numbers. The covers in a row, centred.
 */
export type CardLayoutKind = "numbers" | "book" | "book-only" | "row" | "row-only";

export interface CardLayout {
  kind: CardLayoutKind;
  /** The size of each cover (2:3), or of the placeholder panel in its place. */
  cover: { w: number; h: number };
  /** Title size, characters per line and the most lines of a title under (or beside) its cover. */
  title: { size: number; perLine: number; lines: number };
  /** The same for a title drawn inside a cover-shaped placeholder (no cover to show). */
  panelTitle: { size: number; perLine: number; lines: number };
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

export function cardLayout(books: number, tiles: number): CardLayout {
  const n = Number.isFinite(books) ? Math.min(Math.max(Math.trunc(books), 0), CARD_MAX_BOOKS) : 0;
  if (n === 0) return { kind: "numbers", ...spec(COVER_2_3(0), 1, 1, 1, 1) };
  if (n === 1) {
    if (tiles > 0) {
      const cover = COVER_2_3(345);
      return { kind: "book", ...spec(cover, cover.w + UNDER_EXTRA, 32, 2, 28) };
    }
    return { kind: "book-only", ...spec(COVER_2_3(390), BESIDE_WIDTH, 56, 3, 32) };
  }
  // Two or three covers: the columns of the row share what the numbers leave, so three are a little smaller than two.
  const cover = COVER_2_3(n === 2 ? 360 : 315);
  return { kind: tiles > 0 ? "row" : "row-only", ...spec(cover, rowColumn(n, cover.w) - 16, n === 2 ? 28 : 22, 2, n === 2 ? 26 : 22) };
}

/** How one number tile is drawn: more numbers, smaller tiles, so six still fit. */
export interface TileStyle {
  value: number;
  label: number;
  padding: string;
  gap: number;
}

/** Tiles in the column or wrap of a card with books. */
export function tileStyle(count: number, kind: CardLayoutKind): TileStyle {
  if (kind === "numbers") {
    // No books: the first number is the hero, the rest are the tiles (count excludes the hero).
    if (count > 2) return { value: 40, label: 22, padding: "10px 22px", gap: 14 };
    return { value: 54, label: 26, padding: "14px 30px", gap: 14 };
  }
  if (kind === "row") return count > 4 ? { value: 28, label: 20, padding: "6px 16px", gap: 10 } : { value: 32, label: 22, padding: "8px 18px", gap: 12 };
  if (kind === "book") return { value: 36, label: 22, padding: "8px 20px", gap: 12 };
  return { value: 32, label: 22, padding: "8px 18px", gap: 12 };
}
