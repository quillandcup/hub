import { ORG_TIMEZONE } from "@/lib/config";
import { etDate, etDow, etHour } from "@/lib/community-stats";
import type { MilestoneKind } from "@/lib/finishers";
import { zonedTimeToUtc } from "@/lib/prickle-schedules";
import { computeStreaks } from "@/lib/streaks";

/**
 * The year in review ("Wrapped", docs/product/WRAPPED.md): one member's year, worked out from what the Hub already holds. Pure: the
 * repositories are read in `src/lib/wrapped-data.ts`, so every rule here is tested without a database.
 *
 * The year is the Eastern calendar year (`ORG_TIMEZONE`), never the server's: a prickle joined at 11:48 pm on 31 December is last
 * year's, and one at 12:10 am on 1 January is this year's. A section with nothing to say is left out rather than shown as zero,
 * and a member with nothing at all gets one warm slide instead.
 */

/** The first year of the Hub's attendance data; there is no Wrapped for an earlier one. */
export const WRAPPED_FIRST_YEAR = 2026;

/** The least prickles for "your favorite day and time" to mean something. */
export const MIN_PRICKLES_FOR_RHYTHM = 3;
/** The least weeks in a row worth a slide of their own. */
export const MIN_STREAK_WEEKS = 2;

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;

export type WrappedAttendance = {
  prickleId: string;
  joinTime: string;
  /** When the prickle started; null if it is hidden from the member (the join time stands in). */
  prickleStartTime: string | null;
  typeName: string | null;
};

export type WrappedEntry = { project_id: string; entry_date: string; measure: string; mode: string; amount: number };

export type WrappedBadge = { name: string; firstAwardedAt: string | null; lastAwardedAt: string | null };

export type WrappedMilestone = { kind: MilestoneKind; status: string; achievedOn: string | null };

export type WrappedAward = { award_name: string; award_date: string };

export interface WrappedInput {
  year: number;
  /** Today. A year still running counts up to here, and tenure is measured to here. */
  now: Date;
  /** The member's own first day, a date (YYYY-MM-DD) or an instant. */
  firstJoinedAt: string | null;
  attendance: readonly WrappedAttendance[];
  /** Prickles this member was the assigned host of that started in the year. */
  hostedPrickleIds: readonly string[];
  entries: readonly WrappedEntry[];
  projectTitles: ReadonlyMap<string, string>;
  badges: readonly WrappedBadge[];
  milestones: readonly WrappedMilestone[];
  awards: readonly WrappedAward[];
}

export interface WrappedPrickles {
  /** Distinct prickles, never attendance rows (a leave and rejoin is one prickle). */
  count: number;
  /** Distinct Eastern days with at least one prickle. */
  days: number;
}

export interface WrappedRhythm {
  weekday: (typeof WEEKDAYS)[number];
  /** 0 to 23, Eastern. */
  hour: number;
}

export interface WrappedWriting {
  words: number;
  days: number;
  projects: number;
  /** The title of the project that got the most words, when that is known. The member's own page only. */
  topProject: string | null;
}

export interface WrappedTenure {
  /** First joined in this year. */
  joinedThisYear: boolean;
  /** Whole years as of the end of the year (or today, for a year still running). */
  years: number;
  /** Whole months as of the same day, used under a year. */
  months: number;
  /** The month and year they first joined, e.g. "March 2024". */
  since: string;
}

export interface WrappedYear {
  year: number;
  prickles: WrappedPrickles | null;
  rhythm: WrappedRhythm | null;
  /** The longest run of weeks in a row with a prickle, within the year. */
  streakWeeks: number | null;
  hosted: number | null;
  writing: WrappedWriting | null;
  finished: MilestoneKind[] | null;
  badges: string[] | null;
  awards: string[] | null;
  tenure: WrappedTenure | null;
}

/** The instants the Eastern calendar year starts (inclusive) and ends (exclusive). */
export function yearBounds(year: number, timeZone: string = ORG_TIMEZONE): { start: Date; end: Date } {
  return { start: zonedTimeToUtc(`${year}-01-01`, "00:00", timeZone), end: zonedTimeToUtc(`${year + 1}-01-01`, "00:00", timeZone) };
}

