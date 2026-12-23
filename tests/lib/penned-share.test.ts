import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { bigThingsWords, packBadges, shareFieldDisplay, unpackBadges, DEFAULT_SHARE_FIELDS, MAX_SHARE_NAME_BYTES, cleanShareName, publicShareAwards, shareMessageText, shareInstagramImagePath, shareTitle, SHARE_FIELDS, availableShareStats, chosenCard, clipTitle, shareCardKey, shareFieldsKey, shareImagePath, shareLines, sharePagePath, shareText } from "@/lib/penned-share";
import { type PennedYear } from "@/lib/penned";

const year = (overrides: Partial<PennedYear> = {}): PennedYear => ({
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
    expect(stats).toEqual({ prickles: 142, streak: 12, hosted: 8, words: 52300, finished: 1 });
    expect(JSON.stringify(stats)).not.toMatch(/Ada/);
  });
  it("leaves out what the member has nothing for", () => {
    expect(availableShareStats(year({ streakWeeks: null, hosted: null, writing: null, badges: null, finished: null }))).toEqual({ prickles: 142 });
  });
  const program = (name: string, kind: "program" | "course" = "program") => ({ kind, name, icon: "x", completed: false, badge: false });
  const retreat = (name: string) => ({ name, icon: "x", category: "retreat", setting: null });
  const stat = (w: PennedYear) => unpackBadges(availableShareStats(w).badges ?? 0);
  it("never counts general badges: a member with only those has no such number", () => {
    expect(availableShareStats(year({ programs: null })).badges).toBeUndefined();
  });
  it("counts the retreats slide's list: a repeated name once, programs and courses joined, a running program too", () => {
    expect(stat(year({ badges: [retreat("Spring Gathering"), retreat("spring  gathering"), retreat("Autumn Gathering")] }))).toEqual({ count: 2, mask: 1 });
    expect(stat(year({ badges: null, programs: [program("A Program"), program("B Program")] }))).toEqual({ count: 2, mask: 2 });
    expect(stat(year({ badges: null, programs: [program("A Course", "course")] }))).toEqual({ count: 1, mask: 4 });
    expect(stat(year({ badges: [retreat("Spring"), { name: "Steady", icon: "x", category: "community", setting: null }], programs: [program("A", "program"), program("B", "course")] }))).toEqual({ count: 3, mask: 7 });
  });
  it("leaves the general badges out even beside retreats", () => {
    const w = year({ badges: [retreat("Spring"), { name: "Steady", icon: "x", category: "community", setting: null }] });
    expect(stat(w)).toEqual({ count: 1, mask: 1 });
  });
});

describe("the packed badges number", () => {
  it("round trips any count and mask (property)", () => {
    fc.assert(
      fc.property(fc.integer({ min: 3, max: 1_000_000 }), fc.integer({ min: 1, max: 7 }), (count, mask) => {
        expect(unpackBadges(packBadges(count, mask))).toEqual({ count, mask });
      }),
    );
  });
  it("refuses a value no count and mask make", () => {
    expect(unpackBadges(0)).toBeNull();
    expect(unpackBadges(5)).toBeNull(); // count 0
    expect(unpackBadges(8)).toBeNull(); // no sort
    expect(unpackBadges(packBadges(1, 3))).toBeNull(); // two sorts need two
    expect(unpackBadges(packBadges(2, 7))).toBeNull();
    expect(unpackBadges(1.5)).toBeNull();
  });
  it("names what the count is made of, singular only for one sort", () => {
    expect(bigThingsWords(1)).toEqual({ choice: "Retreats I joined", one: "retreat", many: "retreats" });
    expect(bigThingsWords(2).choice).toBe("Programs I joined");
    expect(bigThingsWords(4)).toEqual({ choice: "Courses I took", one: "course", many: "courses" });
    expect(bigThingsWords(5).many).toBe("retreats and courses");
    expect(bigThingsWords(5).choice).toBe("Retreats and courses I joined");
    expect(bigThingsWords(7).many).toBe("retreats, programs and courses");
    expect(bigThingsWords(7).choice).toBe("Retreats, programs and courses I joined");
  });
  it("prints the unpacked count with its own words on the card, and in the text", () => {
    const lines = (n: number) => shareLines({ year: 2026, stats: { badges: n } });
    expect(lines(packBadges(1, 1))).toEqual([{ value: "1", label: "retreat" }]);
    expect(lines(packBadges(2, 1))).toEqual([{ value: "2", label: "retreats" }]);
    expect(lines(packBadges(1, 2))).toEqual([{ value: "1", label: "program" }]);
    expect(lines(packBadges(2, 2))).toEqual([{ value: "2", label: "programs" }]);
    expect(lines(packBadges(1, 4))).toEqual([{ value: "1", label: "course" }]);
    expect(lines(packBadges(3, 5))).toEqual([{ value: "3", label: "retreats and courses" }]);
    expect(lines(packBadges(3, 7))).toEqual([{ value: "3", label: "retreats, programs and courses" }]);
    expect(shareText({ year: 2026, stats: { badges: packBadges(2, 2) } })).toBe("My 2026 at Quill & Cup: 2 programs.");
  });
  it("shows the tick label with the unpacked count", () => {
    expect(shareFieldDisplay("badges", packBadges(4, 5))).toMatchObject({ count: 4, choice: "Retreats and courses I joined" });
    expect(shareFieldDisplay("prickles", 9)).toMatchObject({ count: 9, choice: "Prickles I joined" });
  });
});

