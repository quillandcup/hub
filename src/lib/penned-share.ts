import { bigThingsCounts, type PennedYear } from "@/lib/penned";

/**
 * What a member can put on a shared year-in-review card (docs/product/PENNED.md, "Sharing"). Nothing about a member is stored: the
 * numbers and up to 3 book ids the member ticked travel in the card's own address, as one short signed token
 * (`/penned/share?c=...`, `src/lib/penned-share-token.ts`), and only the Hub can issue one. When the link is opened, the public
 * page and picture are drawn from that token plus a lookup of the titles and covers of the chosen books, and only for books that are
 * public on the Bookshelf at that moment (`src/lib/penned-share-books.ts`). So holding a link shows no more than the numbers the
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
  badges: { choice: "Retreats, programs and courses", one: "retreat", many: "retreats" },
  finished: { choice: "Finish lines I reached", one: "finish line", many: "finish lines" },
};

/** The largest number a card will show: anything above is refused, not trimmed. For `badges` it is the packed value (below), so a count up to a quarter of it. */
export const MAX_SHARE_NUMBER = 10_000_000;

/**
 * What the `badges` number is made of. The tile counts only the big things of the year: retreats, programs and courses (the retreats
 * slide's own list). General badges are never counted: they are an inside motivator, not a brag without context. The card has no field
 * for the sort (every field doubles the table of signed cards), so the signed value is `count * 8 + mask`, the mask having a bit for
 * each sort in the count: 1 retreats, 2 programs, 4 courses. The field is still named `badges` (its bit in the token is fixed).
 */
export const BIG_THING_RETREATS = 1;
export const BIG_THING_PROGRAMS = 2;
export const BIG_THING_COURSES = 4;
const BADGE_MASKS = 8;

const popcount = (mask: number) => (mask & 1) + ((mask >> 1) & 1) + ((mask >> 2) & 1);
const joinWords = (parts: readonly string[]) => (parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}` : (parts[0] ?? ""));

/** The words for a mask: the tick ("Retreats and courses I joined", "Courses I took" alone), the singular for one (only possible with a single sort) and the plural. A program or a course is a yes, never a completion. */
export function bigThingsWords(mask: number): { choice: string; one: string; many: string } {
  const sorts = [
    mask & BIG_THING_RETREATS ? { one: "retreat", many: "retreats" } : null,
    mask & BIG_THING_PROGRAMS ? { one: "program", many: "programs" } : null,
    mask & BIG_THING_COURSES ? { one: "course", many: "courses" } : null,
  ].filter((x): x is { one: string; many: string } => x !== null);
  const many = joinWords(sorts.map((x) => x.many));
  const verb = mask === BIG_THING_COURSES ? "took" : "joined";
  return { choice: `${many.charAt(0).toUpperCase()}${many.slice(1)} I ${verb}`, one: sorts[0]?.one ?? "", many };
}

/** The packed `badges` value for a count and a mask of the sorts in it. */
export const packBadges = (count: number, mask: number): number => count * BADGE_MASKS + mask;

/** The count and mask inside a packed value, or null when `packBadges` could not have made it (no sort, a count of 0, or fewer than one per sort). */
export function unpackBadges(value: number): { count: number; mask: number } | null {
  if (!Number.isInteger(value) || value < BADGE_MASKS) return null;
  const count = Math.floor(value / BADGE_MASKS);
  const mask = value % BADGE_MASKS;
  if (mask === 0 || count < popcount(mask)) return null;
  return { count, mask };
}

/** The count a field shows and the words that go with it: for `badges` the unpacked count and its kind's words, for the others the number as it is. */
export function shareFieldDisplay(field: ShareField, value: number): { count: number; choice: string; one: string; many: string } {
  if (field === "badges") {
    const unpacked = unpackBadges(value);
    if (unpacked) return { count: unpacked.count, ...bigThingsWords(unpacked.mask) };
  }
  return { count: value, ...SHARE_FIELD_LABELS[field] };
}

/** Most books on a card, and most books the member is offered a tick for (every choice of up to 3 of them is signed ahead). */
export const MAX_SHARE_BOOKS = 3;
export const MAX_OFFERED_BOOKS = 6;

/**
 * Most awards on a card. They are not ticked one by one: every card the member shares carries the awards of the year that are public
 * (up to this many, latest first), so the table of signed cards does not grow, and the member decides by each award's visibility.
 */
export const MAX_SHARE_AWARDS = 3;

/** One of the member's own awards of the year, for the share step (the member's own page only): it goes on a card only when `isPublic`. */
export interface ShareAward {
  id: string;
  name: string;
  isPublic: boolean;
}

/** A public award as the card picture draws it: the name, then the member's placement ("Finalist") and work, each empty when missing. */
export interface ShareAwardView {
  name: string;
  placement: string;
  work: string;
}

/** The awards a card carries: the public ones, in the order given (latest first), the first `MAX_SHARE_AWARDS`. */
export const publicShareAwards = (awards: readonly ShareAward[]): ShareAward[] => awards.filter((a) => a.isPublic).slice(0, MAX_SHARE_AWARDS);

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
  /** The `member_awards` ids of the year's public awards (up to 3, signed with the rest). Not names: they are looked up when the card is drawn. */
  awardIds?: readonly string[];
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

/**
 * The packed `badges` number of a year (null when there is no retreat, program or course): their count and which sorts are in it.
 * General badges are never counted.
 */
export function badgesStat(w: PennedYear): number | null {
  const { retreats, programs, courses } = bigThingsCounts(w);
  const count = retreats + programs + courses;
  if (count === 0) return null;
  return packBadges(count, (retreats ? BIG_THING_RETREATS : 0) | (programs ? BIG_THING_PROGRAMS : 0) | (courses ? BIG_THING_COURSES : 0));
}

/** The numbers of a year that could go on a card, for the ones the member has something to show for. */
export function availableShareStats(w: PennedYear): Partial<Record<ShareField, number>> {
  const stats: Partial<Record<ShareField, number>> = {};
  if (w.prickles) stats.prickles = w.prickles.count;
  if (w.streakWeeks) stats.streak = w.streakWeeks;
  if (w.hosted) stats.hosted = w.hosted;
  if (w.writing) stats.words = w.writing.words;
  const badges = badgesStat(w);
  if (badges !== null) stats.badges = badges;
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

/** The query parameter that carries a card's signed token (`src/lib/penned-share-token.ts`). */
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
    const { count, one, many } = shareFieldDisplay(field, n);
    lines.push({ value: count.toLocaleString("en-US"), label: count === 1 ? one : many });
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
 * drawn, `src/lib/penned-share-books.ts`) and `awards` the public award names (`src/lib/penned-share-awards.ts`); with none the text is
 * the numbers alone, as before. Plain text, never markup.
 */
export function shareText(card: ShareCard, titles: readonly string[] = [], awards: readonly string[] = []): string {
  const numbers = joinList(shareLines(card).map((l) => `${l.value} ${l.label}`));
  const prizes = awards.length > 0 ? `${awards.length === 1 ? "My award" : "My awards"}: ${joinList(awards.map((t) => clipTitle(t)))}.` : "";
  const books = titles.length > 0 ? `${titles.length === 1 ? "My book" : "My books"}: ${joinList(titles.map((t) => clipTitle(t)))}.` : "";
  const head = `My ${card.year} at Quill & Cup`;
  const rest = [prizes, books].filter(Boolean).join(" ");
  if (numbers && rest) return `${head}: ${numbers}. ${rest}`;
  return numbers ? `${head}: ${numbers}.` : rest ? `${head}. ${rest}` : `${head}.`;
}

/** Where a card lives, on this site: the public page, and the picture drawn from the same token. No token is the generic card. */
export const sharePagePath = (token?: string) => (token ? `/penned/share?${SHARE_TOKEN_PARAM}=${token}` : "/penned/share");
export const shareImagePath = (token?: string) => (token ? `/api/penned/card?${SHARE_TOKEN_PARAM}=${token}` : "/api/penned/card");

/** What the page and the link preview call a card: the member's name with the year, or just the year when it carries no name. */
export function shareTitle(card: ShareCard): string {
  return card.name ? `${card.name}'s ${card.year} at Quill & Cup` : `My ${card.year} at Quill & Cup`;
}

