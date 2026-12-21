import { badgesEarnedCount, type WrappedYear } from "@/lib/wrapped";

/**
 * What a member can put on a shared year-in-review card (docs/product/WRAPPED.md, "Sharing"). Nothing about a member is stored: the
 * numbers and up to 3 book ids the member ticked travel in the card's own address, as one short signed token
 * (`/wrapped/share?c=...`, `src/lib/wrapped-share-token.ts`), and only the Hub can issue one. When the link is opened, the public
 * page and picture are drawn from that token plus a lookup of the titles and covers of the chosen books, and only for books that are
 * public on the Bookshelf at that moment (`src/lib/wrapped-share-books.ts`). So holding a link shows no more than the numbers the
 * member chose and the public face of the books they chose.
 *
 * Whole numbers, and up to 3 book ids (never a title or a cover in the link). No names, no other text.
 */
export const SHARE_FIELDS = ["prickles", "streak", "hosted", "words", "badges", "finished"] as const;
export type ShareField = (typeof SHARE_FIELDS)[number];

/**
 * What is ticked before the member changes anything: everything they have, so the card shows the year off, the words they logged
 * included (it is real progress, and they can untick it). The ticks only decide what the preview shows: nothing leaves the Hub
 * until the member presses a share button.
 */
export const DEFAULT_SHARE_FIELDS: readonly ShareField[] = ["prickles", "streak", "hosted", "words", "badges", "finished"];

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

/** Most books on a card, and most books the member is offered a tick for (every choice of up to 3 of them is signed ahead). */
export const MAX_SHARE_BOOKS = 3;
export const MAX_OFFERED_BOOKS = 6;

/** One of the member's own books of the year, for the share step (the member's own page only): a tick is offered only when `isPublic`. */
export interface ShareBook {
  id: string;
  title: string;
  isPublic: boolean;
}

export interface ShareCard {
  year: number;
  stats: Partial<Record<ShareField, number>>;
  /** The `book_` ids the member ticked (up to 3, signed with the numbers). Not titles. */
  bookIds?: readonly string[];
  /** The member's name as the card's page and link title show it ("Ada Example's 2026"), signed with the numbers. */
  name?: string;
}

/** Longest name a card carries, in bytes of UTF-8. */
export const MAX_SHARE_NAME_BYTES = 40;

/** A name as a card carries it: whitespace made single, control characters dropped, cut to fit at a whole character. Empty when nothing is left. */
export function cleanShareName(name: string | null | undefined): string {
  let out = (name ?? "").replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, " ").replace(/\s+/g, " ").trim();
  while (new TextEncoder().encode(out).length > MAX_SHARE_NAME_BYTES) out = Array.from(out).slice(0, -1).join("").trimEnd();
  return out;
}

/** The numbers of a year that could go on a card, for the ones the member has something to show for. */
export function availableShareStats(w: WrappedYear): Partial<Record<ShareField, number>> {
  const stats: Partial<Record<ShareField, number>> = {};
  if (w.prickles) stats.prickles = w.prickles.count;
  if (w.streakWeeks) stats.streak = w.streakWeeks;
  if (w.hosted) stats.hosted = w.hosted;
  if (w.writing) stats.words = w.writing.words;
  const badges = badgesEarnedCount(w);
  if (badges > 0) stats.badges = badges;
  if (w.finished) stats.finished = w.finished.length;
  return stats;
}

/** The card for the fields the member ticked, from the numbers they have; a ticked field they have nothing for is left out. */
export function chosenCard(year: number, available: Partial<Record<ShareField, number>>, chosen: readonly ShareField[], name?: string): ShareCard {
  const stats: Partial<Record<ShareField, number>> = {};
  for (const field of SHARE_FIELDS) {
    const value = available[field];
    if (chosen.includes(field) && value !== undefined) stats[field] = value;
  }
  return name ? { year, stats, name } : { year, stats };
}

/** The query parameter that carries a card's signed token (`src/lib/wrapped-share-token.ts`). */
export const SHARE_TOKEN_PARAM = "c";

/** The key of a set of ticked fields in the table of ready-signed cards: the fields in their fixed order, joined by commas. */
export const shareFieldsKey = (fields: readonly ShareField[]): string => SHARE_FIELDS.filter((f) => fields.includes(f)).join(",");

/** The key of a ticked set of fields and books in the table of ready-signed cards: the fields key, then `|` and the ids when any. */
export const shareCardKey = (fields: readonly ShareField[], bookIds: readonly string[] = []): string =>
  bookIds.length > 0 ? `${shareFieldsKey(fields)}|${bookIds.join(",")}` : shareFieldsKey(fields);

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

