import type { SlideTone } from "@/lib/wrapped";

/**
 * How each slide tone looks (docs/product/WRAPPED.md, "Adding a theme"). The colors come from the mascot's art, through the brand
 * palette in `config/tailwind.ts` (plum and rose from her blazer and bow, gold from her glasses and brooch, cream from her fur and
 * shirt, sage from the plants, the browns from the desk). Every text color is chosen for at least 4.5:1 against the whole gradient it
 * sits on (the hero and other large type at least 3:1), and `tests/lib/wrapped-themes.test.ts` checks it. A class is written out in
 * full so Tailwind can see it.
 */
export interface WrappedTheme {
  /** The card's gradient. */
  bg: string;
  /** Body text and headline. */
  text: string;
  /** The small line above the headline, and the thin rule beside it. */
  eyebrow: string;
  rule: string;
  /** The big figure. */
  hero: string;
  /** Two large soft shapes behind everything, and the small sparkles. */
  shapeA: string;
  shapeB: string;
  sparkle: string;
  /** Chart marks: the ordinary one and the one that is the point. */
  bar: string;
  barHi: string;
  /** The raised panel behind a picture. */
  frame: string;
}

export const THEMES: Record<SlideTone, WrappedTheme> = {
  berry: { bg: "bg-gradient-to-br from-plum-950 via-plum-900 to-plum-800", text: "text-white", eyebrow: "text-gold", rule: "bg-gold", hero: "text-gold", shapeA: "bg-rose-400/15", shapeB: "bg-gold/12", sparkle: "bg-gold", bar: "bg-white/70", barHi: "bg-gold", frame: "bg-rose-300" },
  gold: { bg: "bg-gradient-to-br from-gold via-gold to-cream", text: "text-gold-ink", eyebrow: "text-plum-800", rule: "bg-plum-800", hero: "text-plum-900", shapeA: "bg-white/50", shapeB: "bg-plum-600/20", sparkle: "bg-white", bar: "bg-gold-ink/60", barHi: "bg-plum-700", frame: "bg-plum-700" },
  sage: { bg: "bg-gradient-to-br from-sage-950 via-sage-900 to-sage-800", text: "text-cream", eyebrow: "text-gold", rule: "bg-gold", hero: "text-cream", shapeA: "bg-sage-500/18", shapeB: "bg-gold/10", sparkle: "bg-gold", bar: "bg-sage-200", barHi: "bg-gold", frame: "bg-sage-300" },
  espresso: { bg: "bg-gradient-to-br from-brown-deep via-brown-deep to-[#5e3822]", text: "text-cream", eyebrow: "text-gold", rule: "bg-gold", hero: "text-gold", shapeA: "bg-beige/25", shapeB: "bg-rose-400/20", sparkle: "bg-gold", bar: "bg-cream/80", barHi: "bg-gold", frame: "bg-beige" },
  rose: { bg: "bg-gradient-to-br from-rose-300 via-rose-200 to-rose-100", text: "text-plum-950", eyebrow: "text-rose-900", rule: "bg-rose-900", hero: "text-rose-900", shapeA: "bg-white/50", shapeB: "bg-plum-600/20", sparkle: "bg-white", bar: "bg-rose-900/70", barHi: "bg-rose-900", frame: "bg-plum-700" },
  cream: { bg: "bg-gradient-to-br from-cream via-blush to-rose-200", text: "text-plum-950", eyebrow: "text-plum-800", rule: "bg-gold", hero: "text-plum-700", shapeA: "bg-gold/25", shapeB: "bg-rose-300/30", sparkle: "bg-gold", bar: "bg-plum-700/85", barHi: "bg-plum-700", frame: "bg-plum-700" },
  plum: { bg: "bg-gradient-to-br from-plum-600 via-plum-700 to-plum-900", text: "text-white", eyebrow: "text-white", rule: "bg-gold", hero: "text-gold", shapeA: "bg-rose-300/10", shapeB: "bg-gold/8", sparkle: "bg-gold", bar: "bg-white/70", barHi: "bg-gold", frame: "bg-rose-300" },
  mist: { bg: "bg-gradient-to-br from-mist-100 via-mist-200 to-mist-300", text: "text-mist-950", eyebrow: "text-mist-900", rule: "bg-mist-800", hero: "text-mist-800", shapeA: "bg-white/50", shapeB: "bg-mist-500/15", sparkle: "bg-white", bar: "bg-mist-700", barHi: "bg-mist-900", frame: "bg-mist-700" },
  gilt: { bg: "bg-gradient-to-br from-gold-ink via-brown-deep to-gold-ink", text: "text-cream", eyebrow: "text-gold", rule: "bg-gold", hero: "text-gold", shapeA: "bg-gold/20", shapeB: "bg-rose-400/20", sparkle: "bg-gold", bar: "bg-cream/60", barHi: "bg-gold", frame: "bg-gold" },
  latte: { bg: "bg-gradient-to-br from-beige via-blush to-cream", text: "text-brown-deep", eyebrow: "text-brown-deep", rule: "bg-brown-deep", hero: "text-brown-deep", shapeA: "bg-white/40", shapeB: "bg-brown/20", sparkle: "bg-white", bar: "bg-brown-deep/85", barHi: "bg-brown-deep", frame: "bg-brown-deep" },
  dusk: { bg: "bg-gradient-to-br from-mist-950 via-mist-900 to-mist-800", text: "text-white", eyebrow: "text-gold", rule: "bg-gold", hero: "text-gold", shapeA: "bg-mist-400/20", shapeB: "bg-gold/12", sparkle: "bg-gold", bar: "bg-white/70", barHi: "bg-gold", frame: "bg-mist-300" },
  night: { bg: "bg-gradient-to-br from-plum-900 via-rose-900 to-plum-950", text: "text-white", eyebrow: "text-gold", rule: "bg-gold", hero: "text-gold", shapeA: "bg-rose-400/25", shapeB: "bg-gold/15", sparkle: "bg-gold", bar: "bg-white/70", barHi: "bg-gold", frame: "bg-rose-300" },
};
