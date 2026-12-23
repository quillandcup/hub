import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MAX_SHARE_AWARDS, MAX_SHARE_NUMBER, SHARE_FIELDS, shareCardKey, type ShareCard } from "@/lib/penned-share";
import { signAllCards, signShareCard, verifyShareToken } from "@/lib/penned-share-token";

// Award ids in the signed share token: member_awards ids (uuids) travel signed, never a name; one spelling only.
const NOW = new Date("2026-12-28T15:00:00Z");
const AW = ["11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222", "abcdef01-2345-4678-89ab-cdef01234567"];
const BOOKS = ["book_AAAAAAAAAAA1", "book_BBBBBBBBBBB2", "book_CCCCCCCCCCC3"];
const stats = { prickles: 142, streak: 12 };

beforeEach(() => vi.stubEnv("PENNED_SHARE_SECRET", "awards-secret"));
afterEach(() => vi.unstubAllEnvs());

describe("a signed share token with awards", () => {
  it.each([1, 2, 3])("round trips %i awards, in order, with numbers", (n) => {
    const card: ShareCard = { year: 2026, stats, awardIds: AW.slice(0, n) };
    expect(verifyShareToken(signShareCard(card), NOW)).toEqual(card);
  });

  it("round trips awards alone, with no number and no book", () => {
    const card: ShareCard = { year: 2026, stats: {}, awardIds: [AW[0]] };
    const token = signShareCard(card);
    expect(token).not.toBeNull();
    expect(verifyShareToken(token, NOW)).toEqual(card);
  });

  it("round trips awards with books and a name", () => {
    const card: ShareCard = { year: 2026, stats, bookIds: BOOKS, awardIds: AW, name: "Ada Example" };
    expect(verifyShareToken(signShareCard(card), NOW)).toEqual(card);
    const bare: ShareCard = { year: 2026, stats: {}, awardIds: AW, name: "Ada Example" };
    expect(verifyShareToken(signShareCard(bare), NOW)).toEqual(bare);
  });

  it("leaves a card without awards exactly as it was: same token, 22 characters for two numbers", () => {
    const token = signShareCard({ year: 2026, stats })!;
    expect(token).toHaveLength(22);
    expect(signShareCard({ year: 2026, stats, awardIds: [] })).toBe(token);
  });

  it("is a different token for a different, reordered or added award", () => {
    const base = signShareCard({ year: 2026, stats, awardIds: [AW[0]] });
    expect(base).not.toBe(signShareCard({ year: 2026, stats, awardIds: [AW[1]] }));
    expect(base).not.toBe(signShareCard({ year: 2026, stats }));
    expect(signShareCard({ year: 2026, stats, awardIds: [AW[0], AW[1]] })).not.toBe(signShareCard({ year: 2026, stats, awardIds: [AW[1], AW[0]] }));
  });

  it("refuses more than three awards, a repeated one, and anything that is not a lowercase hyphenated uuid", () => {
    const sign = (awardIds: string[]) => signShareCard({ year: 2026, stats, awardIds });
    expect(sign([...AW, "44444444-4444-4444-8444-444444444444"])).toBeNull();
    expect(MAX_SHARE_AWARDS).toBe(3);
    expect(sign([AW[0], AW[0]])).toBeNull();
    expect(sign([AW[2].toUpperCase()])).toBeNull();
    expect(sign([AW[0].replace(/-/g, "")])).toBeNull();
    expect(sign(["not an id"])).toBeNull();
    expect(sign(["book_AAAAAAAAAAA1"])).toBeNull();
    expect(sign([`${AW[0]}x`])).toBeNull();
    expect(sign([""])).toBeNull();
  });

  it("refuses a tampered award id: the id is part of what is signed, so another member's award cannot be swapped in", () => {
    const token = signShareCard({ year: 2026, stats, awardIds: [AW[0]] })!;
    const raw = Buffer.from(token, "base64url");
    for (let i = 0; i < raw.length; i++) {
      const copy = Buffer.from(raw);
      copy[i] ^= 0x01;
      expect(verifyShareToken(copy.toString("base64url"), NOW), `byte ${i}`).toBeNull();
    }
  });

  it("refuses an award added to, or taken out of, a token that was signed without or with one", () => {
    const withAward = Buffer.from(signShareCard({ year: 2026, stats, awardIds: [AW[0]] })!, "base64url");
    const without = Buffer.from(signShareCard({ year: 2026, stats })!, "base64url");
    // The version nibble claims awards where there are none, and the other way round.
    const claimed = Buffer.from(without);
    claimed[0] = (claimed[0] & 0x0f) | 0x20;
    expect(verifyShareToken(claimed.toString("base64url"), NOW)).toBeNull();
    const denied = Buffer.from(withAward);
    denied[0] = (denied[0] & 0x0f) | 0x10;
    expect(verifyShareToken(denied.toString("base64url"), NOW)).toBeNull();
  });

  it("refuses a truncated or lengthened token that carries awards", () => {
    const token = signShareCard({ year: 2026, stats, awardIds: AW })!;
    expect(verifyShareToken(token.slice(0, -1), NOW)).toBeNull();
    expect(verifyShareToken(`${token}A`, NOW)).toBeNull();
    expect(verifyShareToken(token.slice(0, 20), NOW)).toBeNull();
  });

  it("refuses a token signed with another key", () => {
    const token = signShareCard({ year: 2026, stats, awardIds: AW })!;
    vi.stubEnv("PENNED_SHARE_SECRET", "another-secret");
    expect(verifyShareToken(token, NOW)).toBeNull();
  });

  it("stays within the length guard with everything at its largest: six numbers, three books, three awards and a 40 byte name", () => {
    const full: ShareCard = {
      year: 2026,
      stats: Object.fromEntries(SHARE_FIELDS.map((f) => [f, f === "badges" ? MAX_SHARE_NUMBER - 7 : MAX_SHARE_NUMBER])),
      bookIds: BOOKS,
      awardIds: AW,
      name: "A".repeat(40),
    };
    const token = signShareCard(full)!;
    expect(token.length).toBeLessThanOrEqual(210);
    expect(verifyShareToken(token, NOW)).toEqual(full);
  });
});

