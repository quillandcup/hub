/**
 * The invented progress the showcase seed logs: a long run of daily words for the showcase member and a few entries for
 * everyone else. Pure and deterministic (no clock, no database), so the numbers are tested and a reseed repeats them.
 */
import { hash01 } from "./attendance";

/**
 * A number from 0 to 1 for a key. `hash01` alone gives neighbouring keys ("day|27", "day|28") neighbouring numbers, which
 * shows as a smooth curve in a list of daily words; hashing its own result first scatters them.
 */
export function scatter(key: string): number {
  return hash01(`${hash01(key).toFixed(12)}|${key}`);
}

/** The showcase member's progress: words per day over the last ten weeks, most days, with rests (deterministic). */
export function showcaseProgress(days = 70): { daysAgo: number; amount: number }[] {
  const out: { daysAgo: number; amount: number }[] = [];
  for (let daysAgo = days; daysAgo >= 1; daysAgo--) {
    if (scatter(`showcase-words|${daysAgo}`) < 0.28) continue; // a rest day
    out.push({ daysAgo, amount: 250 + Math.round(scatter(`showcase-amount|${daysAgo}`) * 1000) });
  }
  return out;
}

/** Words logged up to and including the day `daysAgo` days back (what a goal that ended then counted). */
export function wordsThrough(progress: { daysAgo: number; amount: number }[], daysAgo: number): number {
  return progress.filter((p) => p.daysAgo >= daysAgo).reduce((sum, p) => sum + p.amount, 0);
}

/** Round a goal to something a person would set: the nearest 1,000 at or below (down) or above (up) the number. */
export function roundGoal(words: number, direction: "down" | "up"): number {
  return (direction === "down" ? Math.floor(words / 1000) : Math.ceil(words / 1000)) * 1000;
}

/** Progress entries for the other members: a few each over the last thirty days. */
export function otherProgress(key: string, entries = 8): { daysAgo: number; amount: number }[] {
  return Array.from({ length: entries }, (_, i) => ({
    daysAgo: 1 + Math.floor(scatter(`${key}|day|${i}`) * 29),
    amount: 200 + Math.round(scatter(`${key}|amt|${i}`) * 1100),
  }));
}

