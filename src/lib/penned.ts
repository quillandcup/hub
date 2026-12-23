import { ORG_TIMEZONE } from "@/lib/config";
import { etDate, etDow, etHour } from "@/lib/community-stats";
import type { MilestoneKind } from "@/lib/finishers";
import { zonedTimeToUtc } from "@/lib/prickle-schedules";
import { computeStreaks } from "@/lib/streaks";

/**
 * The year in review ("Penned", docs/product/PENNED.md): one member's year, worked out from what the Hub already holds. Pure: the
 * repositories are read in `src/lib/penned-data.ts`, so every rule here is tested without a database.
 *
 * The year is the Eastern calendar year (`ORG_TIMEZONE`), never the server's: a prickle joined at 11:48 pm on 31 December is last
 * year's, and one at 12:10 am on 1 January is this year's. A section with nothing to say is left out rather than shown as zero,
 * and a member with nothing at all gets one warm slide instead.
 */

/** The first year of the Hub's attendance data; there is no Penned for an earlier one. */
export const PENNED_FIRST_YEAR = 2026;

/** The least prickles for "your favorite day and time" to mean something. */
export const MIN_PRICKLES_FOR_RHYTHM = 3;
/** The least weeks in a row worth a slide of their own. */
export const MIN_STREAK_WEEKS = 2;

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;

export type PennedAttendance = {
  prickleId: string;
  joinTime: string;
  /** When the prickle started; null if it is hidden from the member (the join time stands in). */
  prickleStartTime: string | null;
  typeName: string | null;
};

export type PennedEntry = { project_id: string; entry_date: string; measure: string; mode: string; amount: number };

/** Whether a retreat badge's event was in person or online, from the event's own type (never from the badge's name). Null when it is not an event badge or the type says neither. */
export type BadgeSetting = "in_person" | "virtual";

/** A badge the member holds: what the app draws for it everywhere (its icon, name and category) and when it was awarded. */
export type PennedBadge = {
  name: string;
  icon: string;
  category: string;
  setting: BadgeSetting | null;
  firstAwardedAt: string | null;
  lastAwardedAt: string | null;
};

/** A badge as the year holds it: the dates only decided whether it belongs to the year. */
export type PennedYearBadge = Pick<PennedBadge, "name" | "icon" | "category" | "setting">;

/**
 * One program (not a badge) as the year reads it: its cohorts' start and end dates (a date, YYYY-MM-DD) and the dates a person
 * recorded the member as having completed it by hand (the `member_badges` rows of the program's badge type, as an instant or a date).
 * Only those hand-made rows may be called completed: a cohort that ended says the program ran, not that the member finished it.
 */
export type PennedProgramInput = {
  id: string;
  name: string;
  /** The icon of the program's badge type, when it has one. */
  icon: string | null;
  /** Whether a badge type is tied to the program, so a cohort that has ended gives the member its badge. */
  hasBadge: boolean;
  cohorts: { startsAt: string; expiresAt: string }[];
  recordedAt: string[];
};

/** A course the member bought: its title and when their access began (an instant). Never a completion. */
export type PennedCourseInput = { title: string; startsAt: string };

/** A program or a course that counts for the year: what the slide names, and whether the member holds its badge. */
export type PennedYearProgram = {
  kind: "program" | "course";
  name: string;
  icon: string;
  /** A person recorded the member as having completed it, in the year. The only case that may say "finished". */
  completed: boolean;
  /** The member holds the program's badge (recorded by hand, or an enrolled cohort of the year has ended): what "Badges I earned" counts. */
  badge: boolean;
};

export type PennedMilestone = { kind: MilestoneKind; status: string; achievedOn: string | null };

/** One of the member's awards as `member_awards` holds it: the name, the free-text placement (a Finalist, a Gold Medal), the work that won and the day (YYYY-MM-DD, no zone). */
export type PennedAward = { award_name: string; award_date: string; category?: string | null; work_title?: string | null };

/** An award of the year as the slide tells it: the name, the placement and the work (null when blank) and the day it was given. */
export type PennedYearAward = { name: string; category: string | null; work: string | null; date: string };

/** One of the member's own live books, by the day it was published (a date with no zone, YYYY-MM-DD). */
export type PennedBook = { title: string; publishedDate: string; coverUrl?: string | null };

/** A book published in the year: its title and the address of its cover (the one the member's own pages show), or null for none. */
export type PennedYearBook = { title: string; coverUrl: string | null };

export interface PennedInput {
  year: number;
  /** Today. A year still running counts up to here, and tenure is measured to here. */
  now: Date;
  /** The member's own first day, a date (YYYY-MM-DD) or an instant. */
  firstJoinedAt: string | null;
  attendance: readonly PennedAttendance[];
  /** Prickles this member was the assigned host of that started in the year. */
  hostedPrickleIds: readonly string[];
  entries: readonly PennedEntry[];
  projectTitles: ReadonlyMap<string, string>;
  /** The member's badges other than a program's (those come in `programs`). */
  badges: readonly PennedBadge[];
  /** The programs the member has been in, with their cohorts. */
  programs: readonly PennedProgramInput[];
  /** The courses the member bought (an access that began with a purchase, not one that was granted or held through an offer). */
  courses: readonly PennedCourseInput[];
  milestones: readonly PennedMilestone[];
  awards: readonly PennedAward[];
  /** The member's own live books, whatever their bookshelf visibility (this is their own page). Titles never leave it: not on the card, not in a link. */
  books: readonly PennedBook[];
}

export interface PennedPrickles {
  /** Distinct prickles, never attendance rows (a leave and rejoin is one prickle). */
  count: number;
  /** Distinct Eastern days with at least one prickle. */
  days: number;
}

export type StreakCell = 0 | 1 | 2;

export interface PennedRhythm {
  weekday: (typeof WEEKDAYS)[number];
  /** 0 to 23, Eastern. */
  hour: number;
  /** Distinct prickles by the Eastern weekday they started on, Sunday first (the order of `WEEKDAYS`). */
  weekdayCounts: number[];
}

export interface PennedWriting {
  words: number;
  days: number;
  projects: number;
  /** The title of the project that got the most words, when that is known. The member's own page only. */
  topProject: string | null;
}

export interface PennedTenure {
  /** First joined in this year. */
  joinedThisYear: boolean;
  /** Whole years as of the end of the year (or today, for a year still running). */
  years: number;
  /** Whole months as of the same day, used under a year. */
  months: number;
  /** The month and year they first joined, e.g. "March 2024". */
  since: string;
}

