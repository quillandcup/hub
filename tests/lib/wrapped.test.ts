import { readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { MAX_LISTED, MAX_NAME_LENGTH, WRAPPED_ART, WRITING_CHEERS, writingCheer, buildSlides, computeWrapped, hasAnythingToShow, hourLabel, sentenceList, shortenName, uniqueNames, wrappedYears, yearBounds, type WrappedAttendance, type WrappedInput } from "@/lib/wrapped";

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
    expect(w.rhythm).toMatchObject({ weekday: "Monday", hour: 10 });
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
    expect(w.rhythm).toMatchObject({ weekday: "Monday", hour: 10 });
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
    expect(slides[0]).toMatchObject({ headline: "Ada, look what you did", big: "2026", tone: "berry" });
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
    expect(slides.find((s) => s.kind === "prickles")?.headline).toBe("You showed up");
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
    expect(older.find((s) => s.kind === "tenure")).toMatchObject({ headline: "Thank you for staying", big: "1", unit: "year" });
  });

  it("has a headline for a single award and finish line", () => {
    const w = computeWrapped(input({ awards: [{ award_name: "Pen Prize", award_date: "2026-04-01" }], milestones: [{ kind: "publish_ready", status: "confirmed", achievedOn: "2026-05-01" }] }));
    const slides = buildSlides(w, "Ada");
    expect(slides.find((s) => s.kind === "awards")?.headline).toBe("Your work got noticed");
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
    const w = computeWrapped(input({ attendance: rows }));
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
    const w = computeWrapped(input({ now: new Date("2026-04-27T15:00:00Z"), attendance: rows }));
    expect(w.streakStrip).toEqual([...Array(9).fill(0), 2, 2, 2, 0, 0, 0, 1, 1, 0]);
    expect(w.streakStrip?.filter((c) => c === 2).length).toBe(w.streakWeeks);
  });

  it("runs to the end of a year that is over, and has none without a streak", () => {
    expect(computeWrapped(input({ attendance: rows })).streakStrip).toHaveLength(53);
    expect(computeWrapped(input({ attendance: [att("a", "2026-03-02T15:00:00Z")] })).streakStrip).toBeNull();
  });

  it("takes the earliest run when two are as long, and puts the whole chart in words", () => {
    const tie = ["2026-03-02", "2026-03-09", "2026-04-13", "2026-04-20"].map((d, i) => att(`p${i}`, `${d}T15:00:00Z`));
    const w = computeWrapped(input({ now: new Date("2026-04-27T15:00:00Z"), attendance: tie }));
    expect(w.streakStrip).toEqual([...Array(9).fill(0), 2, 2, 0, 0, 0, 0, 1, 1, 0]);
    const chart = buildSlides(w, "Ada").find((s) => s.kind === "streak")?.chart;
    expect(chart?.alt).toBe("Your year in weeks: you joined a prickle in 4 of 18 weeks. Your longest run, 2 weeks in a row, is marked.");
  });
});

