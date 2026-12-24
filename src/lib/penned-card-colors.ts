/**
 * The colors of the shared year card picture (`src/lib/penned-card-image.tsx`), in one place so the picture and the contrast test
 * (`tests/lib/penned-card-contrast.test.ts`) read the same values. They are the brand palette's hex values (`config/tailwind.ts`:
 * plum, rose, gold, cream); Satori takes inline styles only, so they are written out here, not as Tailwind classes.
 */
export const CARD_WHITE = "#ffffff";
export const CARD_CREAM = "#f4ece8";
export const CARD_GOLD = "#ffd34d";

/** The berry gradient behind everything, darkest to lightest, drawn at 135 degrees. */
export const CARD_BACKGROUND_STOPS = ["#3a1628", "#613048", "#7c3558"] as const;
export const CARD_BACKGROUND = `linear-gradient(135deg, ${CARD_BACKGROUND_STOPS[0]} 0%, ${CARD_BACKGROUND_STOPS[1]} 55%, ${CARD_BACKGROUND_STOPS[2]} 100%)`;

/** A color with an opacity, laid over what is under it. */
export interface CardOverlay {
  hex: string;
  alpha: number;
}

/** The soft shapes behind the content: a rose circle at the top right and a gold one at the foot (portrait and wide alike). */
export const CARD_ROSE_GLOW: CardOverlay = { hex: "#d58a99", alpha: 0.28 };
export const CARD_GOLD_GLOW: CardOverlay = { hex: CARD_GOLD, alpha: 0.08 };
/** The fill of a number tile, and of the band the awards sit in. */
export const CARD_TILE_FILL: CardOverlay = { hex: CARD_WHITE, alpha: 0.1 };
export const CARD_BAND_FILL: CardOverlay = { hex: "#14040c", alpha: 0.34 };
/** The gradient of the cover-shaped panel that carries a title when a book has no cover. */
export const CARD_PANEL_STOPS = ["#8b3e64", "#3a1628"] as const;

export const cardRgba = ({ hex, alpha }: CardOverlay) => {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${alpha})`;
};