/** The years a member can open: the first year of the data up to the current Eastern year. */
export function wrappedYears(now: Date): number[] {
  const current = Number(etDate(now.toISOString()).slice(0, 4));
  const years: number[] = [];
  for (let y = WRAPPED_FIRST_YEAR; y <= current; y++) years.push(y);
  return years;
}

/**
 * The year to open when the member does not choose one: the year just ending (July to December), or the one that just ended
 * (January to June), but never before the first year the Hub has data for.
 */
export function defaultWrappedYear(now: Date): number {
  const [year, month] = etDate(now.toISOString()).split("-").map(Number);
  return Math.max(WRAPPED_FIRST_YEAR, month <= 6 ? year - 1 : year);
}

const inYear = (iso: string, start: Date, end: Date) => {
  const t = Date.parse(iso);
  return t >= start.getTime() && t < end.getTime();
};

/** The most common value, the earliest in `order` on a tie (so the answer never depends on the data's order). */
function mostCommon<T>(values: readonly T[], order: readonly T[]): T | null {
  if (values.length === 0) return null;
  const counts = new Map<T, number>();
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1);
  let best: T | null = null;
  for (const candidate of order) {
    const n = counts.get(candidate) ?? 0;
    if (n > 0 && (best === null || n > (counts.get(best) ?? 0))) best = candidate;
  }
  return best;
}

function computePrickles(input: WrappedInput, start: Date, end: Date): { prickles: WrappedPrickles | null; rhythm: WrappedRhythm | null; streakWeeks: number | null; attended: Set<string> } {
  const rows = input.attendance.filter((a) => inYear(a.joinTime, start, end));
  const attended = new Set(rows.map((a) => a.prickleId));
  if (attended.size === 0) return { prickles: null, rhythm: null, streakWeeks: null, attended };

  // One entry per prickle, from its earliest join, so leaving and rejoining counts once.
  const firstJoin = new Map<string, WrappedAttendance>();
  for (const a of rows) {
    const seen = firstJoin.get(a.prickleId);
    if (!seen || Date.parse(a.joinTime) < Date.parse(seen.joinTime)) firstJoin.set(a.prickleId, a);
  }
  const prickles = [...firstJoin.values()];
  const days = new Set(prickles.map((p) => etDate(p.joinTime))).size;

  let rhythm: WrappedRhythm | null = null;
  if (prickles.length >= MIN_PRICKLES_FOR_RHYTHM) {
    const startOf = (p: WrappedAttendance) => p.prickleStartTime ?? p.joinTime;
    const weekdayName = mostCommon<string>(prickles.map((p) => etDow(startOf(p))), WEEKDAYS);
    const weekday = WEEKDAYS.find((d) => d === weekdayName) ?? null;
    const hour = mostCommon(prickles.map((p) => etHour(startOf(p))), Array.from({ length: 24 }, (_, h) => h));
    if (weekday !== null && hour !== null) rhythm = { weekday, hour };
  }

  const longest = computeStreaks(rows.map((a) => a.joinTime), input.now, ORG_TIMEZONE).longestStreak;
  return { prickles: { count: attended.size, days }, rhythm, streakWeeks: longest >= MIN_STREAK_WEEKS ? longest : null, attended };
}

function computeWriting(input: WrappedInput): WrappedWriting | null {
  const from = `${input.year}-01-01`;
  const to = `${input.year}-12-31`;
  const inRange = input.entries.filter((e) => e.entry_date >= from && e.entry_date <= to);
  // Only additions of words: a "set total" row is a running total, and adding it up would count the same words again.
  const words = inRange.filter((e) => e.measure === "words" && e.mode === "delta");
  const total = words.reduce((sum, e) => sum + Number(e.amount), 0);
  if (total <= 0) return null;

  const byProject = new Map<string, number>();
  for (const e of words) byProject.set(e.project_id, (byProject.get(e.project_id) ?? 0) + Number(e.amount));
  let top: string | null = null;
  for (const [id, n] of [...byProject].sort((a, b) => a[0].localeCompare(b[0]))) if (top === null || n > (byProject.get(top) ?? 0)) top = id;
  return {
    words: Math.round(total),
    days: new Set(words.map((e) => e.entry_date)).size,
    projects: new Set(inRange.map((e) => e.project_id)).size,
    topProject: top ? (input.projectTitles.get(top) ?? null) : null,
  };
}