/** A streak this long (in weeks) is the brag; a shorter one gives way to the prickles joined when there are enough of them. */
const LONG_STREAK_WEEKS = 10;
const MIN_BRAG_PRICKLES = 10;

/** The hashtag every shared year carries, one for all years so the posts gather in one place. */
export const SHARE_HASHTAG = "#QuillAndCupPenned";

/**
 * The message that goes with a shared card, in the Quill & Cup voice: it brags on the member's behalf (their public books, then what they won, which are their
 * public awards, else their
 * streak or prickles, whichever ticked number is the more impressive; the rest of the numbers are in the picture), then invites their friends. Quill & Cup is not the hero, so it is
 * named only by the hashtag. `plain` leaves the emoji out, for the networks whose share address garbles it (Threads showed
 * replacement characters).
 */
export function shareMessageText(card: ShareCard, titles: readonly string[] = [], plain = false, awards: readonly string[] = []): string {
  const named = joinList(titles.map((t) => clipTitle(t)));
  const book = titles.length === 1 ? `my book, ${named}, is out in the world` : titles.length > 1 ? `my books, ${named}, are out in the world` : "";
  const won = awards.length > 0 ? `I won ${joinList(awards.map((a) => `the ${clipTitle(a)}`))}` : "";
  const party = plain ? "" : " \u{1F389}";
  let brag: string;
  if (won && book) brag = `${book.charAt(0).toUpperCase()}${book.slice(1)}, and ${won}!${party}`;
  else if (won || book) brag = `${won ? won : book.charAt(0).toUpperCase() + book.slice(1)}!${party}`;
  else {
    // Without an award or a book, the numbers speak: the streak when it is a long one, else the prickles joined, whichever the member
    // has ticked and the more impressive.
    const { streak, prickles } = card.stats;
    let lead = `I spent ${card.year} writing alongside people who cheer for each other`;
    if (streak !== undefined && streak >= LONG_STREAK_WEEKS) lead = `I showed up for my writing ${streak} weeks in a row this year`;
    else if (prickles !== undefined && prickles >= MIN_BRAG_PRICKLES) lead = `I showed up to write with my people ${prickles.toLocaleString("en-US")} times this year`;
    else if (streak !== undefined && streak >= 2) lead = `I showed up for my writing ${streak} weeks in a row this year`;
    brag = `${lead}!${party}`;
  }
  return `${brag} Been meaning to write? Come write with us. ${SHARE_HASHTAG}`;
}

/** The path of the picture made for Instagram: a 3:4 portrait drawn for its grid and composer, not the wide card cropped. */
export const shareInstagramImagePath = (token?: string) => `${shareImagePath(token)}${token ? "&" : "?"}shape=portrait`;