describe("slide looks and copy that follows the numbers", () => {
  const base = computeWrapped(input({ attendance: [att("a", "2026-04-06T14:00:00Z")] }));
  const slideFor = (over: Partial<typeof base>, kind: string) => buildSlides({ ...base, ...over }, "Ada").find((s) => s.kind === kind)!;

  it("gives every slide a tone, and the family of tones is wide", () => {
    const slides = buildSlides(computeWrapped(input({ attendance: ["2026-04-06", "2026-04-13", "2026-04-20"].map((d, i) => att(`p${i}`, `${d}T14:00:00Z`)), hostedPrickleIds: ["p0"], entries: [{ project_id: "a", entry_date: "2026-04-06", measure: "words", mode: "delta", amount: 900 }], badges: [{ name: "Steady", firstAwardedAt: "2026-05-01", lastAwardedAt: "2026-05-01" }], milestones: [{ kind: "the_end", status: "confirmed", achievedOn: "2026-05-01" }], awards: [{ award_name: "Pen Prize", award_date: "2026-04-01" }] })), "Ada");
    expect(slides.every((s) => typeof s.tone === "string")).toBe(true);
    expect(new Set(slides.map((s) => s.tone)).size).toBeGreaterThanOrEqual(8);
  });

  it("puts the mascot on the greeting, the thank-you, the tenure and the quiet year, and nowhere that has no art", () => {
    expect(Object.keys(WRAPPED_ART).sort()).toEqual(["intro", "quiet", "share", "tenure"]);
    const slides = buildSlides(base, "Ada");
    expect(slides.find((s) => s.kind === "intro")?.art).toMatchObject({ src: "/wrapped/hedgie-face.jpg", frame: "arch" });
    expect(slides.find((s) => s.kind === "prickles")?.art).toBeUndefined();
    expect(slides.every((s) => !s.art || s.art.alt.length > 10)).toBe(true);
    expect(buildSlides(computeWrapped(input({ firstJoinedAt: null })), "Ada").find((s) => s.kind === "quiet")?.art?.frame).toBe("arch");
  });

  it("cheers a little louder as the prickles grow, and never repeats the big number in the headline", () => {
    const headlines = [1, 5, 20, 60, 150].map((count) => slideFor({ prickles: { count, days: count === 1 ? 1 : 4 } }, "prickles"));
    expect(headlines.map((s) => s.headline)).toEqual(["You showed up", "You pulled up a chair", "Showing up is most of the work", "You are a regular", "The table was lucky to have you!"]);
    expect(headlines[4].big).toBe("150");
    expect(headlines.map((s) => s.unit)).toEqual(["prickle joined", ...Array(4).fill("prickles joined")]);
    expect(headlines[0].text).toMatch(/One prickle/);
    expect(headlines[1].text).toContain("On 4 different days");
    expect(slideFor({ prickles: { count: 3, days: 1 } }, "prickles").text).toContain("On 1 day,");
  });

  it("matches the streak's line to its length", () => {
    const text = (streakWeeks: number) => slideFor({ streakWeeks, streakStrip: null }, "streak");
    expect(text(2).text).toMatch(/Every streak starts exactly like this/);
    expect(text(6).text).toMatch(/habit taking root/);
    expect(text(20).text).toMatch(/season/);
    expect(text(30).text).toMatch(/Hedgehogs hibernate/);
    expect(text(30)).toMatchObject({ big: "30", unit: "weeks in a row" });
    expect(text(30).chart).toBeUndefined();
  });

  it("cheers words by the page, and thanks hosts who did it often", () => {
    const writing = (words: number) => slideFor({ writing: { words, days: 3, projects: 1, topProject: null } }, "writing");
    expect(writing(500).text).toBe("Over 3 days. Every one of those words was a choice to keep going.");
    expect(slideFor({ writing: { words: 5, days: 1, projects: 1, topProject: null } }, "writing").text).toMatch(/^On 1 day\. /);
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
  const files = Object.entries(WRAPPED_ART).map(([kind, art]) => ({ kind, art: art!, file: path.join(publicDir, art!.src) }));

  it.each(files.map((f) => [f.kind, f] as const))("%s: the file exists, is a sensible size and is not stretched for its frame", (_kind, { art, file }) => {
    expect(statSync(file).size).toBeLessThan(200 * 1024);
    const { width, height } = jpegSize(file);
    const ratio = width / height;
    // A picture is cropped to its frame's shape (docs/product/WRAPPED.md, "Cropping art"), never resized to fit; a stretched one has the wrong ratio.
    if (art.frame === "banner") expect(ratio).toBeCloseTo(700 / 328, 1);
    if (art.frame === "round") expect(width).toBe(height);
    // The arch is 4:5 and fills with object-cover, so a square source (or a 4:5 one) is cropped to it, not squeezed.
    if (art.frame === "arch") expect([1, 4 / 5].some((r) => Math.abs(ratio - r) < 0.02)).toBe(true);
  });

  it("keeps the round and arch pictures square", () => {
    const sizes = ["hedgie-face.jpg", "hedgie-thumb.jpg"].map((f) => jpegSize(path.join(publicDir, "wrapped", f)));
    expect(sizes.every((s) => s.width === s.height)).toBe(true);
  });
});

describe("awards and badges in a sentence", () => {
  const base = computeWrapped(input({ awards: [{ award_name: "Pen Prize", award_date: "2026-04-01" }] }));
  const awardsSlide = (awards: string[]) => buildSlides({ ...base, awards }, "Ada").find((s) => s.kind === "awards");
  const names = ["A", "B", "C", "D", "E", "F"].map((n) => `${n} Prize`);

  it("says one, three and six awards in one line, with the rest as N more", () => {
    expect(awardsSlide(["Pen Prize"])).toMatchObject({ big: "1", unit: "award", text: "Pen Prize. Well deserved." });
    expect(awardsSlide(names.slice(0, 3))).toMatchObject({ big: "3", text: "A Prize, B Prize and C Prize. Well deserved." });
    expect(awardsSlide(names.slice(0, 4))!.text).toBe("A Prize, B Prize, C Prize and D Prize. Well deserved.");
    expect(awardsSlide(names)).toMatchObject({ big: "6", unit: "awards", text: "A Prize, B Prize, C Prize, D Prize and 2 more. Well deserved." });
    expect(awardsSlide(names)!.fullText).toBeUndefined();
  });

  it("counts an award given twice once, ignoring case and spacing", () => {
    const slide = awardsSlide(["Pen Prize", "  pen prize ", "PEN  PRIZE", "Quill Cup"])!;
    expect(slide.big).toBe("2");
    expect(slide.text).toBe("Pen Prize and Quill Cup. Well deserved.");
    expect(uniqueNames(["", "  ", "a", "A"])).toEqual(["a"]);
  });

  it("shortens one very long name and keeps the whole sentence for screen readers", () => {
    const long = "The Extraordinarily Long Award For Showing Up Every Single Week";
    const slide = awardsSlide([long, "Pen Prize"])!;
    expect(slide.text).toBe(`${shortenName(long)} and Pen Prize. Well deserved.`);
    expect(shortenName(long).length).toBeLessThanOrEqual(MAX_NAME_LENGTH);
    expect(shortenName(long).endsWith("\u2026")).toBe(true);
    expect(slide.fullText).toBe(`${long} and Pen Prize. Well deserved.`);
    expect(shortenName("x".repeat(MAX_NAME_LENGTH))).toBe("x".repeat(MAX_NAME_LENGTH));
    expect(MAX_LISTED).toBe(4);
  });

  it("has no awards slide with no awards, and treats badges the same way", () => {
    expect(awardsSlide([])).toBeUndefined();
    const badges = buildSlides({ ...base, badges: ["Early Bird", "early bird", "Steady"] }, "Ada").find((s) => s.kind === "badges")!;
    expect(badges).toMatchObject({ big: "2", unit: "badges", text: "Early Bird and Steady. Well earned." });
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
    const slide = buildSlides({ ...computeWrapped(input()), writing: { words: 60_000, days: 3, projects: 1, topProject: null } }, "Ada").find((s) => s.kind === "writing")!;
    expect(slide.text).toBe("Over 3 days. That is a whole novel's worth.");
  });
});

describe("member copy that never undersells", () => {
  it("avoids small, little, only, just and small wins in the quiet and greeting slides", () => {
    const quiet = buildSlides(computeWrapped(input({ firstJoinedAt: null })), "Ada").find((s) => s.kind === "quiet")!;
    expect(`${quiet.headline} ${quiet.text}`).not.toMatch(/\b(small|little|only|just|much)\b/i);
    const intro = buildSlides(computeWrapped(input()), "Ada")[0];
    expect(intro.text).not.toMatch(/small win/i);
  });
});
