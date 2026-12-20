import { describe, expect, it } from "vitest";
import { MAX_SHARE_NUMBER, availableShareStats, buildShareQuery, chosenCard, parseShareQuery, shareImagePath, shareLines, sharePagePath, shareText } from "@/lib/wrapped-share";
import type { WrappedYear } from "@/lib/wrapped";

const NOW = new Date("2026-12-28T15:00:00Z");

const year = (overrides: Partial<WrappedYear> = {}): WrappedYear => ({
  year: 2026,
  prickles: { count: 142, days: 100 },
  rhythm: null,
  streakWeeks: 12,
  hosted: 8,
  writing: { words: 52300, days: 40, projects: 2, topProject: "Ada's Novel" },
  finished: ["the_end"],
  badges: ["Steady", "Host"],
  awards: null,
  tenure: null,
  ...overrides,
});

describe("availableShareStats", () => {
  it("holds only whole numbers: never a title, a name or a word of the member's writing", () => {
    const stats = availableShareStats(year());
    expect(stats).toEqual({ prickles: 142, streak: 12, hosted: 8, words: 52300, badges: 2, finished: 1 });
    expect(JSON.stringify(stats)).not.toMatch(/Ada/);
  });
  it("leaves out what the member has nothing for", () => {
    expect(availableShareStats(year({ streakWeeks: null, hosted: null, writing: null, badges: null, finished: null }))).toEqual({ prickles: 142 });
  });
});

describe("chosenCard", () => {
  it("has only the fields that were ticked", () => {
    const card = chosenCard(2026, availableShareStats(year()), ["prickles", "streak"]);
    expect(card).toEqual({ year: 2026, stats: { prickles: 142, streak: 12 } });
  });
  it("does not invent a number for a ticked field the member has nothing for", () => {
    expect(chosenCard(2026, { prickles: 3 }, ["prickles", "words"]).stats).toEqual({ prickles: 3 });
  });
});

describe("the address", () => {
  const card = { year: 2026, stats: { prickles: 142, streak: 12 } };

  it("round trips, in a fixed order", () => {
    const query = buildShareQuery({ year: 2026, stats: { streak: 12, prickles: 142 } });
    expect(query).toBe("y=2026&prickles=142&streak=12");
    expect(parseShareQuery(new URLSearchParams(query), NOW)).toEqual(card);
  });

  it("reads Next's search params object too, taking the first of a repeated one", () => {
    expect(parseShareQuery({ y: "2026", prickles: ["142", "7"] }, NOW)).toEqual({ year: 2026, stats: { prickles: 142 } });
  });

  it("gives the page and the picture the same query", () => {
    expect(sharePagePath(card)).toBe("/wrapped/share?y=2026&prickles=142&streak=12");
    expect(shareImagePath(card)).toBe("/api/wrapped/card?y=2026&prickles=142&streak=12");
  });

  it.each([
    ["no year", "prickles=3"],
    ["a year before the first", "y=2020&prickles=3"],
    ["a far future year", "y=2099&prickles=3"],
    ["a non-number", "y=2026&prickles=abc"],
    ["a negative number", "y=2026&prickles=-4"],
    ["a decimal", "y=2026&prickles=3.5"],
    ["zero", "y=2026&prickles=0"],
    ["too big", `y=2026&prickles=${MAX_SHARE_NUMBER + 1}`],
    ["too many digits", "y=2026&prickles=123456789"],
    ["no numbers at all", "y=2026"],
    ["only unknown fields", "y=2026&name=Ada"],
    ["markup", "y=2026&prickles=%3Cscript%3E"],
  ])("is not a card with %s", (_name, query) => {
    expect(parseShareQuery(new URLSearchParams(query), NOW)).toBeNull();
  });

  it("ignores extra fields instead of printing them", () => {
    expect(parseShareQuery(new URLSearchParams("y=2026&prickles=3&name=Ada&title=Secret"), NOW)).toEqual({ year: 2026, stats: { prickles: 3 } });
  });
});

describe("what the card says", () => {
  it("prints the numbers in order, singular for one", () => {
    expect(shareLines({ year: 2026, stats: { streak: 1, prickles: 1000 } })).toEqual([
      { value: "1,000", label: "prickles" },
      { value: "1", label: "week in a row" },
    ]);
  });
  it("makes one sentence for the post", () => {
    expect(shareText({ year: 2026, stats: { prickles: 142 } })).toBe("My 2026 at Quill & Cup: 142 prickles.");
    expect(shareText({ year: 2026, stats: { prickles: 142, streak: 12, words: 52300 } })).toBe("My 2026 at Quill & Cup: 142 prickles, 12 weeks in a row and 52,300 words.");
  });
});
