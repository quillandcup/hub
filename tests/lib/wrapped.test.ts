import { describe, expect, it } from "vitest";
import { buildSlides, computeWrapped, hasAnythingToShow, hourLabel, sentenceList, wrappedYears, yearBounds, type WrappedAttendance, type WrappedInput } from "@/lib/wrapped";

// Eastern is UTC-5 in winter and UTC-4 in summer: 2026-01-01T05:00:00Z is the first instant of the Eastern year.
const NOW = new Date("2026-12-28T15:00:00Z");

const att = (prickleId: string, joinTime: string, prickleStartTime: string | null = joinTime): WrappedAttendance => ({ prickleId, joinTime, prickleStartTime, typeName: "Writing" });

function input(overrides: Partial<WrappedInput> = {}): WrappedInput {
  return {
    year: 2026,
    now: NOW,
    firstJoinedAt: "2024-03-10",
    attendance: [],
    hostedPrickleIds: [],
    entries: [],
    projectTitles: new Map(),
    badges: [],
    milestones: [],
    awards: [],
    ...overrides,
  };
}

describe("yearBounds", () => {
  it("is the Eastern calendar year, not the server's", () => {
    expect(yearBounds(2026).start.toISOString()).toBe("2026-01-01T05:00:00.000Z");
    expect(yearBounds(2026).end.toISOString()).toBe("2027-01-01T05:00:00.000Z");
  });
});

describe("wrappedYears", () => {
  it("runs from the first year of data to the current Eastern year", () => {
    expect(wrappedYears(new Date("2026-12-20T12:00:00Z"))).toEqual([2026]);
    expect(wrappedYears(new Date("2028-02-01T12:00:00Z"))).toEqual([2026, 2027, 2028]);
  });
  it("is still the old year until midnight Eastern on New Year's Day", () => {
    expect(wrappedYears(new Date("2027-01-01T04:30:00Z"))).toEqual([2026]);
    expect(wrappedYears(new Date("2027-01-01T05:30:00Z"))).toEqual([2026, 2027]);
  });
});

describe("prickles", () => {
  it("counts distinct prickles, not attendance rows (a leave and rejoin is one)", () => {
    const w = computeWrapped(
      input({ attendance: [att("p1", "2026-03-02T15:00:00Z"), att("p1", "2026-03-02T15:40:00Z", "2026-03-02T15:00:00Z"), att("p2", "2026-03-03T15:00:00Z")] }),
    );
    expect(w.prickles).toEqual({ count: 2, days: 2 });
  });

  it("puts 11:48 pm on 31 December in the old year and 12:10 am on 1 January in the new one", () => {
    const lastYear = att("old", "2026-01-01T04:48:00Z"); // 11:48 pm on 31 December, Eastern
    const first = att("new", "2026-01-01T05:10:00Z"); // 12:10 am Jan 1 Eastern
    const w = computeWrapped(input({ attendance: [lastYear, first] }));
    expect(w.prickles?.count).toBe(1);
  });

  it("ends the year at midnight Eastern too", () => {
    const inside = att("a", "2027-01-01T04:50:00Z"); // 11:50 pm Dec 31 Eastern
    const outside = att("b", "2027-01-01T05:10:00Z"); // 12:10 am Jan 1 Eastern
    expect(computeWrapped(input({ attendance: [inside, outside] })).prickles?.count).toBe(1);
  });

  it("counts a late evening prickle on the Eastern day, not the UTC one", () => {
    const w = computeWrapped(input({ attendance: [att("a", "2026-03-04T02:30:00Z"), att("b", "2026-03-04T21:00:00Z")] }));
    // 2026-03-04T02:30Z is 9:30 pm on 3 March Eastern: two different days.
    expect(w.prickles?.days).toBe(2);
  });

  it("has no prickles section for a member with none", () => {
    const w = computeWrapped(input());
    expect(w.prickles).toBeNull();
    expect(w.rhythm).toBeNull();
    expect(w.streakWeeks).toBeNull();
  });
});