export interface PennedYear {
  year: number;
  /** The year is still running (today, Eastern, is inside it), so a count that grows with it is "so far". */
  inProgress: boolean;
  prickles: PennedPrickles | null;
  rhythm: PennedRhythm | null;
  /** The longest run of weeks in a row with a prickle, within the year. A week (Monday to Sunday, Eastern) counts once it holds a prickle, the year's first and last weeks included even when only part of them falls in the year. */
  streakWeeks: number | null;
  /** Every week of the year so far, Monday first: 0 no prickle, 1 a prickle, 2 a prickle inside the longest run. Null with no streak. */
  streakStrip: StreakCell[] | null;
  hosted: number | null;
  writing: PennedWriting | null;
  finished: MilestoneKind[] | null;
  /** Badges first or last awarded in the year, by when they were first awarded. */
  badges: PennedYearBadge[] | null;
  /** The programs of the year (joined in it, or ended in it), each once, by when they began. */
  programs: PennedYearProgram[] | null;
  awards: PennedYearAward[] | null;
  /** The member's books published in the year, in publication order (same day: as read), with their covers. The member's own page only. */
  books: PennedYearBook[] | null;
  tenure: PennedTenure | null;
}

/** The instants the Eastern calendar year starts (inclusive) and ends (exclusive). */
export function yearBounds(year: number, timeZone: string = ORG_TIMEZONE): { start: Date; end: Date } {
  return { start: zonedTimeToUtc(`${year}-01-01`, "00:00", timeZone), end: zonedTimeToUtc(`${year + 1}-01-01`, "00:00", timeZone) };
}

/** The years a member can open: the first year of the data up to the current Eastern year. */
export function pennedYears(now: Date): number[] {
  const current = Number(etDate(now.toISOString()).slice(0, 4));
  const years: number[] = [];
  for (let y = PENNED_FIRST_YEAR; y <= current; y++) years.push(y);
  return years;
}

/**
 * The year to open when the member does not choose one: the year just ending (July to December), or the one that just ended
 * (January to June), but never before the first year the Hub has data for.
 */
export function defaultPennedYear(now: Date): number {
  const [year, month] = etDate(now.toISOString()).split("-").map(Number);
  return Math.max(PENNED_FIRST_YEAR, month <= 6 ? year - 1 : year);
}

/**
 * The year the Penned bar links to, or null when the bar does not show: not for a member without the `penned` flag, not while an
 * admin views as another member (sudo), and not once `until` (config/app.ts `pennedBarUntil`, an instant; null or unparseable = no bar)
 * has passed. The same flag check as the page, so the bar never leads to a 404.
 */
export function pennedBarYear(args: { now: Date; until: string | null; hasFeature: boolean; isSudo: boolean }): number | null {
  const { now, until, hasFeature, isSudo } = args;
  if (!hasFeature || isSudo || until === null) return null;
  const end = Date.parse(until);
  if (Number.isNaN(end) || now.getTime() > end) return null;
  return defaultPennedYear(now);
}

/**
 * The days a book may be dated for the year's slide, inclusive: the year's own days, up to today in Eastern for a year still running
 * (a book dated later is not published yet). Null when the year has not started. Shared by `computePenned` and the batched read in
 * `src/lib/penned-data.ts`, so both agree on who has a book.
 */
export function publishedWindow(year: number, now: Date): { from: string; to: string } | null {
  const from = `${year}-01-01`;
  const today = etDate(now.toISOString());
  const to = today < `${year}-12-31` ? today : `${year}-12-31`;
  return to < from ? null : { from, to };
}

const inYear = (iso: string, start: Date, end: Date) => {
  const t = Date.parse(iso);
  return t >= start.getTime() && t < end.getTime();
};

/** An instant from a date (YYYY-MM-DD, taken at noon UTC) or a timestamp. */
const instantOf = (d: string) => Date.parse(d.length === 10 ? `${d}T12:00:00Z` : d);

/** The icon of a program that has no badge type to take one from (a graduation cap), and of a course (books). */
export const PROGRAM_ICON = "\u{1F393}";
export const COURSE_ICON = "\u{1F4DA}";

/**
 * The programs that count for the year, each once. A program counts when one of the member's cohorts of it started in the year
 * (they joined) or ended in it (the year it wrapped up, which is also the year its badge is dated), or a person recorded it as
 * completed in the year. A cohort that began the year before and runs past the year's end counts for neither year it merely spans,
 * so a program is celebrated in the year of its yes and again in the year it closes, never in between. Only the hand-made record
 * may say "completed"; the state of the rest comes from the cohorts' dates, never from a name.
 */
function computePrograms(input: PennedInput, start: Date, end: Date): PennedYearProgram[] {
  const from = `${input.year}-01-01`;
  const to = `${input.year}-12-31`;
  const today = etDate(input.now.toISOString());
  const inRange = (d: string) => d.slice(0, 10) >= from && d.slice(0, 10) <= to;
  const found: { at: string; program: PennedYearProgram }[] = [];
  for (const p of input.programs) {
    const counted = p.cohorts.filter((c) => inRange(c.startsAt) || inRange(c.expiresAt));
    const recorded = p.recordedAt.filter((d) => instantOf(d) >= start.getTime() && instantOf(d) < end.getTime());
    if (counted.length === 0 && recorded.length === 0) continue;
    const at = [...counted.map((c) => c.startsAt.slice(0, 10)), ...recorded.map((d) => d.slice(0, 10))].sort()[0];
    const ended = counted.some((c) => c.expiresAt.slice(0, 10) <= today);
    found.push({ at, program: { kind: "program", name: p.name, icon: p.icon ?? PROGRAM_ICON, completed: recorded.length > 0, badge: recorded.length > 0 || (p.hasBadge && ended) } });
  }
  // A course counts for the year its access began, in Eastern time; it is a yes, never a completion.
  for (const c of input.courses) {
    if (instantOf(c.startsAt) >= start.getTime() && instantOf(c.startsAt) < end.getTime()) found.push({ at: etDate(c.startsAt), program: { kind: "course", name: c.title, icon: COURSE_ICON, completed: false, badge: false } });
  }
  found.sort((a, b) => a.at.localeCompare(b.at) || a.program.name.localeCompare(b.program.name));
  return found.map((f) => f.program);
}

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

const MS_PER_DAY = 86_400_000;