describe("signAllCards with awards", () => {
  const available = { prickles: 5, streak: 3, words: 100 };
  const noAwards = () => signAllCards(2026, available, BOOKS.slice(0, 2), "Ada Example");

  it("puts the awards on every card, so the table has the same cards as without them, and one more: the awards alone", () => {
    const table = signAllCards(2026, available, BOOKS.slice(0, 2), "Ada Example", AW);
    const before = noAwards();
    expect(Object.keys(table).sort()).toEqual([...Object.keys(before), ""].sort());
    for (const token of Object.values(table)) expect(verifyShareToken(token, NOW)?.awardIds).toEqual(AW);
    for (const [key, token] of Object.entries(before)) expect(table[key]).not.toBe(token);
  });

  it("signs the first three only, and the card with nothing ticked becomes an awards card", () => {
    const table = signAllCards(2026, { prickles: 5 }, [], undefined, [...AW, "44444444-4444-4444-8444-444444444444"]);
    expect(Object.keys(table).sort()).toEqual([shareCardKey([]), shareCardKey(["prickles"])].sort());
    expect(verifyShareToken(table[""], NOW)).toEqual({ year: 2026, stats: {}, awardIds: AW });
    expect(verifyShareToken(table.prickles, NOW)).toEqual({ year: 2026, stats: { prickles: 5 }, awardIds: AW });
  });

  it("is unchanged with no awards, and signs nothing for a member who has nothing at all", () => {
    expect(signAllCards(2026, available, BOOKS.slice(0, 2), "Ada Example", [])).toEqual(noAwards());
    expect(signAllCards(2026, {}, [], undefined, [])).toEqual({});
  });

  it("signs a card of awards alone for a member with no numbers and no books", () => {
    const table = signAllCards(2026, {}, [], "Ada Example", [AW[0]]);
    expect(Object.keys(table)).toEqual([""]);
    expect(verifyShareToken(table[""], NOW)).toEqual({ year: 2026, stats: {}, awardIds: [AW[0]], name: "Ada Example" });
  });

  it("measures the table for a member with six numbers and six books: one more card with awards, a little longer tokens", () => {
    const six = { prickles: 142, streak: 12, hosted: 8, words: 52300, badges: 41, finished: 2 };
    const sixBooks = ["book_AAAAAAAAAAA1", "book_BBBBBBBBBBB2", "book_CCCCCCCCCCC3", "book_DDDDDDDDDDD4", "book_EEEEEEEEEEE5", "book_FFFFFFFFFFF6"];
    const before = signAllCards(2026, six, sixBooks, "Ada Example");
    const after = signAllCards(2026, six, sixBooks, "Ada Example", AW);
    expect(Object.keys(after)).toHaveLength(Object.keys(before).length + 1);
    expect(Object.keys(before)).toHaveLength(64 * (1 + 6 + 15 + 20) - 1);
    const bytes = (table: Record<string, string>) => JSON.stringify(table).length;
    // Not a hard limit: a record of the figures quoted in the PR description, so a change that doubles the table is noticed.
    expect(bytes(after)).toBeLessThan(bytes(before) * 1.6);
  });
});