const joinList = (parts: readonly string[]) => (parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}` : (parts[0] ?? ""));

/** A title as plain words for a line of text: whitespace made single, a very long one cut with an ellipsis. */
export function clipTitle(title: string, max = 60): string {
  const one = title.replace(/\s+/g, " ").trim();
  return one.length > max ? `${one.slice(0, max - 1).trimEnd()}…` : one;
}

/**
 * The words that go with the link when a card is shared. `titles` are the public book titles the card shows (looked up when it is
 * drawn, `src/lib/wrapped-share-books.ts`); with none the text is the numbers alone, as before. Plain text, never markup.
 */
export function shareText(card: ShareCard, titles: readonly string[] = []): string {
  const numbers = joinList(shareLines(card).map((l) => `${l.value} ${l.label}`));
  const books = titles.length > 0 ? `${titles.length === 1 ? "My book" : "My books"}: ${joinList(titles.map((t) => clipTitle(t)))}.` : "";
  const head = `My ${card.year} at Quill & Cup`;
  if (numbers && books) return `${head}: ${numbers}. ${books}`;
  return numbers ? `${head}: ${numbers}.` : books ? `${head}. ${books}` : `${head}.`;
}

/** Where a card lives, on this site: the public page, and the picture drawn from the same token. No token is the generic card. */
export const sharePagePath = (token?: string) => (token ? `/wrapped/share?${SHARE_TOKEN_PARAM}=${token}` : "/wrapped/share");
export const shareImagePath = (token?: string) => (token ? `/api/wrapped/card?${SHARE_TOKEN_PARAM}=${token}` : "/api/wrapped/card");

/** What the page and the link preview call a card: the member's name with the year, or just the year when it carries no name. */
export function shareTitle(card: ShareCard): string {
  return card.name ? `${card.name}'s ${card.year} at Quill & Cup` : `My ${card.year} at Quill & Cup`;
}

/** A streak this long (in weeks) is the brag; a shorter one gives way to the prickles joined when there are enough of them. */
const LONG_STREAK_WEEKS = 10;
const MIN_BRAG_PRICKLES = 10;

/** The hashtag every shared year carries, one for all years so the posts gather in one place. */
export const SHARE_HASHTAG = "#QuillAndCupWrapped";

/**
 * The message that goes with a shared card, in the Quill & Cup voice: it brags on the member's behalf (their public books, else their
 * streak or prickles, whichever ticked number is the more impressive; the rest of the numbers are in the picture), then invites their friends. Quill & Cup is not the hero, so it is
 * named only by the hashtag. `plain` leaves the emoji out, for the networks whose share address garbles it (Threads showed
 * replacement characters).
 */
export function shareMessageText(card: ShareCard, titles: readonly string[] = [], plain = false): string {
  const named = joinList(titles.map((t) => clipTitle(t)));
  const brags: string[] = [];
  if (titles.length === 1) brags.push(`my book, ${named}, is out in the world`);
  else if (titles.length > 1) brags.push(`my books, ${named}, are out in the world`);
  // A book is the proudest thing, and carries the post alone. Without one, the numbers speak: the streak when it is a long one,
  // else the prickles joined, whichever the member has ticked and the more impressive.
  if (brags.length === 0) {
    const { streak, prickles } = card.stats;
    if (streak !== undefined && streak >= LONG_STREAK_WEEKS) brags.push(`I showed up for my writing ${streak} weeks in a row this year`);
    else if (prickles !== undefined && prickles >= MIN_BRAG_PRICKLES) brags.push(`I showed up to write with my people ${prickles.toLocaleString("en-US")} times this year`);
    else if (streak !== undefined && streak >= 2) brags.push(`I showed up for my writing ${streak} weeks in a row this year`);
  }
  const lead = brags.length > 0 ? joinList(brags) : `I spent ${card.year} writing alongside people who cheer for each other`;
  const sentence = `${lead.charAt(0).toUpperCase()}${lead.slice(1)}!`;
  return `${sentence}${plain ? "" : " \u{1F389}"} Been meaning to write? Come write with us. ${SHARE_HASHTAG}`;
}

/** The path of the picture made for Instagram: square, so its crop shows all of the card. */
export const shareSquareImagePath = (token?: string) => `${shareImagePath(token)}${token ? "&" : "?"}shape=square`;