/** The Eastern Monday-week a date falls in, as a whole number (the weeks `computeStreaks` counts). */
function weekOf(iso: string): number {
  const [y, m, d] = etDate(iso).split("-").map(Number);
  const day = Date.UTC(y, m - 1, d);
  const dow = new Date(day).getUTCDay();
  return Math.floor((day - (dow === 0 ? 6 : dow - 1) * MS_PER_DAY) / (7 * MS_PER_DAY));
}

/** The weeks of the year up to `through`, marked with the prickle weeks and the earliest longest run among them. */
function computeStrip(joinTimes: readonly string[], through: Date, startIso: string): { strip: StreakCell[]; longest: number } {
  const weeks = [...new Set(joinTimes.map(weekOf))].sort((a, b) => a - b);
  let best = { from: 0, len: 0 };
  let run = { from: 0, len: 0 };
  weeks.forEach((w, i) => {
    run = i > 0 && w === weeks[i - 1] + 1 ? { from: run.from, len: run.len + 1 } : { from: w, len: 1 };
    if (run.len > best.len) best = run;
  });
  const first = weekOf(startIso);
  const last = weekOf(through.toISOString());
  const present = new Set(weeks);
  const strip: StreakCell[] = [];
  for (let w = first; w <= last; w++) strip.push(!present.has(w) ? 0 : w >= best.from && w < best.from + best.len ? 2 : 1);
  return { strip, longest: best.len };
}

function computePrickles(input: PennedInput, start: Date, end: Date): { prickles: PennedPrickles | null; rhythm: PennedRhythm | null; streakWeeks: number | null; streakStrip: StreakCell[] | null; attended: Set<string> } {
  const rows = input.attendance.filter((a) => inYear(a.joinTime, start, end));
  const attended = new Set(rows.map((a) => a.prickleId));
  if (attended.size === 0) return { prickles: null, rhythm: null, streakWeeks: null, streakStrip: null, attended };

  // One entry per prickle, from its earliest join, so leaving and rejoining counts once.
  const firstJoin = new Map<string, PennedAttendance>();
  for (const a of rows) {
    const seen = firstJoin.get(a.prickleId);
    if (!seen || Date.parse(a.joinTime) < Date.parse(seen.joinTime)) firstJoin.set(a.prickleId, a);
  }
  const prickles = [...firstJoin.values()];
  const days = new Set(prickles.map((p) => etDate(p.joinTime))).size;

  let rhythm: PennedRhythm | null = null;
  if (prickles.length >= MIN_PRICKLES_FOR_RHYTHM) {
    const startOf = (p: PennedAttendance) => p.prickleStartTime ?? p.joinTime;
    const weekdayName = mostCommon<string>(prickles.map((p) => etDow(startOf(p))), WEEKDAYS);
    const weekday = WEEKDAYS.find((d) => d === weekdayName) ?? null;
    const hour = mostCommon(prickles.map((p) => etHour(startOf(p))), Array.from({ length: 24 }, (_, h) => h));
    const weekdayCounts = WEEKDAYS.map((d) => prickles.filter((p) => etDow(startOf(p)) === d).length);
    if (weekday !== null && hour !== null) rhythm = { weekday, hour, weekdayCounts };
  }

  const longest = computeStreaks(rows.map((a) => a.joinTime), input.now, ORG_TIMEZONE).longestStreak;
  const hasStreak = longest >= MIN_STREAK_WEEKS;
  const through = new Date(Math.min(input.now.getTime(), end.getTime() - 1));
  // A year still running ends the strip at today; one that is over shows every week of it.
  const strip = hasStreak ? computeStrip(rows.map((a) => a.joinTime), through, start.toISOString()).strip : null;
  return { prickles: { count: attended.size, days }, rhythm, streakWeeks: hasStreak ? longest : null, streakStrip: strip, attended };
}

function computeWriting(input: PennedInput): PennedWriting | null {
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
    projects: new Set(words.map((e) => e.project_id)).size,
    topProject: top ? (input.projectTitles.get(top) ?? null) : null,
  };
}

