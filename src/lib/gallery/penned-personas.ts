import type { PennedAttendance, PennedInput } from "@/lib/penned";
import type { PennedPersona } from "./penned-fixture";

/**
 * The invented members the Penned part of the Demo gallery shows, as the raw rows the Penned code reads (the shapes of
 * `PennedInput`). Fake people and fake books only: the repo is public. Change one here, run `pnpm gallery:fixtures`, and review the
 * diff of `src/content/gallery/penned/`; the contract test fails until the committed fixtures match.
 */

/** Every persona sees 2026 as of this instant: a Monday afternoon in the last week, so the year is still running. */
export const GALLERY_NOW = new Date("2026-12-28T15:00:00Z");

const EMPTY: Omit<PennedInput, "year" | "now"> = {
  firstJoinedAt: "2024-03-10",
  attendance: [],
  hostedPrickleIds: [],
  entries: [],
  projectTitles: new Map(),
  badges: [],
  programs: [],
  courses: [],
  milestones: [],
  awards: [],
  books: [],
};

const input = (over: Partial<PennedInput>): PennedInput => ({ ...EMPTY, year: 2026, now: GALLERY_NOW, ...over });

const attendance = (prickleId: string, joinTime: string): PennedAttendance => ({ prickleId, joinTime, prickleStartTime: joinTime, typeName: "Writing" });

/** Five prickles a week (Monday to Friday, 10 am Eastern in winter) for each week of the year up to the last full one, plus the first two days of the year. */
function busyYear(): { rows: PennedAttendance[]; ids: string[] } {
  const rows: PennedAttendance[] = [attendance("p-jan-1", "2026-01-01T15:00:00Z"), attendance("p-jan-2", "2026-01-02T15:00:00Z")];
  const monday = Date.UTC(2026, 0, 5, 15);
  for (let week = 0; week < 51; week++) {
    for (let day = 0; day < 5; day++) {
      const at = new Date(monday + (week * 7 + day) * 86_400_000).toISOString().replace(".000Z", "Z");
      rows.push(attendance(`p-${week}-${day}`, at));
    }
  }
  return { rows, ids: rows.map((r) => r.prickleId) };
}

const busy = busyYear();

const month = (m: number) => `2026-${String(m).padStart(2, "0")}-15`;

export const PENNED_PERSONAS: PennedPersona[] = [
  {
    id: "big-year",
    label: "Big year",
    description: "Hundreds of prickles, a streak across the whole year, hosting, three books, several awards, retreats and a program.",
    name: "Ada",
    shareBooks: [
      { id: "book_AAAAAAAAAAA1", title: "The Lighthouse Letters", isPublic: true },
      { id: "book_AAAAAAAAAAA2", title: "Salt and Ink", isPublic: true },
      { id: "book_AAAAAAAAAAA3", title: "A Quiet Orchard", isPublic: false },
    ],
    input: input({
      firstJoinedAt: "2023-02-14",
      attendance: busy.rows,
      hostedPrickleIds: busy.ids.filter((_, i) => i % 5 === 0),
      entries: Array.from({ length: 12 }, (_, i) => ({ project_id: "proj_1", entry_date: month(i + 1), measure: "words", mode: "delta", amount: 9_000 + i * 700 })),
      projectTitles: new Map([["proj_1", "The Lighthouse Letters"]]),
      badges: [
        { name: "Steady Hands", icon: "🏅", category: "community", setting: null, firstAwardedAt: "2026-02-10", lastAwardedAt: "2026-02-10" },
        { name: "Early Bird", icon: "🌅", category: "community", setting: null, firstAwardedAt: "2026-04-02", lastAwardedAt: "2026-04-02" },
        { name: "Spring Retreat", icon: "🌷", category: "retreat", setting: "in_person", firstAwardedAt: "2026-05-18", lastAwardedAt: "2026-05-18" },
        { name: "Autumn Online Retreat", icon: "🍂", category: "retreat", setting: "virtual", firstAwardedAt: "2026-10-12", lastAwardedAt: "2026-10-12" },
      ],
      programs: [{ id: "prog_1", name: "Memoir Sprint", icon: "✍️", hasBadge: true, cohorts: [{ startsAt: "2026-02-01", expiresAt: "2026-08-01" }], recordedAt: ["2026-08-05"] }],
      courses: [{ title: "Plotting a Mystery", startsAt: "2026-09-01T14:00:00Z" }],
      milestones: [
        { kind: "the_end", status: "confirmed", achievedOn: "2026-05-01" },
        { kind: "publish_ready", status: "confirmed", achievedOn: "2026-09-20" },
      ],
      awards: [
        { award_name: "Pen Prize", category: "Finalist", work_title: "The Lighthouse Letters", award_date: month(3) },
        { award_name: "Most Encouraging Hedgie", category: null, work_title: "Salt and Ink", award_date: month(4) },
        { award_name: "Marathon Month", category: "Gold Medal \u2014 Memoir", work_title: "Salt and Ink", award_date: month(5) },
        { award_name: "Cheerleader of the Year", category: "Grand Prize", work_title: "The Lighthouse Letters", award_date: month(6) },
      ],
      books: [
        { title: "The Lighthouse Letters", publishedDate: "2026-03-05" },
        { title: "Salt and Ink", publishedDate: "2026-07-14" },
        { title: "A Quiet Orchard", publishedDate: "2026-11-02" },
      ],
    }),
  },
  {
    id: "one-prickle",
    label: "One prickle",
    description: "A new member with a single prickle: singular wording, no streak, no favorite day.",
    name: "Bea",
    shareBooks: [],
    input: input({ firstJoinedAt: "2026-11-30", attendance: [attendance("p-only", "2026-12-07T15:00:00Z")] }),
  },
  {
    id: "quiet-year",
    label: "Quiet year",
    description: "Nothing to count this year: the gentle fallback slide instead of the highlights.",
    name: "Cleo",
    shareBooks: [],
    input: input({ firstJoinedAt: "2022-06-01" }),
  },
  {
    id: "one-book",
    label: "One book",
    description: "A year whose one highlight is a published book, with its cover slot and a book to tick on the share step.",
    name: "Dot",
    shareBooks: [{ id: "book_AAAAAAAAAAB1", title: "Ada's Debut", isPublic: true }],
    input: input({ firstJoinedAt: null, books: [{ title: "Ada's Debut", publishedDate: "2026-03-05" }] }),
  },
  {
    id: "five-awards",
    label: "Five awards, one very long name",
    description: "Five awards, one with a name far longer than a card line: how the awards slide shortens and stacks.",
    name: "Eve",
    shareBooks: [],
    input: input({
      awards: [
        { award_name: "Pen Prize", category: "Finalist", work_title: "Whispers of War", award_date: "2026-02-01" },
        {
          award_name: "The Extraordinarily Dedicated and Wonderfully Generous Hedgie Who Cheered On Every Single Prickle All Year Long Award",
          category: "Gold Medal \u2014 Historical Fiction, Adult Readers, Self-Published Division, Northern Region",
          work_title: "The Remarkably Long Story of a Lighthouse Keeper Who Never Once Missed a Single Evening",
          award_date: "2026-03-01",
        },
        { award_name: "Most Encouraging Hedgie", category: null, work_title: "Whispers of War", award_date: "2026-05-01" },
        { award_name: "Marathon Month", category: "Grand Prize", work_title: "Salt and Ink", award_date: "2026-08-01" },
        { award_name: "Cheerleader of the Year", category: "Finalist", work_title: "Salt and Ink", award_date: "2026-11-01" },
      ],
    }),
  },
];