function computeTenure(input: WrappedInput, end: Date): WrappedTenure | null {
  if (!input.firstJoinedAt) return null;
  const joined = new Date(input.firstJoinedAt.length === 10 ? `${input.firstJoinedAt}T12:00:00Z` : input.firstJoinedAt);
  if (Number.isNaN(joined.getTime())) return null;
  // Measured to the end of the year, or to today while the year is still running.
  const asOf = new Date(Math.min(input.now.getTime(), end.getTime() - 1));
  if (joined.getTime() > asOf.getTime()) return null;
  const parts = (d: Date) => etDate(d.toISOString()).split("-").map(Number);
  const [jy, jm, jd] = parts(joined);
  const [ay, am, ad] = parts(asOf);
  let months = (ay - jy) * 12 + (am - jm) - (ad < jd ? 1 : 0);
  months = Math.max(0, months);
  return {
    joinedThisYear: jy === input.year,
    years: Math.floor(months / 12),
    months,
    since: new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: ORG_TIMEZONE }).format(joined),
  };
}

/** A member's year, with `null` for every section that has nothing to say. */
export function computeWrapped(input: WrappedInput): WrappedYear {
  const { start, end } = yearBounds(input.year);
  const { prickles, rhythm, streakWeeks, attended } = computePrickles(input, start, end);
  const hosted = input.hostedPrickleIds.filter((id) => attended.has(id)).length;
  const finished = input.milestones.filter((m) => m.status === "confirmed" && m.achievedOn !== null && m.achievedOn.startsWith(`${input.year}-`)).map((m) => m.kind);
  const badges = input.badges
    .filter((b) => [b.firstAwardedAt, b.lastAwardedAt].some((d) => d !== null && inYear(d.length === 10 ? `${d}T12:00:00Z` : d, start, end)))
    .map((b) => b.name);
  const awards = input.awards.filter((a) => a.award_date.startsWith(`${input.year}-`)).map((a) => a.award_name);
  return {
    year: input.year,
    prickles,
    rhythm,
    streakWeeks,
    hosted: hosted > 0 ? hosted : null,
    writing: computeWriting(input),
    finished: finished.length > 0 ? finished : null,
    badges: badges.length > 0 ? badges : null,
    awards: awards.length > 0 ? awards : null,
    tenure: computeTenure(input, end),
  };
}

/** Whether the year has anything to show besides how long they have been a member. */
export function hasAnythingToShow(w: WrappedYear): boolean {
  return Boolean(w.prickles || w.hosted || w.writing || w.finished || w.badges || w.awards);
}

// --- the slides ---

export type SlideKind = "intro" | "prickles" | "rhythm" | "streak" | "hosting" | "writing" | "finished" | "badges" | "awards" | "tenure" | "quiet" | "share";

export interface Slide {
  kind: SlideKind;
  /** A small line above the headline. */
  eyebrow: string;
  headline: string;
  /** The one big figure, when there is one. */
  big?: string;
  text: string;
}

const plural = (n: number, one: string, many: string) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

/** "8 AM", "12 PM": the hour as a member says it. */
export function hourLabel(hour: number): string {
  const h = hour % 12 === 0 ? 12 : hour % 12;
  return `${h} ${hour < 12 ? "AM" : "PM"}`;
}