function computeTenure(input: PennedInput, end: Date): PennedTenure | null {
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
export function computePenned(input: PennedInput): PennedYear {
  const { start, end } = yearBounds(input.year);
  const { prickles, rhythm, streakWeeks, streakStrip, attended } = computePrickles(input, start, end);
  const hosted = input.hostedPrickleIds.filter((id) => attended.has(id)).length;
  const finished = input.milestones.filter((m) => m.status === "confirmed" && m.achievedOn !== null && m.achievedOn.startsWith(`${input.year}-`)).map((m) => m.kind);
  // A badge belongs to the year when it was first or last awarded in it; they stand in the order they were awarded in the year.
  const awardedAt = (d: string | null) => (d === null ? null : instantOf(d));
  const inYearAt = (b: PennedBadge) => {
    const times = [awardedAt(b.firstAwardedAt), awardedAt(b.lastAwardedAt)].filter((t): t is number => t !== null && t >= start.getTime() && t < end.getTime());
    return times.length > 0 ? Math.min(...times) : null;
  };
  const badges = input.badges
    .flatMap((b) => {
      const at = inYearAt(b);
      return at === null ? [] : [{ at, badge: b }];
    })
    .sort((a, b) => a.at - b.at)
    .map(({ badge: b }) => ({ name: b.name, icon: b.icon, category: b.category, setting: b.setting }));
  const programs = computePrograms(input, start, end);
  const awards = input.awards.filter((a) => a.award_date.startsWith(`${input.year}-`)).map((a) => ({ name: a.award_name, category: a.category ?? null, work: a.work_title ?? null, date: a.award_date }));
  const window = publishedWindow(input.year, input.now);
  const books = window
    ? input.books
        .filter((b) => b.publishedDate >= window.from && b.publishedDate <= window.to)
        .sort((a, b) => (a.publishedDate < b.publishedDate ? -1 : a.publishedDate > b.publishedDate ? 1 : 0))
        .map((b) => ({ title: b.title, coverUrl: b.coverUrl ?? null }))
    : [];
  return {
    year: input.year,
    inProgress: input.now.getTime() >= start.getTime() && input.now.getTime() < end.getTime(),
    prickles,
    rhythm,
    streakWeeks,
    streakStrip,
    hosted: hosted > 0 ? hosted : null,
    writing: computeWriting(input),
    finished: finished.length > 0 ? finished : null,
    badges: badges.length > 0 ? badges : null,
    programs: programs.length > 0 ? programs : null,
    awards: awards.length > 0 ? awards : null,
    books: books.length > 0 ? books : null,
    tenure: computeTenure(input, end),
  };
}

/** Whether the year has anything to show besides how long they have been a member. */
export function hasAnythingToShow(w: PennedYear): boolean {
  return Boolean(w.prickles || w.hosted || w.writing || w.finished || w.books || w.badges || w.programs || w.awards);
}

/**
 * What the retreats slide counts, split by sort: the year's retreat badges (a repeated name once), the programs and the courses (each
 * name once). The one definition behind the share card's number (`src/lib/penned-share.ts`). General badges (Big Sister, Founding
 * Hedgie, ...) are never in it: they are an inside motivator, not something to show off without context.
 */
export function bigThingsCounts(w: PennedYear): { retreats: number; programs: number; courses: number } {
  const { retreats } = splitBadges(w.badges ?? []);
  const others = uniquePrograms(w.programs ?? []);
  return { retreats: retreats.length, programs: others.filter((p) => p.kind === "program").length, courses: others.filter((p) => p.kind === "course").length };
}


// --- the slides ---

export type SlideKind = "intro" | "prickles" | "rhythm" | "streak" | "hosting" | "writing" | "finished" | "published" | "retreats" | "badges" | "awards" | "tenure" | "quiet" | "share";

/** A slide's colors (`src/app/(member)/penned/penned-themes.ts` has the look of each). Each slide kind has a default, so the family stays together. */
export type SlideTone = "berry" | "gold" | "sage" | "espresso" | "rose" | "cream" | "plum" | "mist" | "gilt" | "latte" | "night" | "dusk";

/** A picture for a slide: a file under `public/penned/` and what it shows, for people who cannot see it. */
export interface SlideArt {
  src: string;
  alt: string;
  /** An arch rising from the bottom edge of the card, a banner across the top, or a small round portrait. */
  frame: "arch" | "banner" | "round";
}

/** A small chart that goes with a slide. Always with a text alternative; the highlight is never the only way to tell. */
export type SlideChart =
  | { kind: "weekdays"; days: { label: string; count: number; favorite: boolean }[]; alt: string; caption: string }
  | { kind: "weeks"; cells: StreakCell[]; alt: string; caption: string };

/**
 * A slide whose hero is names, not a number (the awards and the published books): the names stacked in big display type, one per line.
 * The count is a quiet word in the eyebrow, never the hero.
 */
export interface SlideTitles {
  /** The names shown, one per line (at most `MAX_STACKED`); a very long one is cut here and carries its whole `fullText` for screen readers. */
  items: { text: string; fullText?: string; cover?: string | null; detail?: string; fullDetail?: string; mark?: string }[];
  /** The names that did not fit, shown as "and N more" and read out in full to screen readers. */
  more: string[];
  /** How big the type is, 4 (a short name) down to 1 (a very long one), chosen from the longest name shown. */
  step: 1 | 2 | 3 | 4;
}

/** A slide whose hero is the badges themselves, drawn the way the app draws a badge everywhere else (`src/components/BadgeChip.tsx`). */
export interface SlideBadges {
  /** The badges shown (at most `MAX_BADGE_CHIPS`); a very long name is cut here and carries its whole `fullName` for screen readers. */
  items: { name: string; icon: string; category: string; fullName?: string }[];
  /** The names that did not fit, shown as "and N more" and read out in full to screen readers. */
  more: string[];
}

export interface Slide {
  kind: SlideKind;
  tone: SlideTone;
  /** A small line above the headline. */
  eyebrow: string;
  headline: string;
  /** The one big figure or word, when there is one. */
  big?: string;
  /** What the big figure counts, under it ("weeks in a row"). */
  unit?: string;
  text: string;
  /** Names set big as the slide's hero, instead of `big`. */
  titles?: SlideTitles;
  /** Badges set as the slide's hero, as chips, instead of `big`. */
  badges?: SlideBadges;
  chart?: SlideChart;
  art?: SlideArt;
}

/**
 * The picture of each slide kind. A slide with no entry here is finished without one (big type and shapes); to add a picture, drop the
 * file in `public/penned/` and add a line here (docs/product/PENNED.md, "Art prompts").
 */
export const PENNED_ART: Partial<Record<SlideKind, SlideArt>> = {
  intro: { src: "/penned/hedgie-face.jpg", alt: "Our hedgehog mascot in round gold glasses, smiling.", frame: "arch" },
  tenure: { src: "/penned/hedgie-glasses.jpg", alt: "Our hedgehog mascot, smiling warmly behind round gold glasses.", frame: "banner" },
  quiet: { src: "/penned/hedgie-face.jpg", alt: "Our hedgehog mascot, smiling kindly.", frame: "arch" },
  share: { src: "/penned/hedgie-thumb.jpg", alt: "Our hedgehog mascot, smiling.", frame: "round" },
};

const TONES: Record<SlideKind, SlideTone> = {
  intro: "berry",
  prickles: "gold",
  rhythm: "sage",
  streak: "espresso",
  hosting: "rose",
  writing: "cream",
  finished: "plum",
  published: "gold",
  retreats: "dusk",
  badges: "mist",
  awards: "gilt",
  tenure: "latte",
  quiet: "mist",
  share: "night",
};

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

/** The most names a slide names in its sentence; the rest become "N more". */
export const MAX_LISTED = 4;
/** A name longer than this is shortened in the sentence (the whole name is read out to screen readers). */
export const MAX_NAME_LENGTH = 40;

/** Names with blanks dropped and repeats removed (same name ignoring case and spacing; the first spelling wins), in their order. */
export function uniqueNames(names: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of names) {
    const name = raw.trim().replace(/\s+/g, " ");
    const key = name.toLowerCase();
    if (name === "" || seen.has(key)) continue;
    seen.add(key);
    out.push(name);
  }
  return out;
}

/** A name shortened to `max` characters with an ellipsis; a short one is left alone. */
export function shortenName(name: string, max = MAX_NAME_LENGTH): string {
  const chars = Array.from(name);
  return chars.length <= max ? name : `${chars.slice(0, max - 1).join("").trimEnd()}\u2026`;
}

/** The most names stacked as the hero of a slide; the rest become "and N more". */
export const MAX_STACKED = 3;
/** A title or award name longer than this is cut with an ellipsis in the hero (the whole name is read out to screen readers). */
export const MAX_TITLE_LENGTH = 90;

/**
 * Names for a title-led slide: de-duplicated by the caller, up to `MAX_STACKED` of them one per line, the rest counted. One shared type
 * step for the list, from the longest shown name (a stack of several is kept a step smaller, so three long names still fit).
 */