describe("favorite day and hour", () => {
  it("needs a few prickles before it says anything", () => {
    const w = computeWrapped(input({ attendance: [att("a", "2026-03-02T15:00:00Z"), att("b", "2026-03-09T15:00:00Z")] }));
    expect(w.rhythm).toBeNull();
  });

  it("is the most common Eastern weekday and hour of the prickle's start", () => {
    // Mondays at 10 am Eastern (EDT after 8 March, so 14:00Z), once on a Tuesday.
    const w = computeWrapped(
      input({
        attendance: [att("a", "2026-04-06T14:02:00Z", "2026-04-06T14:00:00Z"), att("b", "2026-04-13T14:01:00Z", "2026-04-13T14:00:00Z"), att("c", "2026-04-20T14:00:00Z", "2026-04-20T14:00:00Z"), att("d", "2026-04-14T18:00:00Z", "2026-04-14T18:00:00Z")],
      }),
    );
    expect(w.rhythm).toEqual({ weekday: "Monday", hour: 10 });
  });

  it("uses Eastern across the daylight saving change (the same 10 am before and after)", () => {
    const w = computeWrapped(
      input({
        attendance: [
          att("a", "2026-03-02T15:00:00Z", "2026-03-02T15:00:00Z"), // Monday 10 am EST
          att("b", "2026-03-09T14:00:00Z", "2026-03-09T14:00:00Z"), // Monday 10 am EDT
          att("c", "2026-11-02T15:00:00Z", "2026-11-02T15:00:00Z"), // Monday 10 am EST again
        ],
      }),
    );
    expect(w.rhythm).toEqual({ weekday: "Monday", hour: 10 });
  });

  it("breaks a tie the same way whatever order the rows come in", () => {
    const rows = [att("a", "2026-04-06T14:00:00Z"), att("b", "2026-04-07T14:00:00Z"), att("c", "2026-04-08T14:00:00Z")];
    expect(computeWrapped(input({ attendance: rows })).rhythm?.weekday).toBe("Monday");
    expect(computeWrapped(input({ attendance: [...rows].reverse() })).rhythm?.weekday).toBe("Monday");
  });
});

describe("streak", () => {
  it("is the longest run of weeks in a row with a prickle", () => {
    const w = computeWrapped(
      input({ attendance: ["2026-03-02", "2026-03-09", "2026-03-16", "2026-04-13", "2026-04-20"].map((d, i) => att(`p${i}`, `${d}T15:00:00Z`)) }),
    );
    expect(w.streakWeeks).toBe(3);
  });
  it("is left out when it is a single week", () => {
    expect(computeWrapped(input({ attendance: [att("a", "2026-03-02T15:00:00Z")] })).streakWeeks).toBeNull();
  });
});

describe("hosting", () => {
  it("counts hosted prickles the member was at, not no-shows or ones they never joined", () => {
    const w = computeWrapped(input({ attendance: [att("h1", "2026-03-02T15:00:00Z"), att("p2", "2026-03-03T15:00:00Z")], hostedPrickleIds: ["h1", "h2"] }));
    expect(w.hosted).toBe(1);
  });
  it("is left out when none", () => {
    expect(computeWrapped(input({ attendance: [att("p2", "2026-03-03T15:00:00Z")] })).hosted).toBeNull();
  });
});

