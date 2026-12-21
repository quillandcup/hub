import { describe, expect, it } from "vitest";
import tailwind from "@/config/tailwind";
import { THEMES } from "@/app/(member)/wrapped/wrapped-themes";
import type { SlideTone } from "@/lib/wrapped";

type Rgb = [number, number, number];

const palette = (tailwind.theme?.extend?.colors ?? {}) as Record<string, string | Record<string | number, string>>;

/** A Tailwind color name ("plum-950", "gold-ink", "white", "[#5e3822]") as RGB. */
function color(name: string): Rgb {
  const hex = name.startsWith("[") ? name.slice(1, -1) : name === "white" ? "#ffffff" : lookup(name);
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function lookup(name: string): string {
  const [head, ...rest] = name.split("-");
  const entry = palette[head];
  if (typeof entry === "string") return entry;
  const key = rest.join("-") || "DEFAULT";
  const found = entry?.[key];
  if (!found) throw new Error(`No color ${name}`);
  return found;
}

/** The color named by a class like `text-plum-950`, `from-gold`, `bg-white/50` (and its opacity, 1 if none). */
function parse(cls: string, prefix: string): { rgb: Rgb; alpha: number } {
  const body = cls.slice(prefix.length);
  const [name, pct] = body.split("/");
  return { rgb: color(name), alpha: pct ? Number(pct) / 100 : 1 };
}
const classOf = (classes: string, prefix: string) => {
  const found = classes.split(/\s+/).find((c) => c.startsWith(prefix));
  if (!found) throw new Error(`No ${prefix} in ${classes}`);
  return found;
};

const blend = (over: Rgb, under: Rgb, alpha: number): Rgb => over.map((c, i) => Math.round(c * alpha + under[i] * (1 - alpha))) as Rgb;
const luminance = ([r, g, b]: Rgb) => {
  const [lr, lg, lb] = [r, g, b].map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * lr + 0.7152 * lg + 0.0722 * lb;
};
const contrast = (a: Rgb, b: Rgb) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

/** Every background a word can sit on: each stop of the gradient, bare and under each big shape. */
function backgrounds(tone: SlideTone): Rgb[] {
  const t = THEMES[tone];
  const stops = ["from-", "via-", "to-"].map((p) => color(classOf(t.bg, p).slice(p.length)));
  const shapes = [t.shapeA, t.shapeB].map((c) => parse(c, "bg-"));
  return stops.flatMap((stop) => [stop, ...shapes.map((s) => blend(s.rgb, stop, s.alpha))]);
}

describe("the Wrapped themes", () => {
  const tones = Object.keys(THEMES) as SlideTone[];

  it.each(tones)("%s: body text and the line above the headline are at least 4.5:1 on every part of the card", (tone) => {
    const t = THEMES[tone];
    for (const bg of backgrounds(tone)) {
      expect(contrast(parse(t.text, "text-").rgb, bg), `${tone} text on ${bg}`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(parse(t.eyebrow, "text-").rgb, bg), `${tone} eyebrow on ${bg}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it.each(tones)("%s: the big figure is at least 3:1 on every part of the card", (tone) => {
    const hero = parse(THEMES[tone].hero, "text-").rgb;
    for (const bg of backgrounds(tone)) expect(contrast(hero, bg), `${tone} hero on ${bg}`).toBeGreaterThanOrEqual(3);
  });

  it.each(tones)("%s: the highlighted chart mark stands out from the others and from the card", (tone) => {
    const t = THEMES[tone];
    const hi = parse(t.barHi, "bg-").rgb;
    const bar = parse(t.bar, "bg-");
    for (const bg of backgrounds(tone)) {
      expect(contrast(hi, bg), `${tone} highlight on ${bg}`).toBeGreaterThanOrEqual(3);
      expect(contrast(blend(bar.rgb, bg, bar.alpha), bg), `${tone} bar on ${bg}`).toBeGreaterThanOrEqual(3);
    }
  });

  it("has a theme for every tone a slide can ask for, and no two share a gradient", () => {
    expect(tones.sort()).toEqual(["berry", "cream", "dusk", "espresso", "gilt", "gold", "latte", "mist", "night", "plum", "rose", "sage"]);
    expect(new Set(tones.map((t) => THEMES[t].bg)).size).toBe(tones.length);
  });
});