export function titleStack(names: readonly string[], covers?: readonly (string | null)[]): SlideTitles {
  const shown = names.slice(0, MAX_STACKED);
  const items = shown.map((full, i) => {
    const text = shortenName(full, MAX_TITLE_LENGTH);
    const item: SlideTitles["items"][number] = text === full ? { text } : { text, fullText: full };
    // Only a slide that carries covers (the published books) has the field; null is a book with none.
    if (covers) item.cover = covers[i] ?? null;
    return item;
  });
  const longest = Math.max(...items.map((i) => Array.from(i.text).length));
  const byLength = longest <= 14 ? 4 : longest <= 28 ? 3 : longest <= 48 ? 2 : 1;
  const step = shown.length > 1 ? Math.min(byLength, 3) : byLength;
  return { items, more: names.slice(MAX_STACKED), step: step as SlideTitles["step"] };
}

/** An award's placement is cut to this many characters in its detail line, and its work title to `MAX_WORK_LENGTH` (the whole line is read out to screen readers). */
const MAX_PLACEMENT_LENGTH = 32;
const MAX_WORK_LENGTH = 40;

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** "August 2026" from a plain date (YYYY-MM-DD), read as written: no zone, so no shift; "" for anything else. */
export function monthAndYear(date: string): string {
  const m = /^(\d{4})-(\d{2})-\d{2}/.exec(date);
  const name = m ? MONTHS[Number(m[2]) - 1] : undefined;
  return m && name ? `${name} ${m[1]}` : "";
}

const clean = (s: string | null | undefined) => (s ?? "").trim().replace(/\s+/g, " ");

/**
 * The year's awards with blanks dropped and exact repeats removed: an award is its name, placement and work together (the same name
 * for two works is two awards), compared ignoring case and spacing; the first spelling wins.
 */
export function uniqueAwards(awards: readonly PennedYearAward[]): PennedYearAward[] {
  const seen = new Set<string>();
  const out: PennedYearAward[] = [];
  for (const a of awards) {
    const name = clean(a.name);
    if (name === "") continue;
    const category = clean(a.category) || null;
    const work = clean(a.work) || null;
    const key = [name, category ?? "", work ?? ""].map((p) => p.toLowerCase()).join("\u0000");
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ name, category, work, date: a.date });
  }
  return out;
}

/** The line under an award's name, in the Hub's own voice: `Finalist · for “Whispers of War” · August 2026` (each part only when there is one). */
function awardDetail(a: PennedYearAward, cut: boolean): string {
  const place = a.category === null ? null : cut ? shortenName(a.category, MAX_PLACEMENT_LENGTH) : a.category;
  const work = a.work === null ? null : `for “${cut ? shortenName(a.work, MAX_WORK_LENGTH) : a.work}”`;
  return [place, work, monthAndYear(a.date) || null].filter((p): p is string => p !== null).join(" · ");
}

/**
 * Awards for the awards slide: the names stacked as `titleStack` does, each with a trophy mark and its detail line (the placement, the
 * work and the month). The detail is cut for the page, with its whole text in `fullDetail` for screen readers. Each item carries a second
 * line, so a stack of several sets its names a step smaller than names alone (at most step 2), and three still fit the card's one height.
 */
export function awardStack(awards: readonly PennedYearAward[]): SlideTitles {
  const stack = titleStack(awards.map((a) => a.name));
  const items = stack.items.map((item, i) => {
    const a = awards[i] as PennedYearAward;
    const detail = awardDetail(a, true);
    const full = awardDetail(a, false);
    const out: SlideTitles["items"][number] = { ...item, mark: "\u{1F3C6}" };
    if (detail !== "") out.detail = detail;
    if (full !== detail) out.fullDetail = full;
    return out;
  });
  const step = (items.length > 1 ? Math.min(stack.step, 2) : stack.step) as SlideTitles["step"];
  return { items, more: awards.slice(MAX_STACKED).map((a) => a.name), step };
}

/** A name's identity for de-duplication, as `uniqueNames` reads it. */
const nameKey = (name: string) => name.trim().replace(/\s+/g, " ").toLowerCase();

/**
 * The titles of the books (de-duplicated like every name list) and, aligned with them, each one's cover: the first cover any copy of
 * that title has, or null.
 */
export function uniqueBooks(books: readonly PennedYearBook[]): { titles: string[]; covers: (string | null)[] } {
  const titles = uniqueNames(books.map((b) => b.title));
  const covers = titles.map((t) => books.find((b) => nameKey(b.title) === nameKey(t) && b.coverUrl)?.coverUrl ?? null);
  return { titles, covers };
}

/** "Published", or "Published · 3 books": the count is a quiet word in the eyebrow, the names are the hero. */
const countedEyebrow = (label: string, n: number, many: string) => (n > 1 ? `${label} · ${n} ${many}` : label);

/** The most badges drawn as chips on the slide; the rest become "and N more". */
export const MAX_BADGE_CHIPS = 6;

/** Badges for the retreats slide: up to `MAX_BADGE_CHIPS` as chips, the rest counted. A name over `MAX_NAME_LENGTH` is cut in the chip. */
export function badgeChips(badges: readonly Pick<PennedYearBadge, "name" | "icon" | "category">[]): SlideBadges {
  const items = badges.slice(0, MAX_BADGE_CHIPS).map((b) => {
    const name = shortenName(b.name);
    return name === b.name ? { name, icon: b.icon, category: b.category } : { name, icon: b.icon, category: b.category, fullName: b.name };
  });
  return { items, more: badges.slice(MAX_BADGE_CHIPS).map((b) => b.name) };
}

/** Badges with blanks dropped and repeats removed (same name ignoring case and spacing; the first one wins), in their order. */
export function uniqueBadges(badges: readonly PennedYearBadge[]): PennedYearBadge[] {
  const seen = new Set<string>();
  const out: PennedYearBadge[] = [];
  for (const raw of badges) {
    const name = raw.name.trim().replace(/\s+/g, " ");
    const key = name.toLowerCase();
    if (name === "" || seen.has(key)) continue;
    seen.add(key);
    out.push({ ...raw, name });
  }
  return out;
}

/** The category the retreat badges are filed under (`badge_types.category`). */
const RETREAT_CATEGORY = "retreat";
/** The chip colors of a program: the course family, so a program looks the way it does everywhere else a badge is drawn. */
const PROGRAM_CHIP_CATEGORY = "course";

