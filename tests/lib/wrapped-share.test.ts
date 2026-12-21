import { describe, expect, it } from "vitest";
import { DEFAULT_SHARE_FIELDS, SHARE_FIELDS, availableShareStats, chosenCard, clipTitle, shareCardKey, shareFieldsKey, shareImagePath, shareLines, sharePagePath, shareText } from "@/lib/wrapped-share";
import { badgesEarnedCount, type WrappedYear } from "@/lib/wrapped";

const year = (overrides: Partial<WrappedYear> = {}): WrappedYear => ({
  year: 2026,
  inProgress: false,
  prickles: { count: 142, days: 100 },
  rhythm: null,
  streakWeeks: 12,
  streakStrip: null,
  hosted: 8,
  writing: { words: 52300, days: 40, projects: 2, topProject: "Ada's Novel" },
  finished: ["the_end"],
  badges: [
    { name: "Steady", icon: "🏅", category: "community", setting: null },
    { name: "Host", icon: "🏅", category: "community", setting: null },
  ],
  programs: null,
  awards: null,
  books: [{ title: "Ada's Debut Novel", coverUrl: null }],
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
  it("counts the badges of the year the way the slides draw them: a repeated name once, and a program only when its badge is held", () => {
    const program = (name: string, badge: boolean) => ({ kind: "program" as const, name, icon: "x", completed: false, badge });
    const retreat = (name: string) => ({ name, icon: "x", category: "retreat", setting: null });
    const w = year({ badges: [retreat("Spring Gathering"), retreat("spring  gathering"), retreat("Autumn Gathering")], programs: [program("A Program", true), program("B Program", false)] });
    expect(badgesEarnedCount(w)).toBe(3);
    expect(availableShareStats(w).badges).toBe(3);
  });
  it("offers badges for a member whose only badge is a held program, and not for one whose program is still running", () => {
    const program = (badge: boolean) => ({ kind: "program" as const, name: "A Program", icon: "x", completed: false, badge });
    expect(availableShareStats(year({ badges: null, programs: [program(true)] })).badges).toBe(1);
    expect(availableShareStats(year({ badges: null, programs: [program(false)] })).badges).toBeUndefined();
  });
});

describe("what starts ticked", () => {
  it("shows the year off: everything but the words the member logged, which stay their own to opt in", () => {
    expect([...DEFAULT_SHARE_FIELDS].sort()).toEqual(["badges", "finished", "hosted", "prickles", "streak"]);
    expect(DEFAULT_SHARE_FIELDS).not.toContain("words");
    for (const field of DEFAULT_SHARE_FIELDS) expect(SHARE_FIELDS).toContain(field);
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
  it("is the generic card without a token, and carries the token as one short parameter", () => {
    expect(sharePagePath()).toBe("/wrapped/share");
    expect(shareImagePath()).toBe("/api/wrapped/card");
    expect(sharePagePath("abc")).toBe("/wrapped/share?c=abc");
    expect(shareImagePath("abc")).toBe("/api/wrapped/card?c=abc");
  });

  it("keys a set of ticked fields by their fixed order, whatever order they were ticked in", () => {
    expect(shareFieldsKey(["streak", "prickles"])).toBe("prickles,streak");
    expect(shareFieldsKey([])).toBe("");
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
  it("names the books only when there are titles, and is the same as before without", () => {
    const card = { year: 2026, stats: { prickles: 142 } };
    expect(shareText(card, [])).toBe(shareText(card));
    expect(shareText(card, ["Ada's Debut"])).toBe("My 2026 at Quill & Cup: 142 prickles. My book: Ada's Debut.");
    expect(shareText(card, ["One", "Two", "Three"])).toBe("My 2026 at Quill & Cup: 142 prickles. My books: One, Two and Three.");
    expect(shareText({ year: 2026, stats: {} }, ["Ada's Debut"])).toBe("My 2026 at Quill & Cup. My book: Ada's Debut.");
    expect(shareText({ year: 2026, stats: {} })).toBe("My 2026 at Quill & Cup.");
  });
  it("keeps a very long title short in the text, on one line", () => {
    expect(clipTitle("  Short \n Title ")).toBe("Short Title");
    const clipped = clipTitle("word ".repeat(40));
    expect(clipped).toHaveLength(60);
    expect(clipped.endsWith("…")).toBe(true);
  });
  it("keys a choice of numbers and books, books after a bar", () => {
    expect(shareCardKey(["prickles", "words"])).toBe("prickles,words");
    expect(shareCardKey(["prickles"], ["book_AAAAAAAAAAA1", "book_BBBBBBBBBBB2"])).toBe("prickles|book_AAAAAAAAAAA1,book_BBBBBBBBBBB2");
    expect(shareCardKey([], ["book_AAAAAAAAAAA1"])).toBe("|book_AAAAAAAAAAA1");
  });
});