/** A list in a sentence: "a", "a and b", "a, b and c"; more than `max` ends with "and N more". */
export function sentenceList(items: readonly string[], max = 4): string {
  const shown = items.slice(0, max);
  const rest = items.length - shown.length;
  const parts = rest > 0 ? [...shown, `${rest} more`] : shown;
  if (parts.length <= 1) return parts.join("");
  return `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}

/**
 * The slides for a year, in order. A section with nothing to say gets no slide, and a member with nothing at all gets a single warm
 * one in the middle. The last slide, where they can share, is only there when there is something to share.
 */
export function buildSlides(w: WrappedYear, name: string): Slide[] {
  const slides: Slide[] = [{ kind: "intro", eyebrow: `${w.year} at Quill & Cup`, headline: `Your ${w.year}, ${name}`, text: "Here is a look back at the year you had with us." }];

  if (w.prickles) {
    slides.push({
      kind: "prickles",
      eyebrow: "Showing up",
      headline: `You joined ${plural(w.prickles.count, "prickle", "prickles")}`,
      big: w.prickles.count.toLocaleString("en-US"),
      text: `On ${plural(w.prickles.days, "different day", "different days")}, you sat down with the community and wrote. Every one of those was time you gave to your writing.`,
    });
  }
  if (w.rhythm) {
    slides.push({
      kind: "rhythm",
      eyebrow: "Your rhythm",
      headline: `${w.rhythm.weekday}s are your day`,
      big: w.rhythm.weekday,
      text: `Most of your prickles started around ${hourLabel(w.rhythm.hour)} Eastern. It seems you know when your words come easiest.`,
    });
  }
  if (w.streakWeeks) {
    slides.push({
      kind: "streak",
      eyebrow: "Staying steady",
      headline: "Your longest streak",
      big: String(w.streakWeeks),
      text: `${w.streakWeeks} weeks in a row with at least one prickle. That is what steady looks like.`,
    });
  }
  if (w.hosted) {
    slides.push({
      kind: "hosting",
      eyebrow: "Holding the room",
      headline: `You hosted ${plural(w.hosted, "prickle", "prickles")}`,
      big: String(w.hosted),
      text: "Thank you for opening the room and keeping it warm for everyone else.",
    });
  }
  if (w.writing) {
    const { words, days, projects, topProject } = w.writing;
    const where = projects > 1 ? ` across ${projects} projects` : "";
    const most = topProject && projects > 1 ? ` Most of those words went into ${topProject}.` : topProject ? ` Those words went into ${topProject}.` : "";
    slides.push({
      kind: "writing",
      eyebrow: "On the page",
      headline: `You logged ${plural(words, "word", "words")}`,
      big: words.toLocaleString("en-US"),
      text: `Over ${plural(days, "day", "days")}${where}.${most}`,
    });
  }
  if (w.finished) {
    const phrases = w.finished.map((k) => (k === "the_end" ? "wrote THE END" : "got a manuscript ready to publish"));
    slides.push({
      kind: "finished",
      eyebrow: "Finishing",
      headline: w.finished.length === 1 ? "You finished something" : `You reached ${w.finished.length} finish lines`,
      big: String(w.finished.length),
      text: `You ${sentenceList(phrases)}. That is no small thing.`,
    });
  }
  if (w.badges) {
    slides.push({
      kind: "badges",
      eyebrow: "Badges",
      headline: `You earned ${plural(w.badges.length, "badge", "badges")}`,
      big: String(w.badges.length),
      text: `${sentenceList(w.badges)}.`,
    });
  }
  if (w.awards) {
    slides.push({
      kind: "awards",
      eyebrow: "Recognition",
      headline: w.awards.length === 1 ? "An award for your work" : `${w.awards.length} awards for your work`,
      big: String(w.awards.length),
      text: `${sentenceList(w.awards)}. Well deserved.`,
    });
  }
  if (w.tenure && (w.tenure.joinedThisYear || w.tenure.months >= 1)) {
    const { joinedThisYear, years, months, since } = w.tenure;
    slides.push({
      kind: "tenure",
      eyebrow: "With us",
      headline: joinedThisYear ? "You joined us this year" : years >= 1 ? `${plural(years, "year", "years")} with us` : `${plural(months, "month", "months")} with us`,
      big: joinedThisYear ? undefined : years >= 1 ? String(years) : String(months),
      text: joinedThisYear ? `You joined in ${since}, and we are so glad you did.` : `You have been part of Quill & Cup since ${since}. Thank you for staying.`,
    });
  }

  if (!hasAnythingToShow(w)) {
    slides.push({
      kind: "quiet",
      eyebrow: "A quieter year",
      headline: "Not every year is loud",
      text: `We could not find much of your ${w.year} here, and that is perfectly fine. Writing happens in many places, and life comes first. Your seat is still here whenever you want it.`,
    });
  } else {
    slides.push({ kind: "share", eyebrow: "That was your year", headline: "Thank you for writing with us", text: "If you would like, you can share a card with the numbers you choose. Nothing is shared unless you pick it." });
  }
  return slides;
}