/** The badges of the year split into the retreat ones (a big thing, shown with the programs) and every other category (the general slide). */
export function splitBadges(badges: readonly PennedYearBadge[]): { retreats: PennedYearBadge[]; others: PennedYearBadge[] } {
  const unique = uniqueBadges(badges);
  return { retreats: unique.filter((b) => b.category === RETREAT_CATEGORY), others: unique.filter((b) => b.category !== RETREAT_CATEGORY) };
}

/** Programs with repeats removed (the same name once, the first one wins), in their order. */
export function uniquePrograms(programs: readonly PennedYearProgram[]): PennedYearProgram[] {
  const names = new Set(uniqueNames(programs.map((p) => p.name)).map(nameKey));
  return programs.filter((p) => names.delete(nameKey(p.name)));
}

const capitalFirst = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
/** "the 180 Program" for a program name, shortened if it is very long; a name that already starts with "the" is left alone. */
const withThe = (name: string) => {
  const shown = shortenName(name.trim());
  return /^the\s/i.test(shown) ? shown : `the ${shown}`;
};
/** What to call a set of programs and courses: "programs", "courses", or "programs and courses" when both. */
function kindsLabel(programs: readonly PennedYearProgram[]): string {
  const hasProgram = programs.some((p) => p.kind === "program");
  const hasCourse = programs.some((p) => p.kind === "course");
  return hasProgram && hasCourse ? "programs and courses" : hasCourse ? "courses" : "programs";
}
/** "3 programs", "2 courses" or, when they are both, "5 big things". */
const kindsCount = (programs: readonly PennedYearProgram[]) => (kindsLabel(programs) === "programs and courses" ? `${programs.length} big things` : `${programs.length} ${kindsLabel(programs)}`);
const YES_TAIL = "Every Finisher starts with a yes like that one.";

/**
 * How many of the retreats were in person and how many virtual, from each event's own type (never from a badge's name). Only when
 * every retreat on the slide has a type does the sentence split them, so its numbers always add up to the chips; otherwise it says how
 * many retreats there were (nothing for one). Programs are never part of it.
 */
function retreatCountSentence(retreats: readonly PennedYearBadge[]): string {
  const inPerson = retreats.filter((b) => b.setting === "in_person").length;
  const virtual = retreats.filter((b) => b.setting === "virtual").length;
  if (inPerson + virtual === retreats.length && retreats.length > 0) {
    const split = [inPerson > 0 ? plural(inPerson, "in-person retreat", "in-person retreats") : null, virtual > 0 ? plural(virtual, "virtual retreat", "virtual retreats") : null].filter((x): x is string => x !== null);
    return `${split.join(" and ")}.`;
  }
  return retreats.length > 1 ? `${plural(retreats.length, "retreat", "retreats")}.` : "";
}

// One retreat is celebrated by name (it is the chip on the slide), never counted: "1 virtual retreat" is a number where a cheer belongs.
const retreatSentence = (retreats: readonly PennedYearBadge[]) => (retreats.length === 1 ? "" : retreatCountSentence(retreats));

/**
 * The words about the programs. A program is "finished" only when a person recorded it as completed (`completed`); every other one,
 * whatever state its cohort is in, is a yes the member said to their writing, which is true of a program just begun and of one that has
 * ended. Nothing says where the member is in it, and no count of completions.
 */
function programWords(programs: readonly PennedYearProgram[], alsoIn: boolean): { headline: string; text: string } {
  const doneNames = programs.filter((p) => p.completed).map((p) => withThe(p.name));
  const joinedNames = programs.filter((p) => !p.completed).map((p) => withThe(p.name));
  const done = sentenceList(doneNames, MAX_LISTED);
  const joined = sentenceList(joinedNames, MAX_LISTED);
  const anyJoined = joinedNames.length > 0;
  const onlyDone = !anyJoined;
  if (alsoIn) {
    const lead = anyJoined && doneNames.length > 0 ? `You also finished ${done} and said yes to ${joined}.` : anyJoined ? `You also said yes to ${joined}.` : `You also finished ${done}.`;
    return { headline: "You showed up for the big things", text: `${lead} ${anyJoined ? YES_TAIL : "Big things, all of them. Wear them proudly!"}` };
  }
  const headline = onlyDone
    ? doneNames.length === 1 ? `You finished ${done}` : `You finished ${kindsCount(programs.filter((p) => p.completed))}`
    : programs.length === 1 ? `You said yes to ${joined}` : `You said yes to ${kindsCount(programs)}`;
  if (onlyDone) return { headline, text: doneNames.length === 1 ? "You followed through on a big promise to your writing. Wear it proudly!" : `${capitalFirst(done)}. You followed through on big promises to your writing. Wear them proudly!` };
  if (doneNames.length > 0) return { headline, text: `You finished ${done} and said yes to ${joined}. ${YES_TAIL}` };
  const wish = `You didn't just wish for the book. You signed up for it. ${YES_TAIL}`;
  return { headline, text: joinedNames.length === 1 ? wish : `${capitalFirst(joined)}. ${wish}` };
}

/**
 * The eyebrow, headline and line of the slide for the big things: the retreat badges and the programs, together, because they are
 * far bigger than earning a badge. Retreats alone are about gathering, programs alone about the yes of signing up, and both about
 * showing up for the big stuff.
 */
function bigThingsCopy(retreats: readonly PennedYearBadge[], programs: readonly PennedYearProgram[]): Pick<Slide, "eyebrow" | "headline" | "text"> {
  if (programs.length === 0) {
    const n = retreats.length;
    const counted = retreatSentence(retreats);
    return {
      eyebrow: countedEyebrow("Retreats", n, "retreats"),
      headline: "Wherever we gathered, you came",
      text: `${counted ? `${counted} ` : ""}${n === 1 ? "You showed up, and the community is better for having you in it. Wear it proudly!" : "You showed up for every one of them, and the community is better for having you in it. Wear them proudly!"}`,
    };
  }
  if (retreats.length === 0) return { eyebrow: countedEyebrow(capitalFirst(kindsLabel(programs)), programs.length, "in all"), ...programWords(programs, false) };
  const words = programWords(programs, true);
  const counted = retreatSentence(retreats);
  return { eyebrow: countedEyebrow(kindsLabel(programs) === "programs and courses" ? "Retreats, programs and courses" : `Retreats and ${kindsLabel(programs)}`, retreats.length + programs.length, "in all"), headline: words.headline, text: `${counted ? `${counted} ` : ""}${words.text}` };
}

