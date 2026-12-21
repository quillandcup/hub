import { describe, expect, it } from "vitest";
import { ORG_TIMEZONE } from "@/lib/config";
import { computeStreaks } from "@/lib/streaks";
import { buildSlides, computeWrapped, yearBounds, type WrappedAttendance, type WrappedInput } from "@/lib/wrapped";
import { availableShareStats } from "@/lib/wrapped-share";

const NOW = new Date("2026-12-28T15:00:00Z");

const att = (prickleId: string, joinTime: string): WrappedAttendance => ({ prickleId, joinTime, prickleStartTime: joinTime, typeName: "Writing" });

function input(overrides: Partial<WrappedInput> = {}): WrappedInput {
  return { year: 2026, now: NOW, firstJoinedAt: "2024-03-10", attendance: [], hostedPrickleIds: [], entries: [], projectTitles: new Map(), badges: [], milestones: [], awards: [], books: [], programs: [], courses: [], ...overrides };
}

describe("the streak number is one number, and the same one before and after polish round 3 (PR #2022)", () => {
  // The streak logic as it was before #2022 (`git show 9e4f999^:src/lib/wrapped.ts`, computePrickles): the join times in the Eastern
  // year, run through `computeStreaks`. #2022 did not touch it; this copy is here to prove the two agree on the same attendance.
  const legacyStreakWeeks = (attendance: readonly WrappedAttendance[], year: number, now: Date) => {
    const { start, end } = yearBounds(year);
    const inYear = attendance.filter((a) => Date.parse(a.joinTime) >= start.getTime() && Date.parse(a.joinTime) < end.getTime());
    const longest = computeStreaks(
      inYear.map((a) => a.joinTime),
      now,
      ORG_TIMEZONE,
    ).longestStreak;
    return longest >= 2 ? longest : null;
  };

  // One prickle in each of 51 weeks in a row: the first on Thursday 1 January 2026, in the week that began on Monday 29 December 2025.
  const thursdays = Array.from({ length: 51 }, (_, i) => att(`t${i}`, new Date(Date.UTC(2026, 0, 1 + i * 7, 15)).toISOString()));

  it("is 51 for 51 Eastern weeks in a row, the partial first week included, before and after #2022", () => {
    for (const now of ["2026-12-20T15:00:00Z", "2026-12-28T15:00:00Z", "2027-01-05T15:00:00Z"].map((d) => new Date(d))) {
      const w = computeWrapped(input({ now, attendance: thursdays }));
      expect(w.streakWeeks).toBe(51);
      expect(legacyStreakWeeks(thursdays, 2026, now)).toBe(51);
      // The strip marks exactly the weeks the number counts.
      expect(w.streakStrip?.filter((c) => c === 2)).toHaveLength(51);
    }
  });

  it("keeps the week that began on Monday 29 December 2025 only when it holds a prickle of 2026", () => {
    // Only the Monday of that week (2025), then a prickle in each of the next 50 weeks: the first week has no 2026 prickle, so the run is 50.
    const monday2025 = att("m", "2025-12-29T15:00:00Z");
    const rest = Array.from({ length: 50 }, (_, i) => att(`r${i}`, new Date(Date.UTC(2026, 0, 8 + i * 7, 15)).toISOString()));
    const w = computeWrapped(input({ attendance: [monday2025, ...rest] }));
    expect(w.streakWeeks).toBe(50);
    expect(legacyStreakWeeks([monday2025, ...rest], 2026, NOW)).toBe(50);
    // Add a Thursday 1 January prickle and the same week counts: 51.
    expect(computeWrapped(input({ attendance: [att("f", "2026-01-01T15:00:00Z"), ...rest] })).streakWeeks).toBe(51);
  });

  it("counts all 53 weeks of 2026, the last partial one included", () => {
    const now = new Date("2026-12-30T15:00:00Z"); // Wednesday of the last Monday week, which began on 28 December
    const weeks = Array.from({ length: 53 }, (_, i) => att(`w${i}`, new Date(Date.UTC(2026, 0, i === 0 ? 1 : 5 + (i - 1) * 7, 15)).toISOString()));
    expect(computeWrapped(input({ now, attendance: weeks })).streakWeeks).toBe(53);
    expect(computeWrapped(input({ now, attendance: weeks.slice(0, 52) })).streakWeeks).toBe(52);
  });

  it("shows the same number on the slide and in the share step's choice, from one load", () => {
    const w = computeWrapped(input({ attendance: thursdays }));
    const slide = buildSlides(w, "Ada").find((s) => s.kind === "streak")!;
    expect(slide.big).toBe(String(availableShareStats(w).streak));
    expect(slide.big).toBe("51");
  });

  it("does not depend on today, so a number only changes when the attendance does", () => {
    const some = thursdays.slice(0, 20);
    expect(computeWrapped(input({ now: new Date("2026-06-01T15:00:00Z"), attendance: some })).streakWeeks).toBe(20);
    expect(computeWrapped(input({ now: new Date("2026-12-20T15:00:00Z"), attendance: some })).streakWeeks).toBe(20);
  });
});

describe("the streak's copy by size", () => {
  const base = computeWrapped(input({ attendance: [att("a", "2026-04-06T14:00:00Z")] }));
  const line = (weeks: number) => buildSlides({ ...base, streakWeeks: weeks, streakStrip: null }, "Ada").find((s) => s.kind === "streak")!.text;

  it.each([
    [2, /Every streak starts/],
    [4, /habit taking root/],
    [12, /whole season/],
    [26, /Six months or more/],
    [39, /Six months or more/],
    [40, /Nearly the whole year/],
    [51, /Nearly the whole year/],
    [52, /The whole year of showing up/],
    [53, /The whole year of showing up/],
  ])("%i weeks reads like %s", (weeks, pattern) => {
    expect(line(weeks)).toMatch(pattern);
  });

  it("keeps the so-far line while the year runs, and never undersells or puts a member in the middle", () => {
    for (let weeks = 2; weeks <= 53; weeks++) {
      expect(line(weeks)).toMatch(/the year is not over yet, so this can still grow\.$/);
      expect(line(weeks)).not.toMatch(/\b(small|little|only|just|middle|halfway|partway)\b/i);
    }
  });

  it("never frames a member as in the middle, halfway or partway in any slide", () => {
    const rich = computeWrapped(
      input({
        attendance: ["2026-04-06", "2026-04-13", "2026-04-20"].map((d, i) => att(`p${i}`, `${d}T14:00:00Z`)),
        hostedPrickleIds: ["p0"],
        projectTitles: new Map([["a", "Ada's Novel"]]),
        milestones: [{ kind: "the_end", status: "confirmed", achievedOn: "2026-05-01" }],
        awards: [{ award_name: "Pen Prize", award_date: "2026-04-01" }],
        books: [{ title: "Example Book", publishedDate: "2026-02-01" }],
      }),
    );
    const years = [500, 3_000, 7_000, 12_000, 30_000, 60_000, 90_000].map((words) => ({ ...rich, writing: { words, days: 9, projects: 2, topProject: "Ada's Novel" } }));
    const texts = years.flatMap((y) => buildSlides(y, "Ada").flatMap((s) => [s.headline, s.text, s.eyebrow, s.chart?.caption ?? ""]));
    expect(texts.length).toBeGreaterThan(20);
    for (const t of texts) expect(t).not.toMatch(/\b(middle|halfway|partway|half a draft|half way)\b/i);
  });
});