describe("writing", () => {
  const entry = (project_id: string, entry_date: string, amount: number, mode = "delta", measure = "words") => ({ project_id, entry_date, measure, mode, amount });

  it("adds up word additions in the year only, never running totals", () => {
    const w = computeWrapped(
      input({
        entries: [entry("p1", "2026-01-01", 500), entry("p1", "2026-06-01", 1500), entry("p1", "2026-06-01", 90000, "set_total"), entry("p1", "2025-12-31", 700), entry("p1", "2027-01-01", 900), entry("p1", "2026-06-02", 20, "delta", "pages")],
        projectTitles: new Map([["p1", "Ada's Novel"]]),
      }),
    );
    expect(w.writing).toEqual({ words: 2000, days: 2, projects: 1, topProject: "Ada's Novel" });
  });

  it("names the project with the most words, and counts projects", () => {
    const w = computeWrapped(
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
    expect(computeWrapped(input({ entries: [entry("p1", "2025-06-01", 500)] })).writing).toBeNull();
  });
});

describe("milestones, badges, awards", () => {
  it("counts confirmed finish lines dated in the year only", () => {
    const w = computeWrapped(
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
    const w = computeWrapped(
      input({
        badges: [
          { name: "Early Bird", firstAwardedAt: "2026-01-01T05:30:00Z", lastAwardedAt: null },
          { name: "Last Year", firstAwardedAt: "2026-01-01T04:30:00Z", lastAwardedAt: "2026-01-01T04:30:00Z" },
          { name: "Leveled Up", firstAwardedAt: "2025-02-01T00:00:00Z", lastAwardedAt: "2026-09-01" },
          { name: "Undated", firstAwardedAt: null, lastAwardedAt: null },
        ],
      }),
    );
    expect(w.badges).toEqual(["Early Bird", "Leveled Up"]);
  });

  it("lists awards dated in the year", () => {
    const w = computeWrapped(input({ awards: [{ award_name: "Pen Prize", award_date: "2026-04-01" }, { award_name: "Old Prize", award_date: "2025-04-01" }] }));
    expect(w.awards).toEqual(["Pen Prize"]);
  });
});

describe("tenure", () => {
  it("counts whole years as of today while the year is running", () => {
    expect(computeWrapped(input({ firstJoinedAt: "2024-03-10" })).tenure).toMatchObject({ joinedThisYear: false, years: 2, since: "March 2024" });
  });
  it("counts to the end of a finished year", () => {
    const w = computeWrapped(input({ year: 2026, now: new Date("2028-06-01T12:00:00Z"), firstJoinedAt: "2025-12-31T23:00:00-05:00" }));
    expect(w.tenure).toMatchObject({ years: 1, months: 12 });
  });
  it("knows a member who joined this year", () => {
    expect(computeWrapped(input({ firstJoinedAt: "2026-02-14" })).tenure).toMatchObject({ joinedThisYear: true, years: 0, months: 10 });
  });
  it("is left out for someone who has not joined yet in that year, or has no date", () => {
    expect(computeWrapped(input({ firstJoinedAt: "2027-02-14" })).tenure).toBeNull();
    expect(computeWrapped(input({ firstJoinedAt: null })).tenure).toBeNull();
    expect(computeWrapped(input({ firstJoinedAt: "nonsense" })).tenure).toBeNull();
  });
});

describe("slides", () => {
  const full = () =>
    computeWrapped(
      input({
        attendance: ["2026-04-06", "2026-04-13", "2026-04-20"].map((d, i) => att(`p${i}`, `${d}T14:00:00Z`)),
        hostedPrickleIds: ["p0"],
        entries: [{ project_id: "a", entry_date: "2026-04-06", measure: "words", mode: "delta", amount: 1200 }],
        projectTitles: new Map([["a", "Ada's Novel"]]),
        badges: [{ name: "Steady", firstAwardedAt: "2026-05-01", lastAwardedAt: "2026-05-01" }],
        milestones: [{ kind: "the_end", status: "confirmed", achievedOn: "2026-05-01" }],
        awards: [{ award_name: "Pen Prize", award_date: "2026-04-01" }],
      }),
    );

  it("tells the whole story for a busy year, from a greeting to the share step", () => {
    const slides = buildSlides(full(), "Ada");
    expect(slides.map((s) => s.kind)).toEqual(["intro", "prickles", "rhythm", "streak", "hosting", "writing", "finished", "badges", "awards", "tenure", "share"]);
    expect(slides[0].headline).toBe("Your 2026, Ada");
    expect(slides.find((s) => s.kind === "prickles")?.big).toBe("3");
    expect(slides.find((s) => s.kind === "rhythm")?.text).toContain("10 AM Eastern");
    expect(slides.find((s) => s.kind === "writing")?.text).toContain("Ada's Novel");
  });

  it("skips every slide with nothing to say rather than showing a zero", () => {
    const slides = buildSlides(computeWrapped(input({ attendance: [att("a", "2026-04-06T14:00:00Z")] })), "Ada");
    expect(slides.map((s) => s.kind)).toEqual(["intro", "prickles", "tenure", "share"]);
    expect(slides.some((s) => /\b0\b/.test(`${s.headline} ${s.big ?? ""}`))).toBe(false);
  });

  it("speaks in the singular for one", () => {
    const slides = buildSlides(computeWrapped(input({ attendance: [att("a", "2026-04-06T14:00:00Z")] })), "Ada");
    expect(slides.find((s) => s.kind === "prickles")?.headline).toBe("You joined 1 prickle");
  });

  it("gives a member with nothing a warm single slide instead of a share step", () => {
    const w = computeWrapped(input({ firstJoinedAt: null }));
    expect(hasAnythingToShow(w)).toBe(false);
    const slides = buildSlides(w, "Ada");
    expect(slides.map((s) => s.kind)).toEqual(["intro", "quiet"]);
    expect(slides[1].text).toMatch(/perfectly fine/);
  });

  it("welcomes a member who joined this year", () => {
    const slides = buildSlides(computeWrapped(input({ firstJoinedAt: "2026-02-14", attendance: [att("a", "2026-04-06T14:00:00Z")] })), "Ada");
    expect(slides.find((s) => s.kind === "tenure")).toMatchObject({ headline: "You joined us this year" });
  });

  it("says months for someone with us under a year", () => {
    const slides = buildSlides(computeWrapped(input({ year: 2026, now: new Date("2026-12-28T15:00:00Z"), firstJoinedAt: "2026-07-01", attendance: [att("a", "2026-08-06T14:00:00Z")] })), "Ada");
    expect(slides.find((s) => s.kind === "tenure")?.headline).toBe("You joined us this year");
    const older = buildSlides(computeWrapped(input({ firstJoinedAt: "2025-09-01", attendance: [att("a", "2026-08-06T14:00:00Z")] })), "Ada");
    expect(older.find((s) => s.kind === "tenure")?.headline).toBe("1 year with us");
  });

  it("has a headline for a single award and finish line", () => {
    const w = computeWrapped(input({ awards: [{ award_name: "Pen Prize", award_date: "2026-04-01" }], milestones: [{ kind: "publish_ready", status: "confirmed", achievedOn: "2026-05-01" }] }));
    const slides = buildSlides(w, "Ada");
    expect(slides.find((s) => s.kind === "awards")?.headline).toBe("An award for your work");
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