/** The slide of the big things: retreat badges, then programs, as chips (programs in the course colors). Null when there are none. */
function bigThingsSlide(retreats: readonly PennedYearBadge[], programs: readonly PennedYearProgram[]): (Pick<Slide, "eyebrow" | "headline" | "text"> & { badges: SlideBadges }) | null {
  if (retreats.length + programs.length === 0) return null;
  const chips = [...retreats, ...programs.map((p) => ({ name: p.name, icon: p.icon, category: PROGRAM_CHIP_CATEGORY }))];
  return { ...bigThingsCopy(retreats, programs), badges: badgeChips(chips) };
}

/** The eyebrow, headline and line of the general badges slide: every category but retreats (Big Sister, Founding Hedgie, ...). It never splits retreats. */
function badgesCopy(badges: readonly PennedYearBadge[]): Pick<Slide, "eyebrow" | "headline" | "text"> {
  return { eyebrow: countedEyebrow("Shiny things", badges.length, "badges"), headline: "Something to be proud of", text: badges.length === 1 ? "You earned this one, and it shows. Well earned!" : "Every one of these was earned by you. Well earned!" };
}

/** The headline and line under the prickle count. The big number already says how many, so the words say what it means; a bigger year gets a bigger cheer. */
function pricklesCopy(count: number): Pick<Slide, "headline" | "text" | "unit"> {
  const unit = count === 1 ? "prickle joined" : "prickles joined";
  if (count === 1) return { unit, headline: "You showed up", text: "One prickle, one real stretch of writing in good company. Every year of writing starts with one." };
  if (count < 10) return { unit, headline: "You pulled up a chair", text: "You sat down with the community and wrote. Every prickle was time you gave your writing, and these ones are yours." };
  if (count < 50) return { unit, headline: "Showing up is most of the work", text: "You sat down with the community and wrote. You did the hard part, prickle after prickle." };
  if (count < 100) return { unit, headline: "You are a regular", text: "There you were, again and again. Your chair at the table is basically yours now." };
  return { unit, headline: "The table was lucky to have you!", text: "You showed up and wrote. That is a lot of coffee, and a lot of words in the world because of you." };
}

/** What a streak of this many weeks means, without repeating the number the slide already shows big. */
function streakCopy(weeks: number): string {
  if (weeks < 4) return "At least one prickle, week after week. Every streak starts exactly like this.";
  if (weeks < 12) return "That is not luck, that is a habit taking root.";
  if (weeks < 26) return "A whole season of showing up for your writing.";
  if (weeks < 40) return "Hedgehogs hibernate; you did not. Six months or more of showing up, every single week.";
  if (weeks < 52) return "Hedgehogs hibernate; you did not. Nearly the whole year of showing up, every single week.";
  return "Hedgehogs hibernate; you did not. The whole year of showing up, every single week.";
}

/** A longest run of this many weeks is the streak slide's news; a shorter one gives way to the weeks the member showed up. */
const LONG_STREAK_WEEKS = 8;
/** The weeks showed up must be at least this many to be cheered in place of a short streak. */
const MIN_WEEKS_TO_CHEER = 4;

/** What goes under the streak while the year is still running: the number is the run so far, and the weeks still to come may add to it. */
const STREAK_SO_FAR = "And the year is not over yet, so this can still grow.";

/**
 * What a word count earns, from the highest threshold the count reaches. Each line is true at its size and none undersells a smaller
 * total; the lowest cheers every word. Ordered by threshold (a test checks it).
 */
export const WRITING_CHEERS: readonly { from: number; line: string }[] = [
  { from: 0, line: "Every one of those words was a choice to keep going." },
  { from: 1_000, line: "Those are words that did not exist before you wrote them." },
  { from: 5_000, line: "That is a short story's worth of words." },
  { from: 10_000, line: "Those are real pages." },
  { from: 25_000, line: "That is novella length, a whole story you built word by word." },
  { from: 50_000, line: "That is a whole novel's worth." },
  { from: 80_000, line: "That is a long novel's worth of words." },
];

/** The cheer for a number of words: the line of the highest tier it reaches. */
export function writingCheer(words: number): string {
  let line = WRITING_CHEERS[0].line;
  for (const tier of WRITING_CHEERS) if (words >= tier.from) line = tier.line;
  return line;
}

/** Fewer days than this and the word count's line does not mention them. */
const MIN_DAYS_TO_MENTION = 5;

/**
 * The line under the word count. The total comes first (the days, and the projects it is spread over) and the cheer is about that
 * total ("That is a whole novel's worth"), so it can never read as being about one project; the project that got the most
 * words comes after. With one project the line says all of it went there.
 */
function writingCopy(words: number, days: number, projects: number, topProject: string | null): string {
  const cheer = writingCheer(words);
  const share = topProject ? ` Your biggest share went into ${topProject}.` : "";
  // The days are said only when there are enough of them to be a story. A total entered on one day (a count brought over from another
  // tool) is not "on 1 day": the words are the news.
  if (days < MIN_DAYS_TO_MENTION) {
    if (projects > 1) return `Across ${projects} projects. ${cheer}${share}`;
    return `${topProject ? `All of it went into ${topProject}. ` : ""}${cheer}`;
  }
  const over = `Over ${plural(days, "day", "days")}`;
  if (projects > 1) return `${over}, across ${projects} projects. ${cheer}${share}`;
  return `${over}${topProject ? `, all of it went into ${topProject}` : ""}. ${cheer}`;
}

/**
 * The slides for a year, in order. A section with nothing to say gets no slide, and a member with nothing at all gets a single warm
 * "quieter year" slide. The last slide, where they can share, is only there when there is something to share.
 */
