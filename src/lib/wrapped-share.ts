import { WRAPPED_FIRST_YEAR, type WrappedYear } from "@/lib/wrapped";

/**
 * What a member can put on a shared year-in-review card (docs/product/WRAPPED.md, "Sharing"). The design is that nothing about a
 * member is stored or looked up when a card is shown: the numbers the member ticked travel in the card's own address
 * (`/wrapped/share?y=2026&prickles=142`), and the public page and picture are drawn from that address alone. So there is nothing to
 * leak by holding a link beyond the numbers the member chose, and nothing to take down.
 *
 * Only whole numbers: no names, no titles, no text. Anyone can type an address by hand, so the numbers are clamped and the card
 * never claims to be verified.
 */
export const SHARE_FIELDS = ["prickles", "streak", "hosted", "words", "badges", "finished"] as const;
export type ShareField = (typeof SHARE_FIELDS)[number];

/** What is ticked before the member changes anything. Words and the rest are opt in. */
export const DEFAULT_SHARE_FIELDS: readonly ShareField[] = ["prickles", "streak"];

export const SHARE_FIELD_LABELS: Record<ShareField, { choice: string; one: string; many: string }> = {
  prickles: { choice: "Prickles I joined", one: "prickle", many: "prickles" },
  streak: { choice: "My longest streak", one: "week in a row", many: "weeks in a row" },
  hosted: { choice: "Prickles I hosted", one: "prickle hosted", many: "prickles hosted" },
  words: { choice: "Words I logged", one: "word", many: "words" },
  badges: { choice: "Badges I earned", one: "badge", many: "badges" },
  finished: { choice: "Finish lines I reached", one: "finish line", many: "finish lines" },
};

/** The largest number a card will show: anything above is refused, not trimmed. */
export const MAX_SHARE_NUMBER = 10_000_000;

export interface ShareCard {
  year: number;
  stats: Partial<Record<ShareField, number>>;
}

/** The numbers of a year that could go on a card, for the ones the member has something to show for. */
export function availableShareStats(w: WrappedYear): Partial<Record<ShareField, number>> {
  const stats: Partial<Record<ShareField, number>> = {};
  if (w.prickles) stats.prickles = w.prickles.count;
  if (w.streakWeeks) stats.streak = w.streakWeeks;
  if (w.hosted) stats.hosted = w.hosted;
  if (w.writing) stats.words = w.writing.words;
  if (w.badges) stats.badges = w.badges.length;
  if (w.finished) stats.finished = w.finished.length;
  return stats;
}

/** The card for the fields the member ticked, from the numbers they have; a ticked field they have nothing for is left out. */
export function chosenCard(year: number, available: Partial<Record<ShareField, number>>, chosen: readonly ShareField[]): ShareCard {
  const stats: Partial<Record<ShareField, number>> = {};
  for (const field of SHARE_FIELDS) {
    const value = available[field];
    if (chosen.includes(field) && value !== undefined) stats[field] = value;
  }
  return { year, stats };
}

/** The query string of a card's address, in a fixed order so the same card is always the same address. */
export function buildShareQuery(card: ShareCard): string {
  const params = new URLSearchParams({ y: String(card.year) });
  for (const field of SHARE_FIELDS) {
    const value = card.stats[field];
    if (value !== undefined) params.set(field, String(value));
  }
  return params.toString();
}

type Raw = Record<string, string | string[] | undefined> | URLSearchParams;

const read = (raw: Raw, key: string): string | undefined => {
  if (raw instanceof URLSearchParams) return raw.get(key) ?? undefined;
  const v = raw[key];
  return Array.isArray(v) ? v[0] : v;
};

const wholeNumber = (value: string | undefined): number | null => (value !== undefined && /^\d{1,8}$/.test(value) ? Number(value) : null);

/** The card an address describes, or null when it is not one (no year, no number, or a number that cannot be real). */
export function parseShareQuery(raw: Raw, now: Date = new Date()): ShareCard | null {
  const year = wholeNumber(read(raw, "y"));
  if (year === null || year < WRAPPED_FIRST_YEAR || year > now.getUTCFullYear() + 1) return null;
  const stats: Partial<Record<ShareField, number>> = {};
  for (const field of SHARE_FIELDS) {
    const text = read(raw, field);
    if (text === undefined) continue;
    const value = wholeNumber(text);
    if (value === null || value < 1 || value > MAX_SHARE_NUMBER) return null;
    stats[field] = value;
  }
  return Object.keys(stats).length === 0 ? null : { year, stats };
}

/** The numbers as the card prints them, in a fixed order: `{ value: "142", label: "prickles" }`. */
export function shareLines(card: ShareCard): { value: string; label: string }[] {
  const lines: { value: string; label: string }[] = [];
  for (const field of SHARE_FIELDS) {
    const n = card.stats[field];
    if (n === undefined) continue;
    const label = SHARE_FIELD_LABELS[field];
    lines.push({ value: n.toLocaleString("en-US"), label: n === 1 ? label.one : label.many });
  }
  return lines;
}

/** The words that go with the link when a card is shared. */
export function shareText(card: ShareCard): string {
  const parts = shareLines(card).map((l) => `${l.value} ${l.label}`);
  const list = parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}` : parts[0];
  return `My ${card.year} at Quill & Cup: ${list}.`;
}

/** Where a card lives, on this site: the public page, and the picture drawn from the same address. */
export const sharePagePath = (card: ShareCard) => `/wrapped/share?${buildShareQuery(card)}`;
export const shareImagePath = (card: ShareCard) => `/api/wrapped/card?${buildShareQuery(card)}`;
