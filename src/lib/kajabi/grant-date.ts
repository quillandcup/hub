/**
 * Reads the day an offer was granted from the text of a Kajabi contact's Products tab
 * (https://app.kajabi.com/admin/contacts/<contact id>, tab "Products"), which lists a line per product like
 * "The Ready Writer on October 31, 2026" (docs/product/COURSES.md, "Access from held offers"). Pure: the capture script
 * (`scripts/kajabi-course-content.ts --grant-dates`) reads the page text and hands it here.
 *
 * Never guesses: a product that is not listed is `not_found`, and one listed with different days is `ambiguous`; the
 * script reports those and writes nothing for them.
 */

const MONTHS: Record<string, number> = {
  january: 1, jan: 1,
  february: 2, feb: 2,
  march: 3, mar: 3,
  april: 4, apr: 4,
  may: 5,
  june: 6, jun: 6,
  july: 7, jul: 7,
  august: 8, aug: 8,
  september: 9, sept: 9, sep: 9,
  october: 10, oct: 10,
  november: 11, nov: 11,
  december: 12, dec: 12,
};

export type GrantDateRead =
  | { kind: "found"; date: string }
  | { kind: "not_found" }
  /** The product is listed more than once with different days. */
  | { kind: "ambiguous"; dates: string[] };

/** A product or course title compared case and spacing tolerant: curly quotes straightened, runs of spaces (non-breaking too) one, edge punctuation dropped. */
export function normalizeTitle(value: string): string {
  return value
    .normalize("NFKC")
    .replace(/[‘’ʼ]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "")
    .toLowerCase();
}

/** `YYYY-MM-DD` for a real calendar date, else null. */
export function isoDate(year: number, month: number, day: number): string | null {
  const d = new Date(Date.UTC(year, month - 1, day));
  if (d.getUTCFullYear() !== year || d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) return null;
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

const MONTH_NAMES = Object.keys(MONTHS).sort((a, b) => b.length - a.length).join("|");
// " on October 31, 2026" (also "Oct. 31 2026", "October 31st, 2026"), the last " on " of the line before the date.
const ON_DATE = new RegExp(`\\s+on\\s+(${MONTH_NAMES})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(\\d{4})(?![\\d])`, "iu");

/** Parses "October 31, 2026" style text (the part after "on") to `YYYY-MM-DD`, or null. */
export function parseKajabiDate(text: string): string | null {
  const m = new RegExp(`^\\s*(${MONTH_NAMES})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(\\d{4})\\s*$`, "iu").exec(text);
  return m ? isoDate(Number(m[3]), MONTHS[m[1].toLowerCase()], Number(m[2])) : null;
}

export interface DatedEntry {
  /** The product name before " on <date>", normalised (`normalizeTitle`). */
  title: string;
  /** `YYYY-MM-DD`, or null when the words look like a date but are not a real day. */
  date: string | null;
}

const ON_DATE_ALL = new RegExp(ON_DATE.source, "giu");
const LEADING_EDIT = /^(?:\s*edit\b)+/i;

/**
 * Every "<product> on <Month D, YYYY>" in the page text, in order. The text is read per line (tabs and non-breaking spaces
 * are spaces); one line may hold several (a wrapper element repeats its child's text, or the list is flattened), so the
 * product is what stands between the previous date (or the line start) and this one, without the "edit" control's label.
 */
export function datedEntries(pageText: string): DatedEntry[] {
  const out: DatedEntry[] = [];
  for (const line of pageText.split(/\r?\n/)) {
    let from = 0;
    for (const m of line.matchAll(ON_DATE_ALL)) {
      const before = line.slice(from, m.index).replace(LEADING_EDIT, "");
      from = m.index + m[0].length;
      out.push({ title: normalizeTitle(before), date: isoDate(Number(m[3]), MONTHS[m[1].toLowerCase()], Number(m[2])) });
    }
  }
  return out;
}

/**
 * The day the product `title` was granted, read from the Products tab's text. An entry counts when what stands before
 * " on <Month D, YYYY>" is the title (case, spacing and edge punctuation aside; a longer name that merely ends with it
 * is another product). The same day listed twice (a wrapper and its child) is one answer; different days are `ambiguous`.
 */
export function readGrantDate(pageText: string, title: string): GrantDateRead {
  const wanted = normalizeTitle(title);
  if (wanted === "") return { kind: "not_found" };
  const dates = new Set<string>();
  for (const e of datedEntries(pageText)) if (e.title === wanted && e.date) dates.add(e.date);
  if (dates.size === 0) return { kind: "not_found" };
  if (dates.size === 1) return { kind: "found", date: [...dates][0] };
  return { kind: "ambiguous", dates: [...dates].sort() };
}

/** What a page's text holds, as counts only (no product names): why a title was not found. */
export interface ProductsTextCounts {
  /** "<product> on <Month D, YYYY>" entries, repeats included. */
  datedLines: number;
  distinctTitles: number;
  titleFound: boolean;
  textLength: number;
}

export function countProductsText(pageText: string, title: string): ProductsTextCounts {
  const entries = datedEntries(pageText);
  const wanted = normalizeTitle(title);
  return {
    datedLines: entries.length,
    distinctTitles: new Set(entries.map((e) => e.title)).size,
    titleFound: wanted !== "" && entries.some((e) => e.title === wanted),
    textLength: pageText.length,
  };
}