export function buildSlides(w: PennedYear, name: string): Slide[] {
  const slides: Slide[] = [];
  const add = (slide: Omit<Slide, "tone" | "art">) => slides.push({ ...slide, tone: TONES[slide.kind], art: PENNED_ART[slide.kind] });

  add({ kind: "intro", eyebrow: "Your year at Quill & Cup", headline: `${name}, look what you did`, big: String(w.year), text: "Grab a coffee. Here is your writing year, one prickle at a time." });

  if (w.prickles) {
    add({ kind: "prickles", eyebrow: "Showing up", big: w.prickles.count.toLocaleString("en-US"), ...pricklesCopy(w.prickles.count) });
  }
  if (w.rhythm) {
    const { weekday, hour, weekdayCounts } = w.rhythm;
    const favorite = WEEKDAYS.indexOf(weekday);
    const days = WEEKDAYS.map((d, i) => ({ label: d.slice(0, 3), count: weekdayCounts[i] ?? 0, favorite: i === favorite }));
    add({
      kind: "rhythm",
      eyebrow: "Your rhythm",
      headline: `${weekday}s are your most common day`,
      big: weekday,
      text: `Your prickles most often started around ${hourLabel(hour)} Eastern. That is when you most often sit down to write.`,
      chart: {
        kind: "weekdays",
        days,
        caption: "Prickles by day of the week",
        alt: `Prickles by day of the week: ${WEEKDAYS.map((d, i) => `${d} ${days[i].count}`).join(", ")}. Your favorite is ${weekday}.`,
      },
    });
  }
  if (w.streakWeeks) {
    const cells = w.streakStrip ?? [];
    const attended = cells.filter((c) => c > 0).length;
    // "So far" and "can still grow" are true only of a run that is still going: the longest run of the year may have ended months ago.
    const running = w.inProgress && cells.length > 0 && cells[cells.length - 1] === 2;
    // A short longest run is not the news; the weeks the member came back are. They are cheered for those instead.
    const cameBack = w.streakWeeks < LONG_STREAK_WEEKS && attended >= MIN_WEEKS_TO_CHEER;
    add({
      kind: "streak",
      eyebrow: cameBack ? "Coming back" : "Staying steady",
      headline: cameBack ? "You kept coming back" : "Your longest streak",
      big: String(cameBack ? attended : w.streakWeeks),
      unit: cameBack ? (w.inProgress ? "weeks you showed up so far" : "weeks you showed up") : running ? "weeks in a row so far" : "weeks in a row",
      text: cameBack
        ? "Life gets busy, and you kept sitting back down to write. Coming back again and again is what a writing habit really looks like."
        : running
          ? `${streakCopy(w.streakWeeks)} ${STREAK_SO_FAR}`
          : streakCopy(w.streakWeeks),
      chart:
        cells.length > 0
          ? {
              kind: "weeks",
              cells,
              caption: `${w.inProgress ? "Every week of your year so far" : "Every week of your year"}. A week counts once you join a prickle in it. The big dots are your longest run.`,
              alt: `Your year in weeks: you joined a prickle in ${attended} of ${cells.length} weeks${w.inProgress ? " so far" : ""}. Your longest run, ${w.streakWeeks} weeks in a row${running ? " so far" : ""}, is marked.`,
            }
          : undefined,
    });
  }
  if (w.hosted) {
    add({
      kind: "hosting",
      eyebrow: "Holding the room",
      headline: "You held the room",
      big: String(w.hosted),
      unit: w.hosted === 1 ? "prickle hosted" : "prickles hosted",
      text: w.hosted >= 10 ? "Thank you for opening the room and keeping it warm. Hosts like you keep this place going." : "Thank you for opening the room and keeping it warm for everyone who came.",
    });
  }
  if (w.writing) {
    const { words, days, projects, topProject } = w.writing;
    add({
      kind: "writing",
      eyebrow: "On the page",
      headline: "Every one of them counts",
      big: words.toLocaleString("en-US"),
      unit: words === 1 ? "word" : "words",
      text: writingCopy(words, days, projects, topProject),
    });
  }
  if (w.finished) {
    const phrases = w.finished.map((k) => (k === "the_end" ? "wrote THE END" : "got a manuscript ready to publish"));
    add({
      kind: "finished",
      eyebrow: "THE END",
      headline: w.finished.length === 1 ? "You finished something" : "Look at you, finishing things",
      big: String(w.finished.length),
      unit: w.finished.length === 1 ? "finish line" : "finish lines",
      text: `You ${sentenceList(phrases)}. ${w.finished.includes("the_end") ? "THE END really is the best two words in the English language." : "Finishing is the hard part, and you did it."}`,
    });
  }
  const { titles: books, covers: bookCovers } = uniqueBooks(w.books ?? []);
  if (books.length > 0) {
    add({
      kind: "published",
      eyebrow: countedEyebrow("Published", books.length, "books"),
      headline: books.length === 1 ? "Your book is out in the world" : "Your books are out in the world",
      titles: titleStack(books, bookCovers),
      text:
        books.length === 1
          ? "You wrote it, you finished it and you put it in readers' hands. That book was not in the world before you made it, and now it is."
          : "You wrote them, you finished them and you put them in readers' hands. Those books were not in the world before you made them, and now they are.",
    });
  }
  const { retreats, others } = splitBadges(w.badges ?? []);
  const bigThings = bigThingsSlide(retreats, uniquePrograms(w.programs ?? []));
  if (bigThings) add({ kind: "retreats", ...bigThings });
  if (others.length > 0) add({ kind: "badges", badges: badgeChips(others), ...badgesCopy(others) });
  const awards = uniqueAwards(w.awards ?? []);
  if (awards.length > 0) {
    const lone = awards.length === 1 ? awards[0] : undefined;
    add({
      kind: "awards",
      eyebrow: lone ? "Award" : countedEyebrow("Awards", awards.length, "in all"),
      headline: lone ? "Applause, please!" : "Look at that shelf!",
      titles: awardStack(awards),
      text: lone
        ? `${lone.work ? `“${shortenName(lone.work, MAX_WORK_LENGTH)}”` : "What you made"} stood out, and somebody said so with an award. Take a bow, you earned every bit of it!`
        : "That is a whole shelf of proof that your writing lands. Take a bow, you earned every one!",
    });
  }
  if (w.tenure && (w.tenure.joinedThisYear || w.tenure.months >= 1)) {
    const { joinedThisYear, years, months, since } = w.tenure;
    add({
      kind: "tenure",
      eyebrow: "With us",
      headline: joinedThisYear ? "You joined us this year" : "Thank you for staying",
      big: joinedThisYear ? undefined : years >= 1 ? String(years) : String(months),
      unit: joinedThisYear ? undefined : years >= 1 ? (years === 1 ? "year" : "years") : months === 1 ? "month" : "months",
      text: joinedThisYear ? `You joined in ${since}, and we are so glad you did. Welcome to the table.` : `You have been part of Quill & Cup since ${since}. We are so glad you are still here.`,
    });
  }

  if (!hasAnythingToShow(w)) {
    add({
      kind: "quiet",
      eyebrow: "A quieter year",
      headline: "Not every year is loud",
      text: `Your ${w.year} may have happened somewhere the Hub cannot see, and that is perfectly fine. Writing happens in many places, and life comes first. Your seat is still here whenever you want it.`,
    });
  } else {
    add({ kind: "share", eyebrow: "That was your year", headline: "Thank you for writing with us", text: "Want to show it off? Pick the numbers you like and share a card. Nothing goes anywhere unless you choose it." });
  }
  return slides;
}
