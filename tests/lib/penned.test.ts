import { readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { MAX_LISTED, MAX_NAME_LENGTH, MAX_STACKED, MAX_TITLE_LENGTH, PENNED_ART, publishedWindow, titleStack, WRITING_CHEERS, writingCheer, buildSlides, computePenned, hasAnythingToShow, hourLabel, sentenceList, shortenName, uniqueAwards, monthAndYear, uniqueBadges, uniqueNames, MAX_BADGE_CHIPS, badgeChips, pennedYears, yearBounds, type PennedAttendance, type PennedCourseInput, type PennedInput, type PennedProgramInput, type PennedYear, type PennedYearAward, type PennedYearBadge, type PennedYearProgram, bigThingsCounts } from "@/lib/penned";

// Eastern is UTC-5 in winter and UTC-4 in summer: 2026-01-01T05:00:00Z is the first instant of the Eastern year.
const NOW = new Date("2026-12-28T15:00:00Z");

const att = (prickleId: string, joinTime: string, prickleStartTime: string | null = joinTime): PennedAttendance => ({ prickleId, joinTime, prickleStartTime, typeName: "Writing" });

function input(overrides: Partial<PennedInput> = {}): PennedInput {
  return {
    year: 2026,
    now: NOW,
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
    ...overrides,
  };
}

describe("yearBounds", () => {
  it("is the Eastern calendar year, not the server's", () => {
    expect(yearBounds(2026).start.toISOString()).toBe("2026-01-01T05:00:00.000Z");
    expect(yearBounds(2026).end.toISOString()).toBe("2027-01-01T05:00:00.000Z");
  });
});

describe("pennedYears", () => {
  it("runs from the first year of data to the current Eastern year", () => {
    expect(pennedYears(new Date("2026-12-20T12:00:00Z"))).toEqual([2026]);
    expect(pennedYears(new Date("2028-02-01T12:00:00Z"))).toEqual([2026, 2027, 2028]);
  });
  it("is still the old year until midnight Eastern on New Year's Day", () => {
    expect(pennedYears(new Date("2027-01-01T04:30:00Z"))).toEqual([2026]);
    expect(pennedYears(new Date("2027-01-01T05:30:00Z"))).toEqual([2026, 2027]);
  });
});

describe("prickles", () => {
  it("counts distinct prickles, not attendance rows (a leave and rejoin is one)", () => {
    const w = computePenned(
      input({ attendance: [att("p1", "2026-03-02T15:00:00Z"), att("p1", "2026-03-02T15:40:00Z", "2026-03-02T15:00:00Z"), att("p2", "2026-03-03T15:00:00Z")] }),
    );
    expect(w.prickles).toEqual({ count: 2, days: 2 });
  });

  it("puts 11:48 pm on 31 December in the old year and 12:10 am on 1 January in the new one", () => {
    const lastYear = att("old", "2026-01-01T04:48:00Z"); // 11:48 pm on 31 December, Eastern
    const first = att("new", "2026-01-01T05:10:00Z"); // 12:10 am Jan 1 Eastern
    const w = computePenned(input({ attendance: [lastYear, first] }));
    expect(w.prickles?.count).toBe(1);
  });

  it("ends the year at midnight Eastern too", () => {
    const inside = att("a", "2027-01-01T04:50:00Z"); // 11:50 pm Dec 31 Eastern
    const outside = att("b", "2027-01-01T05:10:00Z"); // 12:10 am Jan 1 Eastern
    expect(computePenned(input({ attendance: [inside, outside] })).prickles?.count).toBe(1);
  });

  it("counts a late evening prickle on the Eastern day, not the UTC one", () => {
    const w = computePenned(input({ attendance: [att("a", "2026-03-04T02:30:00Z"), att("b", "2026-03-04T21:00:00Z")] }));
    // 2026-03-04T02:30Z is 9:30 pm on 3 March Eastern: two different days.
    expect(w.prickles?.days).toBe(2);
  });

  it("has no prickles section for a member with none", () => {
    const w = computePenned(input());
    expect(w.prickles).toBeNull();
    expect(w.rhythm).toBeNull();
    expect(w.streakWeeks).toBeNull();
  });
});

describe("favorite day and hour", () => {
  it("needs a few prickles before it says anything", () => {
    const w = computePenned(input({ attendance: [att("a", "2026-03-02T15:00:00Z"), att("b", "2026-03-09T15:00:00Z")] }));
    expect(w.rhythm).toBeNull();
  });

  it("is the most common Eastern weekday and hour of the prickle's start", () => {
    // Mondays at 10 am Eastern (EDT after 8 March, so 14:00Z), once on a Tuesday.
    const w = computePenned(
      input({
        attendance: [att("a", "2026-04-06T14:02:00Z", "2026-04-06T14:00:00Z"), att("b", "2026-04-13T14:01:00Z", "2026-04-13T14:00:00Z"), att("c", "2026-04-20T14:00:00Z", "2026-04-20T14:00:00Z"), att("d", "2026-04-14T18:00:00Z", "2026-04-14T18:00:00Z")],
      }),
    );
    expect(w.rhythm).toMatchObject({ weekday: "Monday", hour: 10 });
  });

  it("uses Eastern across the daylight saving change (the same 10 am before and after)", () => {
    const w = computePenned(
      input({
        attendance: [
          att("a", "2026-03-02T15:00:00Z", "2026-03-02T15:00:00Z"), // Monday 10 am EST
          att("b", "2026-03-09T14:00:00Z", "2026-03-09T14:00:00Z"), // Monday 10 am EDT
          att("c", "2026-11-02T15:00:00Z", "2026-11-02T15:00:00Z"), // Monday 10 am EST again
        ],
      }),
    );
    expect(w.rhythm).toMatchObject({ weekday: "Monday", hour: 10 });
  });

  it("breaks a tie the same way whatever order the rows come in", () => {
    const rows = [att("a", "2026-04-06T14:00:00Z"), att("b", "2026-04-07T14:00:00Z"), att("c", "2026-04-08T14:00:00Z")];
    expect(computePenned(input({ attendance: rows })).rhythm?.weekday).toBe("Monday");
    expect(computePenned(input({ attendance: [...rows].reverse() })).rhythm?.weekday).toBe("Monday");
  });
});

describe("streak", () => {
  it("is the longest run of weeks in a row with a prickle", () => {
    const w = computePenned(
      input({ attendance: ["2026-03-02", "2026-03-09", "2026-03-16", "2026-04-13", "2026-04-20"].map((d, i) => att(`p${i}`, `${d}T15:00:00Z`)) }),
    );
    expect(w.streakWeeks).toBe(3);
  });
  it("is left out when it is a single week", () => {
    expect(computePenned(input({ attendance: [att("a", "2026-03-02T15:00:00Z")] })).streakWeeks).toBeNull();
  });
});

describe("hosting", () => {
  it("counts hosted prickles the member was at, not no-shows or ones they never joined", () => {
    const w = computePenned(input({ attendance: [att("h1", "2026-03-02T15:00:00Z"), att("p2", "2026-03-03T15:00:00Z")], hostedPrickleIds: ["h1", "h2"] }));
    expect(w.hosted).toBe(1);
  });
  it("is left out when none", () => {
    expect(computePenned(input({ attendance: [att("p2", "2026-03-03T15:00:00Z")] })).hosted).toBeNull();
  });
});

describe("writing", () => {
  const entry = (project_id: string, entry_date: string, amount: number, mode = "delta", measure = "words") => ({ project_id, entry_date, measure, mode, amount });

  it("adds up word additions in the year only, never running totals", () => {
    const w = computePenned(
      input({
        entries: [entry("p1", "2026-01-01", 500), entry("p1", "2026-06-01", 1500), entry("p1", "2026-06-01", 90000, "set_total"), entry("p1", "2025-12-31", 700), entry("p1", "2027-01-01", 900), entry("p1", "2026-06-02", 20, "delta", "pages")],
        projectTitles: new Map([["p1", "Ada's Novel"]]),
      }),
    );
    expect(w.writing).toEqual({ words: 2000, days: 2, projects: 1, topProject: "Ada's Novel" });
  });

  it("names the project with the most words, and counts projects", () => {
    const w = computePenned(
      input({
        entries: [entry("a", "2026-02-01", 100), entry("b", "2026-02-02", 900)],
        projectTitles: new Map([
          ["a", "Short"],
          ["b", "Long"],
        ]),
      }),
    );
    expect(w.writing).toMatchObject({ projects: 2, topProject: "Long" });
  });

  it("is left out when no words were added in the year", () => {
    expect(computePenned(input({ entries: [entry("p1", "2025-06-01", 500)] })).writing).toBeNull();
  });
});

describe("milestones, badges, awards", () => {
  it("counts confirmed finish lines dated in the year only", () => {
    const w = computePenned(
      input({
        milestones: [
          { kind: "the_end", status: "confirmed", achievedOn: "2026-05-01" },
          { kind: "publish_ready", status: "confirmed", achievedOn: "2025-05-01" },
          { kind: "the_end", status: "proposed", achievedOn: "2026-06-01" },
          { kind: "the_end", status: "confirmed", achievedOn: null },
        ],
      }),
    );
    expect(w.finished).toEqual(["the_end"]);
  });

  it("counts badges first or last awarded in the year, by the Eastern year", () => {
    const w = computePenned(
      input({
        badges: [
          { name: "Early Bird", icon: "🏅", category: "community", setting: null, firstAwardedAt: "2026-01-01T05:30:00Z", lastAwardedAt: null },
          { name: "Last Year", icon: "🏅", category: "community", setting: null, firstAwardedAt: "2026-01-01T04:30:00Z", lastAwardedAt: "2026-01-01T04:30:00Z" },
          { name: "Leveled Up", icon: "🏅", category: "community", setting: null, firstAwardedAt: "2025-02-01T00:00:00Z", lastAwardedAt: "2026-09-01" },
          { name: "Undated", icon: "🏅", category: "community", setting: null, firstAwardedAt: null, lastAwardedAt: null },
        ],
      }),
    );
    expect(w.badges?.map((b) => b.name)).toEqual(["Early Bird", "Leveled Up"]);
  });

  it("lists awards dated in the year", () => {
    const w = computePenned(input({ awards: [{ award_name: "Pen Prize", award_date: "2026-04-01" }, { award_name: "Old Prize", award_date: "2025-04-01" }] }));
    expect(w.awards).toEqual([{ name: "Pen Prize", category: null, work: null, date: "2026-04-01" }]);
  });
});

describe("published books", () => {
  const book = (title: string, publishedDate: string) => ({ title, publishedDate });

  it("lists the member's books published in the year, oldest first, by the date alone", () => {
    const w = computePenned(input({ books: [book("Second", "2026-09-01"), book("Last Day", "2026-12-28"), book("First", "2026-01-01"), book("Last Year", "2025-12-31"), book("Next Year", "2027-01-01")] }));
    expect(w.books).toEqual(["First", "Second", "Last Day"].map((title) => ({ title, coverUrl: null })));
  });

  it("keeps the order of books on the same day, and leaves the section out with none in the year", () => {
    expect(computePenned(input({ books: [book("B", "2026-05-01"), book("A", "2026-05-01")] })).books?.map((b) => b.title)).toEqual(["B", "A"]);
    expect(computePenned(input({ books: [book("Old", "2025-05-01")] })).books).toBeNull();
    expect(computePenned(input()).books).toBeNull();
  });

  it("does not count a book dated after today in a year still running, but counts the whole of a finished year", () => {
    const books = [book("Out", "2026-06-01"), book("Soon", "2026-11-01")];
    expect(computePenned(input({ now: new Date("2026-07-01T12:00:00Z"), books })).books?.map((b) => b.title)).toEqual(["Out"]);
    expect(computePenned(input({ now: new Date("2027-02-01T12:00:00Z"), books })).books?.map((b) => b.title)).toEqual(["Out", "Soon"]);
  });

  it("uses the Eastern day for today, on both sides of midnight at the new year", () => {
    expect(publishedWindow(2026, new Date("2026-12-31T23:30:00-05:00"))).toEqual({ from: "2026-01-01", to: "2026-12-31" });
    expect(publishedWindow(2026, new Date("2026-04-02T01:30:00Z"))).toEqual({ from: "2026-01-01", to: "2026-04-01" });
    expect(publishedWindow(2026, new Date("2026-04-02T04:30:00Z"))).toEqual({ from: "2026-01-01", to: "2026-04-02" });
    expect(publishedWindow(2027, new Date("2026-12-31T23:30:00-05:00"))).toBeNull();
  });

  it("is something to show on its own, so a member with only a book is not given the quiet year", () => {
    const only = computePenned(input({ firstJoinedAt: null, books: [book("Ada's Debut", "2026-03-05")] }));
    expect(hasAnythingToShow(only)).toBe(true);
    const slides = buildSlides(only, "Ada");
    expect(slides.map((s) => s.kind)).toEqual(["intro", "published", "share"]);
    expect(hasAnythingToShow(computePenned(input({ firstJoinedAt: null, books: [book("Old", "2025-03-05")] })))).toBe(false);
  });

  it("puts the book slide after finishing and before the badges, in its own tone", () => {
    const w = computePenned(input({ books: [book("Ada's Debut", "2026-03-05")], badges: [{ name: "Steady", icon: "🏅", category: "community", setting: null, firstAwardedAt: "2026-05-01", lastAwardedAt: "2026-05-01" }], milestones: [{ kind: "the_end", status: "confirmed", achievedOn: "2026-05-01" }] }));
    const kinds = buildSlides(w, "Ada").map((s) => s.kind);
    expect(kinds.slice(kinds.indexOf("finished"), kinds.indexOf("badges") + 1)).toEqual(["finished", "published", "badges"]);
    expect(buildSlides(w, "Ada").find((s) => s.kind === "published")?.tone).toBe("gold");
  });

  it("leads with the title: one book is the hero, with no count, and a warm line", () => {
    const slide = buildSlides(computePenned(input({ books: [book("Ada's Debut", "2026-03-05")] })), "Ada").find((s) => s.kind === "published")!;
    expect(slide).toMatchObject({ eyebrow: "Published", headline: "Your book is out in the world", titles: { items: [{ text: "Ada's Debut" }], more: [], step: 4 } });
    expect(slide.big).toBeUndefined();
    expect(slide.text).toContain("not in the world before you made it");
  });

  it("stacks three books, then says and N more, counting in the quiet eyebrow", () => {
    const names = ["One", "Two", "Three", "Four", "Five"];
    const slide = buildSlides(computePenned(input({ books: names.map((n, i) => book(n, `2026-0${i + 1}-01`)) })), "Ada").find((s) => s.kind === "published")!;
    expect(slide.eyebrow).toBe("Published \u00b7 5 books");
    expect(slide.headline).toBe("Your books are out in the world");
    expect(slide.titles?.items.map((i) => i.text)).toEqual(["One", "Two", "Three"]);
    expect(slide.titles?.more).toEqual(["Four", "Five"]);
    expect(MAX_STACKED).toBe(3);
    expect(slide.text).toBe("You wrote them, you finished them and you put them in readers' hands. Those books were not in the world before you made them, and now they are.");
  });

  it("counts a title once however it is spelled, and never undersells", () => {
    const slide = buildSlides(computePenned(input({ books: [book("Ada's Debut", "2026-03-05"), book("  ada's  debut ", "2026-04-05")] })), "Ada").find((s) => s.kind === "published")!;
    expect(slide.titles?.items).toEqual([{ text: "Ada's Debut", cover: null }]);
    expect(slide.eyebrow).toBe("Published");
    expect(`${slide.headline} ${slide.text}`).not.toMatch(/\b(small|little|only|just)\b/i);
  });

  it("keeps each title's cover aligned with it after de-duplication, and null for a book with none", () => {
    const withCover = (title: string, publishedDate: string, coverUrl: string | null) => ({ title, publishedDate, coverUrl });
    const slide = buildSlides(
      computePenned(input({ books: [withCover("Fake One", "2026-01-01", null), withCover("Fake Two", "2026-02-01", "/api/media/media_AAAAAAAAAAA2/book_cover_shelf"), withCover(" fake  one ", "2026-03-01", "/api/media/media_AAAAAAAAAAA1/book_cover_shelf"), withCover("Fake Three", "2026-04-01", null)] })),
      "Ada",
    ).find((s) => s.kind === "published")!;
    expect(slide.titles?.items).toEqual([
      { text: "Fake One", cover: "/api/media/media_AAAAAAAAAAA1/book_cover_shelf" },
      { text: "Fake Two", cover: "/api/media/media_AAAAAAAAAAA2/book_cover_shelf" },
      { text: "Fake Three", cover: null },
    ]);
  });

  it("carries covers only for the three shown books when there are more", () => {
    const books = ["A", "B", "C", "D", "E"].map((n, i) => ({ title: `Fake ${n}`, publishedDate: `2026-0${i + 1}-01`, coverUrl: `/api/media/media_AAAAAAAAAAA${i + 1}/book_cover_shelf` }));
    const slide = buildSlides(computePenned(input({ books })), "Ada").find((s) => s.kind === "published")!;
    expect(slide.titles?.items.map((i) => i.cover)).toEqual([1, 2, 3].map((n) => `/api/media/media_AAAAAAAAAAA${n}/book_cover_shelf`));
    expect(slide.titles?.more).toEqual(["Fake D", "Fake E"]);
  });

  it("gives awards no cover field", () => {
    expect(titleStack(["Pen Prize"]).items).toEqual([{ text: "Pen Prize" }]);
  });

  it("cuts a very long title for the page and keeps all of it for screen readers", () => {
    const long = "The Unbelievably Long and Winding Story of How One Hedgehog Learned to Write a Whole Book on Tuesdays and Thursdays";
    const slide = buildSlides(computePenned(input({ books: [book(long, "2026-03-05")] })), "Ada").find((s) => s.kind === "published")!;
    expect(slide.titles?.items[0].text.length).toBeLessThanOrEqual(MAX_TITLE_LENGTH);
    expect(slide.titles?.items[0].text.endsWith("\u2026")).toBe(true);
    expect(slide.titles?.items[0].fullText).toBe(long);
    expect(slide.titles?.step).toBe(1);
  });

  it("never carries a title anywhere a card could read it", async () => {
    const { availableShareStats } = await import("@/lib/penned-share");
    const w = computePenned(input({ books: [book("Ada's Debut", "2026-03-05")] }));
    expect(JSON.stringify(availableShareStats(w))).not.toMatch(/Debut/);
  });
});

describe("title stacks", () => {
  it("steps the type down as the longest name grows, one step smaller for a stack", () => {
    expect(titleStack(["Short"]).step).toBe(4);
    expect(titleStack(["A name of twenty ch"]).step).toBe(3);
    expect(titleStack(["A name that is longer than twenty-eight"]).step).toBe(2);
    expect(titleStack(["x".repeat(60)]).step).toBe(1);
    expect(titleStack(["Short", "Tiny"]).step).toBe(3);
    expect(titleStack(["Short", "x".repeat(60)]).step).toBe(1);
  });
});

describe("tenure", () => {
  it("counts whole years as of today while the year is running", () => {
    expect(computePenned(input({ firstJoinedAt: "2024-03-10" })).tenure).toMatchObject({ joinedThisYear: false, years: 2, since: "March 2024" });
  });
  it("counts to the end of a finished year", () => {
    const w = computePenned(input({ year: 2026, now: new Date("2028-06-01T12:00:00Z"), firstJoinedAt: "2025-12-31T23:00:00-05:00" }));
    expect(w.tenure).toMatchObject({ years: 1, months: 12 });
  });
  it("knows a member who joined this year", () => {
    expect(computePenned(input({ firstJoinedAt: "2026-02-14" })).tenure).toMatchObject({ joinedThisYear: true, years: 0, months: 10 });
  });
  it("is left out for someone who has not joined yet in that year, or has no date", () => {
    expect(computePenned(input({ firstJoinedAt: "2027-02-14" })).tenure).toBeNull();
    expect(computePenned(input({ firstJoinedAt: null })).tenure).toBeNull();
    expect(computePenned(input({ firstJoinedAt: "nonsense" })).tenure).toBeNull();
  });
});

describe("slides", () => {
  const full = () =>
    computePenned(
      input({
        attendance: ["2026-04-06", "2026-04-13", "2026-04-20"].map((d, i) => att(`p${i}`, `${d}T14:00:00Z`)),
        hostedPrickleIds: ["p0"],
        entries: [{ project_id: "a", entry_date: "2026-04-06", measure: "words", mode: "delta", amount: 1200 }],
        projectTitles: new Map([["a", "Ada's Novel"]]),
        badges: [{ name: "Steady", icon: "🏅", category: "community", setting: null, firstAwardedAt: "2026-05-01", lastAwardedAt: "2026-05-01" }],
        milestones: [{ kind: "the_end", status: "confirmed", achievedOn: "2026-05-01" }],
        awards: [{ award_name: "Pen Prize", award_date: "2026-04-01" }],
        books: [{ title: "Ada's Debut", publishedDate: "2026-03-05" }],
      }),
    );

  it("tells the whole story for a busy year, from a greeting to the share step", () => {
    const slides = buildSlides(full(), "Ada");
    expect(slides.map((s) => s.kind)).toEqual(["intro", "prickles", "rhythm", "streak", "hosting", "writing", "finished", "published", "badges", "awards", "tenure", "share"]);
    expect(slides[0]).toMatchObject({ headline: "Ada, look what you did", big: "2026", tone: "berry" });
    expect(slides.find((s) => s.kind === "prickles")?.big).toBe("3");
    expect(slides.find((s) => s.kind === "rhythm")?.text).toContain("10 AM Eastern");
    expect(slides.find((s) => s.kind === "writing")?.text).toContain("Ada's Novel");
  });

  it("skips every slide with nothing to say rather than showing a zero", () => {
    const slides = buildSlides(computePenned(input({ attendance: [att("a", "2026-04-06T14:00:00Z")] })), "Ada");
    expect(slides.map((s) => s.kind)).toEqual(["intro", "prickles", "tenure", "share"]);
    expect(slides.some((s) => /\b0\b/.test(`${s.headline} ${s.big ?? ""}`))).toBe(false);
  });

  it("speaks in the singular for one", () => {
    const slides = buildSlides(computePenned(input({ attendance: [att("a", "2026-04-06T14:00:00Z")] })), "Ada");
    expect(slides.find((s) => s.kind === "prickles")?.headline).toBe("You showed up");
  });

  it("gives a member with nothing a warm single slide instead of a share step", () => {
    const w = computePenned(input({ firstJoinedAt: null }));
    expect(hasAnythingToShow(w)).toBe(false);
    const slides = buildSlides(w, "Ada");
    expect(slides.map((s) => s.kind)).toEqual(["intro", "quiet"]);
    expect(slides[1].text).toMatch(/perfectly fine/);
  });

  it("welcomes a member who joined this year", () => {
    const slides = buildSlides(computePenned(input({ firstJoinedAt: "2026-02-14", attendance: [att("a", "2026-04-06T14:00:00Z")] })), "Ada");
    expect(slides.find((s) => s.kind === "tenure")).toMatchObject({ headline: "You joined us this year" });
  });

  it("says months for someone with us under a year", () => {
    const slides = buildSlides(computePenned(input({ year: 2026, now: new Date("2026-12-28T15:00:00Z"), firstJoinedAt: "2026-07-01", attendance: [att("a", "2026-08-06T14:00:00Z")] })), "Ada");
    expect(slides.find((s) => s.kind === "tenure")?.headline).toBe("You joined us this year");
    const older = buildSlides(computePenned(input({ firstJoinedAt: "2025-09-01", attendance: [att("a", "2026-08-06T14:00:00Z")] })), "Ada");
    expect(older.find((s) => s.kind === "tenure")).toMatchObject({ headline: "Thank you for staying", big: "1", unit: "year" });
  });

  it("has a headline for a single award and finish line", () => {
    const w = computePenned(input({ awards: [{ award_name: "Pen Prize", award_date: "2026-04-01" }], milestones: [{ kind: "publish_ready", status: "confirmed", achievedOn: "2026-05-01" }] }));
    const slides = buildSlides(w, "Ada");
    expect(slides.find((s) => s.kind === "awards")?.headline).toBe("That is an award");
    expect(slides.find((s) => s.kind === "finished")?.headline).toBe("You finished something");
  });
});

describe("helpers", () => {
  it("writes the hour the way a member says it", () => {
    expect([0, 9, 12, 13, 23].map(hourLabel)).toEqual(["12 AM", "9 AM", "12 PM", "1 PM", "11 PM"]);
  });
  it("makes a list into a sentence", () => {
    expect(sentenceList([])).toBe("");
    expect(sentenceList(["a"])).toBe("a");
    expect(sentenceList(["a", "b"])).toBe("a and b");
    expect(sentenceList(["a", "b", "c"])).toBe("a, b and c");
    expect(sentenceList(["a", "b", "c", "d", "e", "f"], 3)).toBe("a, b, c and 3 more");
  });
});

describe("the rhythm chart", () => {
  it("counts distinct prickles by Eastern weekday, Sunday first, and says them in words", () => {
    const rows = [att("a", "2026-04-06T14:00:00Z"), att("b", "2026-04-13T14:00:00Z"), att("c", "2026-04-20T14:00:00Z"), att("d", "2026-04-14T18:00:00Z"), att("d", "2026-04-14T18:05:00Z")];
    const w = computePenned(input({ attendance: rows }));
    expect(w.rhythm?.weekdayCounts).toEqual([0, 3, 1, 0, 0, 0, 0]);
    const chart = buildSlides(w, "Ada").find((s) => s.kind === "rhythm")?.chart;
    if (chart?.kind !== "weekdays") throw new Error("expected the weekday chart");
    expect(chart.days.map((d) => d.label)).toEqual(["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]);
    expect(chart.days.filter((d) => d.favorite).map((d) => d.label)).toEqual(["Mon"]);
    expect(chart.alt).toBe("Prickles by day of the week: Sunday 0, Monday 3, Tuesday 1, Wednesday 0, Thursday 0, Friday 0, Saturday 0. Your favorite is Monday.");
  });
});

describe("the streak strip", () => {
  const rows = ["2026-03-02", "2026-03-09", "2026-03-16", "2026-04-13", "2026-04-20"].map((d, i) => att(`p${i}`, `${d}T15:00:00Z`));

  it("marks every week of the year so far, with the longest run apart", () => {
    // Weeks start on Monday; the first is the one holding 1 January (Monday 29 December), the last the one holding today (27 April).
    const w = computePenned(input({ now: new Date("2026-04-27T15:00:00Z"), attendance: rows }));
    expect(w.streakStrip).toEqual([...Array(9).fill(0), 2, 2, 2, 0, 0, 0, 1, 1, 0]);
    expect(w.streakStrip?.filter((c) => c === 2).length).toBe(w.streakWeeks);
  });

  it("runs to the end of a year that is over, and has none without a streak", () => {
    expect(computePenned(input({ attendance: rows })).streakStrip).toHaveLength(53);
    expect(computePenned(input({ attendance: [att("a", "2026-03-02T15:00:00Z")] })).streakStrip).toBeNull();
  });

  it("takes the earliest run when two are as long, and puts the whole chart in words", () => {
    const tie = ["2026-03-02", "2026-03-09", "2026-04-13", "2026-04-20"].map((d, i) => att(`p${i}`, `${d}T15:00:00Z`));
    const w = computePenned(input({ now: new Date("2026-04-27T15:00:00Z"), attendance: tie }));
    expect(w.streakStrip).toEqual([...Array(9).fill(0), 2, 2, 0, 0, 0, 0, 1, 1, 0]);
    const chart = buildSlides(w, "Ada").find((s) => s.kind === "streak")?.chart;
    expect(chart?.alt).toBe("Your year in weeks: you joined a prickle in 4 of 18 weeks so far. Your longest run, 2 weeks in a row, is marked.");
    // It ended in March, so it is not "so far", and 4 weeks of coming back are cheered rather than a 2 week run.
    expect(buildSlides(w, "Ada").find((s) => s.kind === "streak")).toMatchObject({ big: "4", headline: "You kept coming back", unit: "weeks you showed up so far" });
  });
});

describe("slide looks and copy that follows the numbers", () => {
  const base = computePenned(input({ attendance: [att("a", "2026-04-06T14:00:00Z")] }));
  const slideFor = (over: Partial<typeof base>, kind: string) => buildSlides({ ...base, ...over }, "Ada").find((s) => s.kind === kind)!;

  it("gives every slide a tone, and the family of tones is wide", () => {
    const slides = buildSlides(computePenned(input({ attendance: ["2026-04-06", "2026-04-13", "2026-04-20"].map((d, i) => att(`p${i}`, `${d}T14:00:00Z`)), hostedPrickleIds: ["p0"], entries: [{ project_id: "a", entry_date: "2026-04-06", measure: "words", mode: "delta", amount: 900 }], badges: [{ name: "Steady", icon: "🏅", category: "community", setting: null, firstAwardedAt: "2026-05-01", lastAwardedAt: "2026-05-01" }], milestones: [{ kind: "the_end", status: "confirmed", achievedOn: "2026-05-01" }], awards: [{ award_name: "Pen Prize", award_date: "2026-04-01" }] })), "Ada");
    expect(slides.every((s) => typeof s.tone === "string")).toBe(true);
    expect(new Set(slides.map((s) => s.tone)).size).toBeGreaterThanOrEqual(8);
  });

  it("puts the mascot on the greeting, the thank-you, the tenure and the quiet year, and nowhere that has no art", () => {
    expect(Object.keys(PENNED_ART).sort()).toEqual(["intro", "quiet", "share", "tenure"]);
    const slides = buildSlides(base, "Ada");
    expect(slides.find((s) => s.kind === "intro")?.art).toMatchObject({ src: "/penned/hedgie-face.jpg", frame: "arch" });
    expect(slides.find((s) => s.kind === "prickles")?.art).toBeUndefined();
    expect(slides.every((s) => !s.art || s.art.alt.length > 10)).toBe(true);
    expect(buildSlides(computePenned(input({ firstJoinedAt: null })), "Ada").find((s) => s.kind === "quiet")?.art?.frame).toBe("arch");
  });

  it("cheers a little louder as the prickles grow, and never repeats the big number in the headline", () => {
    const headlines = [1, 5, 20, 60, 150].map((count) => slideFor({ prickles: { count, days: count === 1 ? 1 : 4 } }, "prickles"));
    expect(headlines.map((s) => s.headline)).toEqual(["You showed up", "You pulled up a chair", "Showing up is most of the work", "You are a regular", "The table was lucky to have you!"]);
    expect(headlines[4].big).toBe("150");
    expect(headlines.map((s) => s.unit)).toEqual(["prickle joined", ...Array(4).fill("prickles joined")]);
    expect(headlines[0].text).toMatch(/One prickle/);
    // The days are not said: 40 prickles on 30 days reads oddly, and the count is the news.
    for (const s of headlines) expect(s.text).not.toMatch(/\bdays?\b/);
  });

  it("credits the writer, not the coffee, in the biggest cheer", () => {
    const text = slideFor({ prickles: { count: 150, days: 120 } }, "prickles").text;
    expect(text).toMatch(/a lot of words in the world because of you\.$/);
    expect(text).not.toMatch(/because of it/);
  });

  it("matches the streak's line to its length", () => {
    const text = (streakWeeks: number) => slideFor({ streakWeeks, streakStrip: null }, "streak");
    expect(text(2).text).toMatch(/Every streak starts exactly like this/);
    expect(text(6).text).toMatch(/habit taking root/);
    expect(text(20).text).toMatch(/season/);
    expect(text(30).text).toMatch(/Hedgehogs hibernate/);
    // With no strip there is no way to tell that the run is still going, so it is not called "so far".
    expect(text(30)).toMatchObject({ big: "30", unit: "weeks in a row" });
    expect(text(30).chart).toBeUndefined();
  });

  it("cheers words by the page, and thanks hosts who did it often", () => {
    const writing = (words: number) => slideFor({ writing: { words, days: 3, projects: 1, topProject: null } }, "writing");
    expect(writing(500).text).toBe("Every one of those words was a choice to keep going.");
    expect(slideFor({ writing: { words: 5, days: 1, projects: 1, topProject: null } }, "writing").text).not.toMatch(/day/);
    expect(writing(12_000).text).toMatch(/real pages/);
    expect(writing(60_000).text).toMatch(/whole novel/);
    expect(writing(60_000).big).toBe("60,000");
    expect(slideFor({ hosted: 2 }, "hosting")).toMatchObject({ unit: "prickles hosted" });
    expect(slideFor({ hosted: 1 }, "hosting")).toMatchObject({ unit: "prickle hosted" });
    expect(slideFor({ hosted: 12 }, "hosting").text).toMatch(/keep this place going/);
  });

  it("says THE END only when it was THE END, and counts the finish lines", () => {
    expect(slideFor({ finished: ["the_end"] }, "finished").text).toMatch(/best two words in the English language/);
    const publish = slideFor({ finished: ["publish_ready"] }, "finished");
    expect(publish.text).toMatch(/Finishing is the hard part/);
    expect(publish.text).not.toMatch(/two words/);
    expect(slideFor({ finished: ["the_end", "publish_ready"] }, "finished")).toMatchObject({ headline: "Look at you, finishing things", big: "2", unit: "finish lines" });
  });
});

/** The pixel size of a JPEG, read from its header (no image library needed). */
function jpegSize(file: string): { width: number; height: number } {
  const b = readFileSync(file);
  let i = 2;
  while (i < b.length) {
    if (b[i] !== 0xff) throw new Error(`${file}: not a JPEG`);
    const marker = b[i + 1];
    const len = b.readUInt16BE(i + 2);
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return { height: b.readUInt16BE(i + 5), width: b.readUInt16BE(i + 7) };
    i += 2 + len;
  }
  throw new Error(`${file}: no size found`);
}

describe("the art files", () => {
  const publicDir = path.join(process.cwd(), "public");
  const files = Object.entries(PENNED_ART).map(([kind, art]) => ({ kind, art: art!, file: path.join(publicDir, art!.src) }));

  it.each(files.map((f) => [f.kind, f] as const))("%s: the file exists, is a sensible size and is not stretched for its frame", (_kind, { art, file }) => {
    expect(statSync(file).size).toBeLessThan(200 * 1024);
    const { width, height } = jpegSize(file);
    const ratio = width / height;
    // A picture is cropped to its frame's shape (docs/product/PENNED.md, "Cropping art"), never resized to fit; a stretched one has the wrong ratio.
    if (art.frame === "banner") expect(ratio).toBeCloseTo(700 / 328, 1);
    if (art.frame === "round") expect(width).toBe(height);
    // The arch is 4:5 and fills with object-cover, so a square source (or a 4:5 one) is cropped to it, not squeezed.
    if (art.frame === "arch") expect([1, 4 / 5].some((r) => Math.abs(ratio - r) < 0.02)).toBe(true);
  });

  it("keeps the round and arch pictures square", () => {
    const sizes = ["hedgie-face.jpg", "hedgie-thumb.jpg"].map((f) => jpegSize(path.join(publicDir, "penned", f)));
    expect(sizes.every((s) => s.width === s.height)).toBe(true);
  });
});

describe("awards as titles, and badges in a sentence", () => {
  const base = computePenned(input({ awards: [{ award_name: "Pen Prize", award_date: "2026-04-01" }] }));
  const award = (name: string, extra: Partial<PennedYearAward> = {}): PennedYearAward => ({ name, category: null, work: null, date: "2026-04-01", ...extra });
  const awardsSlide = (awards: (string | PennedYearAward)[]) => buildSlides({ ...base, awards: awards.map((a) => (typeof a === "string" ? award(a) : a)) }, "Ada").find((s) => s.kind === "awards");
  const names = ["A", "B", "C", "D", "E", "F"].map((n) => `${n} Prize`);

  it("tells a finalist award with its work the way the Hub records it", () => {
    const slide = awardsSlide([award("Military Writers Society of America", { category: "Finalist", work: "Whispers of War", date: "2026-08-12" })])!;
    expect(slide).toMatchObject({
      eyebrow: "Award",
      headline: "That is an award",
      text: "Somebody picked out \u201cWhispers of War\u201d and gave it an award. Take a bow, you earned it!",
      titles: { items: [{ text: "Military Writers Society of America", mark: "\u{1F3C6}", detail: "Finalist \u00b7 for \u201cWhispers of War\u201d \u00b7 August 2026" }], more: [] },
    });
    expect(slide.big).toBeUndefined();
    expect(slide.titles?.items[0].fullDetail).toBeUndefined();
  });

  it("never says who won or what place: the placement is the member's own free text", () => {
    for (const c of [null, "Finalist", "Honorable Mention", "Gold Medal \u2014 Romance"]) {
      const slide = awardsSlide([award("Pen Prize", { category: c, work: "Fake Book" })])!;
      expect(`${slide.headline} ${slide.text}`).not.toMatch(/\b(won|win|winner|first place|small|little|only|just|wrapped|middle)\b/i);
    }
  });

  it("leaves out what is missing: a work alone, a placement alone, neither", () => {
    const detail = (a: PennedYearAward) => awardsSlide([a])?.titles?.items[0].detail;
    expect(detail(award("Pen Prize", { work: "Fake Book" }))).toBe("for \u201cFake Book\u201d \u00b7 April 2026");
    expect(detail(award("Pen Prize", { category: "Grand Prize" }))).toBe("Grand Prize \u00b7 April 2026");
    expect(detail(award("Pen Prize", { date: "not a date" }))).toBeUndefined();
    expect(awardsSlide([award("Pen Prize", { work: "Fake Book" })])?.text).toContain("\u201cFake Book\u201d");
    expect(awardsSlide(["Pen Prize"])?.text).toBe("Somebody picked out what you made and gave it an award. Take a bow, you earned it!");
  });

  it("reads the day as written: no zone shifts a first or last day of a month", () => {
    expect(monthAndYear("2026-01-01")).toBe("January 2026");
    expect(monthAndYear("2026-12-31")).toBe("December 2026");
    expect(monthAndYear("2026-08-12T00:00:00Z")).toBe("August 2026");
    expect(monthAndYear("2026-13-01")).toBe("");
    expect(monthAndYear("")).toBe("");
  });

  it("cheers one award and several awards in their own words", () => {
    expect(awardsSlide(["Pen Prize"])?.text).toMatch(/you earned it!$/);
    expect(awardsSlide(["Pen Prize", "Quill Cup"])).toMatchObject({ headline: "Look at that shelf", text: "That is a whole shelf of proof that your writing lands. Take a bow, you earned every one!" });
    // Two spellings of one award are one award, so the singular line.
    expect(awardsSlide(["Pen Prize", " pen prize "])?.text).toMatch(/you earned it!$/);
  });

  it("stacks up to three names, then and N more, with the count in the eyebrow", () => {
    expect(awardsSlide(names.slice(0, 3))).toMatchObject({ eyebrow: "Awards \u00b7 3 in all", titles: { items: names.slice(0, 3).map((text) => expect.objectContaining({ text })), more: [] } });
    expect(awardsSlide(names)).toMatchObject({ eyebrow: "Awards \u00b7 6 in all", titles: { more: ["D Prize", "E Prize", "F Prize"] } });
    expect(MAX_LISTED).toBe(4);
  });

  it("counts an exact repeat once, ignoring case and spacing, but the same award for two works twice", () => {
    const slide = awardsSlide(["Pen Prize", "  pen prize ", "PEN  PRIZE", "Quill Cup"])!;
    expect(slide.eyebrow).toBe("Awards \u00b7 2 in all");
    expect(slide.titles?.items.map((i) => i.text)).toEqual(["Pen Prize", "Quill Cup"]);
    expect(uniqueNames(["", "  ", "a", "A"])).toEqual(["a"]);
    const works = awardsSlide([award("Pen Prize", { work: "Book One" }), award("Pen Prize", { work: "book  one" }), award("Pen Prize", { work: "Book Two" }), award("Pen Prize", { category: "Finalist", work: "Book One" })])!;
    expect(works.titles?.items.map((i) => i.detail)).toEqual(["for \u201cBook One\u201d \u00b7 April 2026", "for \u201cBook Two\u201d \u00b7 April 2026", "Finalist \u00b7 for \u201cBook One\u201d \u00b7 April 2026"]);
    expect(uniqueAwards([award("  "), award("A", { category: "  " })])).toEqual([award("A")]);
  });

  it("keeps a very long name's whole text for screen readers and cuts it for the page", () => {
    const long = "The Extraordinarily Long Award For Showing Up Every Single Week Without Ever Missing One Of Them Not Even Once";
    const slide = awardsSlide([long, "Pen Prize"])!;
    expect(slide.titles?.items[0].text).toBe(shortenName(long, MAX_TITLE_LENGTH));
    expect(slide.titles?.items[0].fullText).toBe(long);
    expect(slide.titles?.items[1]).toMatchObject({ text: "Pen Prize" });
    expect(shortenName("x".repeat(MAX_NAME_LENGTH))).toBe("x".repeat(MAX_NAME_LENGTH));
  });

  it("cuts a long placement and work title in the detail line and keeps the whole line for screen readers", () => {
    const category = "Gold Medal \u2014 Historical Fiction, Adult Readers, Self-Published Division, Northern Region";
    const work = "The Remarkably Long Story of a Lighthouse Keeper Who Never Once Missed a Single Evening";
    const item = awardsSlide([award("Pen Prize", { category, work })])!.titles!.items[0];
    expect(item.detail).toBe(`${shortenName(category, 32)} \u00b7 for \u201c${shortenName(work, 40)}\u201d \u00b7 April 2026`);
    expect(item.detail).toContain("\u2026");
    expect(item.fullDetail).toBe(`${category} \u00b7 for \u201c${work}\u201d \u00b7 April 2026`);
  });

  it("sets a stack of awards a step smaller than names alone, so the detail lines fit the card", () => {
    // One award keeps the size a lone name has; two or three never go above step 2, even with short names.
    expect(awardsSlide(["Pen Prize"])?.titles?.step).toBe(titleStack(["Pen Prize"]).step);
    expect(awardsSlide(["Pen Prize", "Quill Cup"])?.titles?.step).toBe(2);
    expect(awardsSlide([award("A".repeat(60)), award("B".repeat(60)), award("C".repeat(60))])?.titles?.step).toBe(1);
  });

  it("has no awards slide with no awards", () => {
    expect(awardsSlide([])).toBeUndefined();
    expect(sentenceList(names, MAX_LISTED)).toBe("A Prize, B Prize, C Prize, D Prize and 2 more");
  });
});

describe("word-count cheers", () => {
  const ladder: [number, string][] = [
    [1, "choice to keep going"],
    [999, "choice to keep going"],
    [1_000, "did not exist before"],
    [4_999, "did not exist before"],
    [5_000, "short story"],
    [9_999, "short story"],
    [10_000, "real pages"],
    [24_999, "real pages"],
    [25_000, "novella"],
    [49_999, "novella"],
    [50_000, "whole novel"],
    [79_999, "whole novel"],
    [80_000, "long novel"],
    [250_000, "long novel"],
  ];
  it.each(ladder)("%i words earns the line with %s", (words, fragment) => {
    expect(writingCheer(words)).toContain(fragment);
  });

  it("cheers even zero words, never calls a count small, and is ordered", () => {
    expect(writingCheer(0)).toContain("choice to keep going");
    expect(WRITING_CHEERS.map((t) => t.from)).toEqual([...WRITING_CHEERS.map((t) => t.from)].sort((a, b) => a - b));
    expect(WRITING_CHEERS.every((t) => !/\b(small|little|only|just)\b/i.test(t.line))).toBe(true);
    expect(new Set(WRITING_CHEERS.map((t) => t.line)).size).toBe(WRITING_CHEERS.length);
  });

  it("puts the cheer after the days in the writing slide", () => {
    const slide = buildSlides({ ...computePenned(input()), writing: { words: 60_000, days: 3, projects: 1, topProject: null } }, "Ada").find((s) => s.kind === "writing")!;
    expect(slide.text).toBe("All told, that is a whole novel's worth.");
  });
});

describe("member copy that never undersells", () => {
  it("avoids small, little, only, just and small wins in the quiet and greeting slides", () => {
    const quiet = buildSlides(computePenned(input({ firstJoinedAt: null })), "Ada").find((s) => s.kind === "quiet")!;
    expect(`${quiet.headline} ${quiet.text}`).not.toMatch(/\b(small|little|only|just|much)\b/i);
    const intro = buildSlides(computePenned(input()), "Ada")[0];
    expect(intro.text).not.toMatch(/small win/i);
  });
});


describe("the streak while the year is still running", () => {
  // Every Monday from 5 January to 21 December 2026: 51 weeks in a row, and the year (with its 53 Monday weeks) is not over.
  const mondays = Array.from({ length: 51 }, (_, i) => new Date(Date.UTC(2026, 0, 5 + i * 7, 15)).toISOString());
  const rows = mondays.map((t, i) => att(`p${i}`, t));
  const streak = (now: string, attendance = rows) => buildSlides(computePenned(input({ now: new Date(now), attendance })), "Ada").find((s) => s.kind === "streak")!;

  it("says so far, and that the year is not over, while the year runs", () => {
    const slide = streak("2026-12-23T15:00:00Z");
    expect(slide).toMatchObject({ big: "51", unit: "weeks in a row so far" });
    expect(slide.text).toMatch(/And the year is not over yet, so this can still grow\.$/);
    expect(slide.chart?.caption).toBe("Every week of your year so far. A week counts once you join a prickle in it. The big dots are your longest run.");
    expect(slide.chart?.alt).toMatch(/weeks so far\. Your longest run, 51 weeks in a row so far, is marked\.$/);
  });

  it("drops the so far once the year is over, and states the week rule", () => {
    const slide = streak("2027-01-02T15:00:00Z");
    expect(slide).toMatchObject({ big: "51", unit: "weeks in a row" });
    expect(slide.text).not.toMatch(/not over yet|so far/);
    expect(slide.chart?.caption).toBe("Every week of your year. A week counts once you join a prickle in it. The big dots are your longest run.");
    expect(slide.chart?.alt).not.toMatch(/so far/);
  });

  it("is still running at 11:30 pm Eastern on 31 December and over at 12:30 am on 1 January", () => {
    const last = att("last", "2026-12-31T21:00:00Z");
    expect(computePenned(input({ now: new Date("2027-01-01T04:30:00Z"), attendance: [...rows, last] })).inProgress).toBe(true);
    expect(computePenned(input({ now: new Date("2027-01-01T05:30:00Z"), attendance: [...rows, last] })).inProgress).toBe(false);
    // The longest run of the year ended before the last week, so neither is "so far".
    expect(streak("2027-01-01T04:30:00Z").unit).toBe("weeks in a row");
    expect(streak("2027-01-01T05:30:00Z").unit).toBe("weeks in a row");
  });

  it("is not in progress before the year starts or in a year long past", () => {
    expect(computePenned(input({ year: 2027, now: new Date("2026-12-31T15:00:00Z") })).inProgress).toBe(false);
    expect(computePenned(input({ year: 2026, now: new Date("2028-06-01T15:00:00Z") })).inProgress).toBe(false);
  });

  it("counts the partly-in-the-year first and last weeks like any other, and not a prickle from the other year", () => {
    // 1 January 2026 is a Thursday: its week began on Monday 29 December. A prickle that Thursday and one on Monday 5 January are two weeks in a row.
    const first = computePenned(input({ attendance: [att("a", "2026-01-01T15:00:00Z"), att("b", "2026-01-05T15:00:00Z")] }));
    expect(first.streakWeeks).toBe(2);
    expect(first.streakStrip?.slice(0, 2)).toEqual([2, 2]);
    // The same week's Wednesday, 31 December 2025, is last year's: it neither makes the streak nor shows in the strip.
    const lastYear = computePenned(input({ attendance: [att("a", "2025-12-31T21:00:00Z"), att("b", "2026-01-05T15:00:00Z")] }));
    expect(lastYear.streakWeeks).toBeNull();
    // The last week runs from Monday 28 December: a prickle on 31 December counts for 2026, one on 1 January 2027 does not.
    const end = computePenned(input({ now: new Date("2027-01-02T15:00:00Z"), attendance: [att("a", "2026-12-21T15:00:00Z"), att("b", "2026-12-31T21:00:00Z"), att("c", "2027-01-04T15:00:00Z")] }));
    expect(end.streakWeeks).toBe(2);
    expect(end.streakStrip?.at(-1)).toBe(2);
  });
});

describe("the writing line: the total first, the cheer about the total", () => {
  const text = (writing: { words: number; days: number; projects: number; topProject: string | null }) =>
    buildSlides({ ...computePenned(input()), writing }, "Ada").find((s) => s.kind === "writing")!.text;

  it("says the days and the projects, then the cheer, then the biggest share", () => {
    expect(text({ words: 60_000, days: 41, projects: 3, topProject: "Ada's Novel" })).toBe("Over 41 days, across 3 projects. All told, that is a whole novel's worth. Your biggest share went into Ada's Novel.");
  });

  it("puts the biggest share after the cheer, so the cheer cannot read as about that one project", () => {
    const line = text({ words: 60_000, days: 41, projects: 3, topProject: "Ada's Novel" });
    expect(line.indexOf("whole novel")).toBeLessThan(line.indexOf("Ada's Novel"));
    expect(line).toMatch(/projects\. All told/);
  });

  it("says all of it went into the one project, then the cheer", () => {
    expect(text({ words: 60_000, days: 41, projects: 1, topProject: "Ada's Novel" })).toBe("Over 41 days, all of it went into Ada's Novel. All told, that is a whole novel's worth.");
    // A total entered on one day is not "on 1 day": the words are the news.
    expect(text({ words: 500, days: 1, projects: 1, topProject: "Ada's Novel" })).toBe("All of it went into Ada's Novel. Every one of those words was a choice to keep going.");
    expect(text({ words: 81_000, days: 1, projects: 1, topProject: "The Howl of War" })).toBe("All of it went into The Howl of War. All told, that is a long novel's worth of words.");
    expect(text({ words: 60_000, days: 4, projects: 1, topProject: "Ada's Novel" })).not.toMatch(/day/);
  });

  it("leaves the title out when it is not known, for one project and for several", () => {
    expect(text({ words: 6_000, days: 12, projects: 1, topProject: null })).toBe("Over 12 days. All told, that is a short story's worth of words.");
    expect(text({ words: 6_000, days: 12, projects: 2, topProject: null })).toBe("Over 12 days, across 2 projects. All told, that is a short story's worth of words.");
    expect(text({ words: 6_000, days: 3, projects: 2, topProject: null })).toBe("Across 2 projects. All told, that is a short story's worth of words.");
  });
});

describe("the slide of retreats and programs", () => {
  const badge = (name: string, over: Partial<PennedYearBadge> = {}): PennedYearBadge => ({ name, icon: "🏕️", category: "retreat", setting: null, ...over });
  const program = (name: string, over: Partial<PennedYearProgram> = {}): PennedYearProgram => ({ kind: "program", name, icon: "🎓", completed: false, badge: false, ...over });
  const course = (name: string): PennedYearProgram => program(name, { kind: "course", icon: "📚" });
  const slidesFor = (badges: PennedYearBadge[], programs: PennedYearProgram[] = []) => buildSlides({ ...computePenned(input()), badges: badges.length ? badges : null, programs: programs.length ? programs : null }, "Ada");
  const slideFor = (badges: PennedYearBadge[], programs: PennedYearProgram[] = []) => slidesFor(badges, programs).find((s) => s.kind === "retreats")!;
  /** Words that would claim a finish, or say where in the program someone is. */
  const FORBIDDEN = /\bfinish(ed|ing)?\b|complet|earned|middle|halfway|partway|underway|still going|part of|yours to keep/i;

  it("shows retreats alone as chips, with the count only in the eyebrow", () => {
    const slide = slideFor([badge("Spring Gathering"), badge("Autumn Gathering"), badge("Winter Gathering")]);
    expect(slide).toMatchObject({ kind: "retreats", tone: "dusk", eyebrow: "Retreats · 3 retreats", headline: "Wherever we gathered, you came" });
    expect(slide.big).toBeUndefined();
    expect(slide.badges?.items.map((i) => i.name)).toEqual(["Spring Gathering", "Autumn Gathering", "Winter Gathering"]);
    expect(slide.badges?.items[0]).toMatchObject({ icon: "🏕️", category: "retreat" });
    expect(slide.badges?.more).toEqual([]);
    expect(slide.text).toBe("3 retreats. You showed up for every one of them, and the community is better for having you in it. Wear them proudly!");
  });

  it("has no count in the eyebrow for one retreat, and no count sentence either", () => {
    const slide = slideFor([badge("Spring Gathering")]);
    expect(slide.eyebrow).toBe("Retreats");
    expect(slide.text).toBe("You showed up, and the community is better for having you in it. Wear it proudly!");
  });

  it("splits in person and virtual from the event's type, never from the name", () => {
    const text = (badges: PennedYearBadge[]) => slideFor(badges).text;
    expect(text([badge("Online Name", { setting: "in_person" }), badge("Another", { setting: "virtual" }), badge("Third", { setting: "virtual" })])).toMatch(/^1 in-person retreat and 2 virtual retreats\. /);
    // One retreat is cheered, not counted: no "1 virtual retreat".
    expect(text([badge("Virtual Retreat Name", { setting: "in_person" })])).toBe("You showed up, and the community is better for having you in it. Wear it proudly!");
    expect(text([badge("Plain", { setting: "virtual" })])).toBe("You showed up, and the community is better for having you in it. Wear it proudly!");
  });

  it("never lets the split disagree with the chips: a retreat with no event type turns it into a plain count", () => {
    const slide = slideFor([badge("A", { setting: "virtual" }), badge("B"), badge("C", { setting: "in_person" })]);
    expect(slide.text).toMatch(/^3 retreats\. /);
    expect(slide.text).not.toMatch(/in-person|virtual/);
  });

  it("counts every retreat in the split, the ones behind 'and N more' too, and never a program", () => {
    const retreats = ["A", "B", "C", "D", "E"].map((n, i) => badge(`${n} Gathering`, { setting: i < 2 ? "in_person" : "virtual" }));
    const slide = slideFor(retreats, [program("Memoir Sprint"), program("Outline Studio"), course("Craft Course")]);
    expect(MAX_BADGE_CHIPS).toBe(6);
    expect(slide.badges?.items.map((i) => i.name)).toEqual(["A Gathering", "B Gathering", "C Gathering", "D Gathering", "E Gathering", "Memoir Sprint"]);
    expect(slide.badges?.more).toEqual(["Outline Studio", "Craft Course"]);
    expect(slide.text).toMatch(/^2 in-person retreats and 3 virtual retreats\. /);
    expect(slide.eyebrow).toBe("Retreats, programs and courses · 8 in all");
  });

  it("cuts a very long name for the page and keeps the whole name for a screen reader", () => {
    const long = "The Extraordinarily Long Gathering Name That Goes On And On";
    expect(badgeChips([badge(long)]).items[0]).toEqual({ name: shortenName(long), icon: "🏕️", category: "retreat", fullName: long });
  });

  it("counts a badge twice spelled once", () => {
    expect(uniqueBadges([badge("Spring"), badge(" spring "), badge(""), badge("Autumn")]).map((b) => b.name)).toEqual(["Spring", "Autumn"]);
    expect(slideFor([badge("Spring"), badge("SPRING")]).eyebrow).toBe("Retreats");
  });

  it("celebrates the yes of a program joined, with a headline that names it and no word about finishing", () => {
    const slide = slideFor([], [program("Memoir Sprint")]);
    expect(slide).toMatchObject({ kind: "retreats", eyebrow: "Programs", headline: "You said yes to the Memoir Sprint" });
    expect(slide.text).toBe("You didn't just wish for the book. You signed up for it. Every Finisher starts with a yes like that one.");
    expect(slide.badges?.items).toEqual([{ name: "Memoir Sprint", icon: "🎓", category: "course" }]);
    expect(`${slide.headline} ${slide.text} ${slide.eyebrow}`).not.toMatch(FORBIDDEN);
  });

  it("lists several programs once each, in the same wording", () => {
    const slide = slideFor([], [program("Memoir Sprint"), program("The Outline Studio"), program("Memoir Sprint")]);
    expect(slide.eyebrow).toBe("Programs · 2 in all");
    expect(slide.headline).toBe("You said yes to 2 programs");
    expect(slide.text).toBe("The Memoir Sprint and The Outline Studio. You didn't just wish for the book. You signed up for it. Every Finisher starts with a yes like that one.");
    expect(slide.badges?.items).toHaveLength(2);
    expect(`${slide.headline} ${slide.text}`).not.toMatch(FORBIDDEN);
  });

  it("says a program was finished only when a person recorded it", () => {
    expect(slideFor([], [program("Memoir Sprint", { completed: true, badge: true })])).toMatchObject({ headline: "You finished the Memoir Sprint", text: "You followed through on a big promise to your writing. Wear it proudly!" });
    const mixed = slideFor([], [program("Memoir Sprint", { completed: true, badge: true }), program("Outline Studio")]);
    expect(mixed.headline).toBe("You said yes to 2 programs");
    expect(mixed.text).toBe("You finished the Memoir Sprint and said yes to the Outline Studio. Every Finisher starts with a yes like that one.");
    const many = slideFor([], [program("Memoir Sprint", { completed: true }), program("Outline Studio", { completed: true })]);
    expect(many.headline).toBe("You finished 2 programs");
  });

  it("says the same words whatever state the program is in", () => {
    const running = slideFor([], [program("Memoir Sprint", { badge: false })]);
    const ended = slideFor([], [program("Memoir Sprint", { badge: true })]);
    expect(ended.headline).toBe(running.headline);
    expect(ended.text).toBe(running.text);
  });

  it("puts one retreat and one program together under a headline about the big things", () => {
    const slide = slideFor([badge("Spring Gathering", { setting: "in_person" })], [program("Memoir Sprint")]);
    expect(slide).toMatchObject({ eyebrow: "Retreats and programs · 2 in all", headline: "You showed up for the big things" });
    expect(slide.text).toBe("You also said yes to the Memoir Sprint. Every Finisher starts with a yes like that one.");
    expect(slide.badges?.items.map((i) => [i.name, i.category])).toEqual([["Spring Gathering", "retreat"], ["Memoir Sprint", "course"]]);
    expect(slide.text).not.toMatch(FORBIDDEN);
  });

  it("reads right for three retreats and a program, and counts the retreats only", () => {
    const slide = slideFor([badge("A", { setting: "in_person" }), badge("B", { setting: "virtual" }), badge("C", { setting: "virtual" })], [program("Memoir Sprint")]);
    expect(slide.eyebrow).toBe("Retreats and programs · 4 in all");
    expect(slide.text).toBe("1 in-person retreat and 2 virtual retreats. You also said yes to the Memoir Sprint. Every Finisher starts with a yes like that one.");
  });

  it("has a recorded program in the sentence of retreats too", () => {
    expect(slideFor([badge("A"), badge("B")], [program("Memoir Sprint", { completed: true })]).text).toBe("2 retreats. You also finished the Memoir Sprint. Big things, all of them. Wear them proudly!");
    expect(slideFor([badge("A")], [program("Memoir Sprint", { completed: true }), program("Outline Studio")]).text).toBe("You also finished the Memoir Sprint and said yes to the Outline Studio. Every Finisher starts with a yes like that one.");
  });

  it("calls a bought course a yes too, and never a completion", () => {
    const only = slideFor([], [course("The Craft Course")]);
    expect(only).toMatchObject({ eyebrow: "Courses", headline: "You said yes to The Craft Course" });
    expect(only.badges?.items[0]).toMatchObject({ icon: "📚", category: "course" });
    expect(`${only.headline} ${only.text}`).not.toMatch(FORBIDDEN);
    expect(slideFor([], [course("The Craft Course"), course("A Second Course")]).headline).toBe("You said yes to 2 courses");
    const both = slideFor([], [course("The Craft Course"), program("Memoir Sprint")]);
    expect(both).toMatchObject({ eyebrow: "Programs and courses · 2 in all", headline: "You said yes to 2 big things" });
  });

  it("keeps the general badges slide only for other categories, and never splits retreats there", () => {
    const slides = slidesFor([badge("Spring", { setting: "virtual" }), badge("Steady", { category: "milestone", icon: "⭐" })]);
    expect(slides.find((s) => s.kind === "retreats")).toMatchObject({ eyebrow: "Retreats", text: expect.not.stringMatching(/\d/) });
    const general = slides.find((s) => s.kind === "badges")!;
    expect(general).toMatchObject({ eyebrow: "Shiny things", headline: "Something to be proud of", text: "You earned this one, and it shows. Well earned!" });
    expect(general.badges?.items.map((i) => i.name)).toEqual(["Steady"]);
    const only = slidesFor([badge("Steady", { category: "milestone" }), badge("Founding", { category: "special" })]);
    expect(only.find((s) => s.kind === "retreats")).toBeUndefined();
    expect(only.find((s) => s.kind === "badges")).toMatchObject({ eyebrow: "Shiny things · 2 badges", text: "Every one of these was earned by you. Well earned!" });
  });

  it("puts the retreats slide before the general badges slide", () => {
    const kinds = slidesFor([badge("Spring"), badge("Steady", { category: "milestone" })], [program("Memoir Sprint")]).map((s) => s.kind);
    expect(kinds.indexOf("retreats")).toBeLessThan(kinds.indexOf("badges"));
  });

  it("keeps the badges in the order they were awarded in the year", () => {
    const w = computePenned(
      input({
        badges: [
          { name: "Late", icon: "x", category: "retreat", setting: null, firstAwardedAt: "2026-09-01", lastAwardedAt: "2026-09-01" },
          { name: "Early", icon: "x", category: "retreat", setting: null, firstAwardedAt: "2026-02-01T15:00:00Z", lastAwardedAt: "2026-02-01T15:00:00Z" },
          { name: "Leveled", icon: "x", category: "retreat", setting: null, firstAwardedAt: "2025-02-01", lastAwardedAt: "2026-05-01" },
        ],
      }),
    );
    expect(w.badges?.map((b) => b.name)).toEqual(["Early", "Leveled", "Late"]);
  });
});

describe("which programs and courses count for a year", () => {
  const prog = (over: Partial<PennedProgramInput> = {}): PennedProgramInput => ({ id: "prog_1", name: "Memoir Sprint", icon: null, hasBadge: true, cohorts: [], recordedAt: [], ...over });
  const programsOf = (programs: PennedProgramInput[], courses: PennedCourseInput[] = [], over: Partial<PennedInput> = {}) => computePenned(input({ programs, courses, ...over })).programs;

  it("counts a cohort that started in the year, running or ended, as the same yes", () => {
    const running = programsOf([prog({ cohorts: [{ startsAt: "2026-10-05", expiresAt: "2027-04-05" }] })]);
    const ended = programsOf([prog({ cohorts: [{ startsAt: "2026-02-01", expiresAt: "2026-08-01" }] })]);
    expect(running).toEqual([{ kind: "program", name: "Memoir Sprint", icon: "🎓", completed: false, badge: false }]);
    expect(ended).toEqual([{ kind: "program", name: "Memoir Sprint", icon: "🎓", completed: false, badge: true }]);
  });

  it("counts a cohort of an earlier year that ended in the year, and leaves out one that only spans it or has not begun", () => {
    expect(programsOf([prog({ cohorts: [{ startsAt: "2025-10-05", expiresAt: "2026-04-05" }] })])).toHaveLength(1);
    expect(programsOf([prog({ cohorts: [{ startsAt: "2025-10-05", expiresAt: "2027-04-05" }] })])).toBeNull();
    expect(programsOf([prog({ cohorts: [{ startsAt: "2027-01-05", expiresAt: "2027-07-05" }] })])).toBeNull();
    expect(programsOf([prog({ cohorts: [{ startsAt: "2024-10-05", expiresAt: "2025-04-05" }] })])).toBeNull();
  });

  it("takes the year edges as calendar dates, 1 January to 31 December", () => {
    expect(programsOf([prog({ cohorts: [{ startsAt: "2026-12-31", expiresAt: "2027-06-30" }] })])).toHaveLength(1);
    expect(programsOf([prog({ cohorts: [{ startsAt: "2025-07-01", expiresAt: "2025-12-31" }] })])).toBeNull();
    expect(programsOf([prog({ cohorts: [{ startsAt: "2025-07-01", expiresAt: "2026-01-01" }] })])).toHaveLength(1);
  });

  it("shows a program once however many of its cohorts count, and takes its icon from the badge type", () => {
    const found = programsOf([prog({ icon: "🌱", cohorts: [{ startsAt: "2026-01-10", expiresAt: "2026-03-10" }, { startsAt: "2026-05-10", expiresAt: "2026-07-10" }] })]);
    expect(found).toEqual([{ kind: "program", name: "Memoir Sprint", icon: "🌱", completed: false, badge: true }]);
  });

  it("holds a badge only for a program that has a badge type, and only once a cohort of the year has ended", () => {
    const cohorts = [{ startsAt: "2026-02-01", expiresAt: "2026-08-01" }];
    expect(programsOf([prog({ hasBadge: false, cohorts })])?.[0].badge).toBe(false);
    expect(programsOf([prog({ cohorts: [{ startsAt: "2026-02-01", expiresAt: "2026-12-28" }] })])?.[0].badge).toBe(true);
    expect(programsOf([prog({ cohorts: [{ startsAt: "2026-02-01", expiresAt: "2026-12-29" }] })])?.[0].badge).toBe(false);
  });

  it("calls a program completed only for a row a person recorded in the year", () => {
    const recorded = programsOf([prog({ recordedAt: ["2026-05-20T12:00:00Z"] })]);
    expect(recorded).toEqual([{ kind: "program", name: "Memoir Sprint", icon: "🎓", completed: true, badge: true }]);
    expect(programsOf([prog({ recordedAt: ["2025-05-20"] })])).toBeNull();
    expect(programsOf([prog({ recordedAt: ["2026-01-01T03:00:00Z"] })])).toBeNull();
    expect(programsOf([prog({ recordedAt: ["2026-01-01T05:00:00Z"] })])).toHaveLength(1);
    expect(programsOf([prog({ recordedAt: ["2026-03-01"], cohorts: [{ startsAt: "2026-02-01", expiresAt: "2026-08-01" }] })])).toHaveLength(1);
  });

  it("lists them in the order they began, then by name", () => {
    const found = programsOf([
      prog({ id: "b", name: "Late Program", cohorts: [{ startsAt: "2026-09-01", expiresAt: "2027-01-31" }] }),
      prog({ id: "a", name: "Early Program", cohorts: [{ startsAt: "2026-02-01", expiresAt: "2026-06-01" }] }),
      prog({ id: "c", name: "Another Early", cohorts: [{ startsAt: "2026-02-01", expiresAt: "2026-06-01" }] }),
    ]);
    expect(found?.map((p) => p.name)).toEqual(["Another Early", "Early Program", "Late Program"]);
  });

  it("counts a bought course for the Eastern year its access began, and never as completed", () => {
    expect(programsOf([], [{ title: "The Craft Course", startsAt: "2026-05-08T19:18:00Z" }])).toEqual([{ kind: "course", name: "The Craft Course", icon: "📚", completed: false, badge: false }]);
    expect(programsOf([], [{ title: "Old", startsAt: "2026-01-01T04:30:00Z" }])).toBeNull();
    expect(programsOf([], [{ title: "Edge", startsAt: "2026-01-01T05:00:00Z" }])).toHaveLength(1);
    expect(programsOf([], [{ title: "Next", startsAt: "2027-01-01T04:59:00Z" }])).toHaveLength(1);
    expect(programsOf([], [{ title: "Next", startsAt: "2027-01-01T05:00:00Z" }])).toBeNull();
  });

  it("is something to show on its own: a member with only a program or only a retreat is not told they had a quiet year", () => {
    const onlyProgram = computePenned(input({ programs: [prog({ cohorts: [{ startsAt: "2026-10-05", expiresAt: "2027-04-05" }] })] }));
    expect(hasAnythingToShow(onlyProgram)).toBe(true);
    expect(buildSlides(onlyProgram, "Ada").map((s) => s.kind)).toEqual(["intro", "retreats", "tenure", "share"]);
    const onlyRetreat = computePenned(input({ badges: [{ name: "Spring", icon: "x", category: "retreat", setting: null, firstAwardedAt: "2026-05-01", lastAwardedAt: "2026-05-01" }] }));
    expect(hasAnythingToShow(onlyRetreat)).toBe(true);
    expect(buildSlides(onlyRetreat, "Ada").map((s) => s.kind)).toEqual(["intro", "retreats", "tenure", "share"]);
    const onlyCourse = computePenned(input({ courses: [{ title: "The Craft Course", startsAt: "2026-05-08T19:18:00Z" }] }));
    expect(hasAnythingToShow(onlyCourse)).toBe(true);
    expect(hasAnythingToShow(computePenned(input()))).toBe(false);
  });

  it("gives the slides and the share count one definition of the badges of the year", () => {
    const retreat = (name: string) => ({ name, icon: "x", category: "retreat", setting: null, firstAwardedAt: "2026-05-01", lastAwardedAt: "2026-05-01" });
    const ended = prog({ cohorts: [{ startsAt: "2026-02-01", expiresAt: "2026-08-01" }] });
    const w = computePenned(input({ badges: [retreat("A"), retreat("B"), retreat("C")], programs: [ended] }));
    const slide = buildSlides(w, "Ada").find((s) => s.kind === "retreats")!;
    expect(slide.badges!.items.length + slide.badges!.more.length).toBe(4);
    expect(bigThingsCounts(w)).toEqual({ retreats: 3, programs: 1, courses: 0 });
    const running = computePenned(input({ badges: [retreat("A"), retreat("B"), retreat("C")], programs: [prog({ cohorts: [{ startsAt: "2026-10-05", expiresAt: "2027-04-05" }] })] }));
    expect(bigThingsCounts(running)).toEqual({ retreats: 3, programs: 1, courses: 0 });
    expect(buildSlides(running, "Ada").find((s) => s.kind === "retreats")!.badges!.items).toHaveLength(4);
  });
});

describe("celebrating what is worth celebrating (streak, words, retreats)", () => {
  const strip = (cells: number[], longest: number, overrides: Partial<PennedYear> = {}) => {
    const w = { ...computePenned(input()), streakWeeks: longest, streakStrip: cells, inProgress: true, ...overrides } as PennedYear;
    return buildSlides(w, "Ada").find((s) => s.kind === "streak")!;
  };
  const weeks = (n: number, lit: number[], run: number[] = []) => Array.from({ length: n }, (_, i) => (run.includes(i) ? 2 : lit.includes(i) ? 1 : 0));

  it("says so far and can still grow only for a run that reaches the latest week", () => {
    const running = strip(weeks(20, [2, 5], [16, 17, 18, 19, ]), 4);
    expect(running.unit).toMatch(/so far|showed up/);
    const ended = strip(weeks(20, [3, 6, 9, 12, 15, 18], [0, 1, 2]), 12);
    expect(ended.unit).toBe("weeks in a row");
    expect(ended.text).not.toMatch(/not over yet|still grow/);
    const longRunning = strip(weeks(30, [], Array.from({ length: 12 }, (_, i) => 18 + i)), 12);
    expect(longRunning).toMatchObject({ unit: "weeks in a row so far" });
    expect(longRunning.text).toMatch(/still grow/);
  });

  it("cheers the weeks showed up when the longest run is short, and the streak when it is long", () => {
    const short = strip(weeks(40, [3, 6, 9, 12, 15, 18, 21, 24], [30, 31, 32]), 3, { inProgress: false });
    expect(short).toMatchObject({ eyebrow: "Coming back", headline: "You kept coming back", big: "11", unit: "weeks you showed up" });
    expect(short.text).toMatch(/kept sitting back down/);
    expect(short.chart).toBeDefined();
    const long = strip(weeks(40, [], Array.from({ length: 8 }, (_, i) => 10 + i)), 8, { inProgress: false });
    expect(long).toMatchObject({ headline: "Your longest streak", big: "8" });
    // Too few weeks to cheer: the short streak slide stays as it was.
    expect(strip(weeks(40, [3], [10, 11]), 2, { inProgress: false })).toMatchObject({ headline: "Your longest streak", big: "2" });
  });
});
