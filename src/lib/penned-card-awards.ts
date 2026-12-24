import { titleLines } from "@/lib/penned-share-books";
import type { ShareAwardView } from "@/lib/penned-share";

/**
 * What an award says on the card picture: its name over a few lines, and under it a smaller second line with the member's placement
 * and work, `Finalist · “Whispers of War”` (curly quotes; the placement is free text and never rewritten, either part alone when the
 * other is missing). Plain functions of the text and the room, so how they give way is testable without drawing anything.
 */

/** Text cut to at most `max` characters, ending in an ellipsis when it was cut. */
const ellipsize = (text: string, max: number) => (text.length <= max ? text : `${text.slice(0, Math.max(1, max - 1)).trimEnd()}…`);

/**
 * The second line of an award, at most `perLine` characters, or null when there is nothing to say. When both parts do not fit one
 * line the work goes first and the placement stays (cut with an ellipsis only if it alone is too long); a work alone is cut inside
 * its quotes.
 */
export function awardDetail(placement: string, work: string, perLine: number): string | null {
  const p = placement.trim();
  const w = work.trim();
  const quoted = (text: string) => `“${text}”`;
  if (p && w) {
    const full = `${p} · ${quoted(w)}`;
    return full.length <= perLine ? full : ellipsize(p, perLine);
  }
  if (p) return ellipsize(p, perLine);
  if (w) return quoted(ellipsize(w, Math.max(1, perLine - 2)));
  return null;
}

/** The room an award has: the name's text size, characters per line and most lines, and the second line's size and characters (0 size: none), within `budget` px of height. */
export interface AwardTextStyle {
  size: number;
  perLine: number;
  lines: number;
  detailSize: number;
  detailPerLine: number;
  budget: number;
}

/**
 * The lines to draw for an award: the name cut to its lines, and the second line only when the name's lines and it together fit the
 * height `budget` (a name that needs all its lines leaves no room, so the second line is the first thing to give way).
 */
export function awardText(award: ShareAwardView, style: AwardTextStyle): { name: string[]; detail: string | null } {
  const name = titleLines(award.name, style.perLine, style.lines);
  const detail = style.detailSize > 0 ? awardDetail(award.placement, award.work, style.detailPerLine) : null;
  const height = Math.round(style.size * 1.12) * name.length + Math.round(style.detailSize * 1.3);
  return { name, detail: detail && height <= style.budget ? detail : null };
}