describe("what starts ticked", () => {
  it("shows the year off: every number starts ticked, the words logged included, and the member can untick any", () => {
    expect([...DEFAULT_SHARE_FIELDS].sort()).toEqual([...SHARE_FIELDS].sort());
    expect(DEFAULT_SHARE_FIELDS).toContain("words");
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
    expect(sharePagePath()).toBe("/penned/share");
    expect(shareImagePath()).toBe("/api/penned/card");
    expect(sharePagePath("abc")).toBe("/penned/share?c=abc");
    expect(shareImagePath("abc")).toBe("/api/penned/card?c=abc");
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

describe("the member's name", () => {
  it("is cleaned to one line that fits: single spaces, no control characters, cut at a whole character", () => {
    expect(cleanShareName("  Ada \n  Example ")).toBe("Ada Example");
    expect(cleanShareName(null)).toBe("");
    const long = cleanShareName("é".repeat(60));
    expect(new TextEncoder().encode(long).length).toBeLessThanOrEqual(MAX_SHARE_NAME_BYTES);
    expect(long).toBe("é".repeat(20));
  });
  it("titles the page with the name, or without one as before", () => {
    expect(shareTitle({ year: 2026, stats: {}, name: "Ada Example" })).toBe("Ada Example's 2026 at Quill & Cup");
    expect(shareTitle({ year: 2026, stats: {} })).toBe("My 2026 at Quill & Cup");
  });
  it("is in a chosen card only when given", () => {
    expect(chosenCard(2026, { prickles: 3 }, ["prickles"], "Ada Example")).toEqual({ year: 2026, stats: { prickles: 3 }, name: "Ada Example" });
    expect(chosenCard(2026, { prickles: 3 }, ["prickles"])).toEqual({ year: 2026, stats: { prickles: 3 } });
  });
});

describe("the message that goes with a card", () => {
  const card = { year: 2026, stats: { prickles: 274, streak: 51 } };
  it("brags on the book, and leaves the streak out when there is one", () => {
    expect(shareMessageText(card, ["Safe in Sound"])).toBe("My book, Safe in Sound, is out in the world! \u{1F389} Been meaning to write? Come write with us. #QuillAndCupPenned");
    expect(shareMessageText(card, ["Safe in Sound"])).not.toMatch(/274|51|https?:/);
  });
  it("names several books", () => {
    expect(shareMessageText({ year: 2026, stats: {} }, ["One", "Two", "Three"])).toContain("My books, One, Two and Three, are out in the world!");
  });
  it("without a book, brags on the more impressive ticked number: a long streak, else the prickles, else a short streak", () => {
    expect(shareMessageText(card)).toContain("I showed up for my writing 51 weeks in a row this year!");
    expect(shareMessageText({ year: 2026, stats: { prickles: 1200, streak: 4 } })).toContain("I showed up to write with my people 1,200 times this year!");
    expect(shareMessageText({ year: 2026, stats: { prickles: 3, streak: 4 } })).toContain("4 weeks in a row");
    expect(shareMessageText({ year: 2026, stats: { prickles: 100 } })).toContain("100 times this year");
  });
  it("is a plain cheer when there is nothing to brag on", () => {
    expect(shareMessageText({ year: 2026, stats: { prickles: 3 } })).toContain("I spent 2026 writing alongside people who cheer for each other!");
    expect(shareMessageText({ year: 2026, stats: { streak: 1 } })).toContain("I spent 2026 writing");
  });
  it("is plain characters, no emoji, for the networks that garble it (Threads showed replacement characters)", () => {
    const plain = shareMessageText(card, [], true);
    expect(plain).toMatch(/^[\x20-\x7e]+$/);
    expect(plain).toBe("I showed up for my writing 51 weeks in a row this year! Been meaning to write? Come write with us. #QuillAndCupPenned");
  });
  it("asks for the portrait picture made for Instagram, with or without a token", () => {
    expect(shareInstagramImagePath("abc")).toBe("/api/penned/card?c=abc&shape=portrait");
    expect(shareInstagramImagePath()).toBe("/api/penned/card?shape=portrait");
  });
});

describe("awards in the text", () => {
  const card = { year: 2026, stats: { prickles: 274, streak: 51 } };
  const tail = "Been meaning to write? Come write with us. #QuillAndCupPenned";
  it("leads with the book, then what they won, in one sentence with the party after it", () => {
    expect(shareMessageText(card, ["Safe in Sound"], false, ["Golden Quill"])).toBe(`My book, Safe in Sound, is out in the world, and I won the Golden Quill! \u{1F389} ${tail}`);
    expect(shareMessageText(card, ["One", "Two"], false, ["Golden Quill"])).toContain("My books, One and Two, are out in the world, and I won the Golden Quill! \u{1F389}");
  });
  it("is the award alone when there is no book, and never the numbers", () => {
    expect(shareMessageText(card, [], false, ["Golden Quill"])).toBe(`I won the Golden Quill! \u{1F389} ${tail}`);
    expect(shareMessageText({ year: 2026, stats: {} }, [], false, ["Golden Quill"])).not.toMatch(/274|51|weeks/);
  });
  it("joins several awards the way several books are joined", () => {
    expect(shareMessageText(card, [], false, ["A Prize", "B Prize"])).toContain("I won the A Prize and the B Prize!");
    expect(shareMessageText(card, [], false, ["A Prize", "B Prize", "C Prize"])).toContain("I won the A Prize, the B Prize and the C Prize!");
  });
  it("cuts a very long award name", () => {
    const text = shareMessageText(card, [], false, ["Long ".repeat(60)]);
    expect(text).toContain("…");
    expect(text.length).toBeLessThan(200);
  });
  it("has no emoji in the plain variant, and still ends with the invitation and the hashtag", () => {
    const plain = shareMessageText(card, ["Safe in Sound"], true, ["Golden Quill"]);
    expect(plain).toBe(`My book, Safe in Sound, is out in the world, and I won the Golden Quill! ${tail}`);
    expect(plain).toMatch(/^[\x20-\x7e]+$/);
  });
  it("never uses the words the owner ruled out", () => {
    for (const text of [shareMessageText(card, ["A Book"], false, ["A Prize", "B Prize"]), shareMessageText(card, [], true, ["A Prize"]), shareText(card, ["A Book"], ["A Prize"])]) {
      expect(text).not.toMatch(/\b(small|little|only|just|wrapped)\b/i);
    }
  });
  it("lists the awards in the picture's description, before the books", () => {
    expect(shareText(card, ["Safe in Sound"], ["Golden Quill", "Reader Pick"])).toBe("My 2026 at Quill & Cup: 274 prickles and 51 weeks in a row. My awards: Golden Quill and Reader Pick. My book: Safe in Sound.");
    expect(shareText(card, [], ["Golden Quill"])).toBe("My 2026 at Quill & Cup: 274 prickles and 51 weeks in a row. My award: Golden Quill.");
    expect(shareText({ year: 2026, stats: {} }, [], ["Golden Quill"])).toBe("My 2026 at Quill & Cup. My award: Golden Quill.");
    expect(shareText(card)).toBe("My 2026 at Quill & Cup: 274 prickles and 51 weeks in a row.");
  });
  it("offers an award on a card only when it is public, the first three", () => {
    const awards = ["a", "b", "c", "d", "e"].map((id, i) => ({ id, name: id, isPublic: i !== 1 }));
    expect(publicShareAwards(awards).map((a) => a.id)).toEqual(["a", "c", "d"]);
    expect(publicShareAwards([])).toEqual([]);
    expect(publicShareAwards([{ id: "x", name: "x", isPublic: false }])).toEqual([]);
  });
});
