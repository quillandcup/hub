import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fc from "fast-check";
import { MAX_OFFERED_BOOKS, MAX_SHARE_NUMBER, SHARE_FIELDS, shareCardKey, type ShareCard, type ShareField } from "@/lib/penned-share";
import { MAX_SHARE_KEYS, canSignShareCards, signAllCards, signShareCard, verifyShareToken } from "@/lib/penned-share-token";

// The token's book ids and its key list (docs/architecture/SHARING.md, "Signed links" and "The key"): everything is signed together,
// including the first byte (format version and key index), the last key signs, and a link is checked with only the key it names.
const NOW = new Date("2026-12-28T15:00:00Z");
const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
const BASE58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const A = "book_AAAAAAAAAAA1";
const B = "book_BBBBBBBBBBB2";
const C = "book_CCCCCCCCCCC3";
const KEYS = Array.from({ length: MAX_SHARE_KEYS }, (_, i) => `key-number-${i}`);
/** The list of the first n keys: the key at index n - 1 signs. */
const list = (n: number) => KEYS.slice(0, n).join(",");
const setKeys = (value: string) => vi.stubEnv("PENNED_SHARE_SECRET", value);

beforeEach(() => setKeys(KEYS[0]));
afterEach(() => vi.unstubAllEnvs());

const bookId = fc.array(fc.constantFrom(...BASE58), { minLength: 12, maxLength: 12 }).map((chars) => `book_${chars.join("")}`);
const bookIds = fc.uniqueArray(bookId, { minLength: 0, maxLength: 3 });
const numbers = fc.array(fc.option(fc.integer({ min: 1, max: MAX_SHARE_NUMBER }), { nil: undefined }), { minLength: SHARE_FIELDS.length, maxLength: SHARE_FIELDS.length }).map((values) => {
  const stats: Partial<Record<ShareField, number>> = {};
  SHARE_FIELDS.forEach((field, i) => {
    if (values[i] !== undefined) stats[field] = field === "badges" ? Math.min(Math.max(values[i], 31), MAX_SHARE_NUMBER - 8) | 7 : values[i];
  });
  return stats;
});
const cards = fc
  .record({ year: fc.integer({ min: 2026, max: 2027 }), stats: numbers, bookIds })
  .map(({ year, stats, bookIds: ids }): ShareCard => (ids.length > 0 ? { year, stats, bookIds: ids } : { year, stats }))
  .filter((c) => Object.keys(c.stats).length > 0 || (c.bookIds?.length ?? 0) > 0);

/** A token made by hand with a given key, for payloads the Hub never issues. */
function forge(payload: number[], key = KEYS[0]): string {
  const buffer = Buffer.from(payload);
  const tag = createHmac("sha256", key).update("penned-share-card-v1").update(buffer).digest().subarray(0, 10);
  return Buffer.concat([buffer, tag]).toString("base64url");
}
const BOOKS_BIT = 1 << SHARE_FIELDS.length;
const HEAD = 0x10; // version 1, key index 0

describe("a signed share token with books", () => {
  it("round trips any numbers with up to 3 book ids, in the order given, under any key index", () => {
    fc.assert(
      fc.property(cards, fc.integer({ min: 1, max: MAX_SHARE_KEYS }), (card, count) => {
        setKeys(list(count));
        const token = signShareCard(card)!;
        expect(token).not.toBeNull();
        expect(token.length).toBeLessThanOrEqual(88);
        expect(verifyShareToken(token, NOW)).toEqual(card);
      }),
      { numRuns: 300 },
    );
  });

  it("rejects any single changed character, so an id cannot be swapped, a number changed or the key index moved", () => {
    fc.assert(
      fc.property(cards, fc.integer({ min: 1, max: MAX_SHARE_KEYS }), fc.nat(), fc.integer({ min: 1, max: ALPHABET.length - 1 }), (card, count, at, shift) => {
        setKeys(list(count));
        const token = signShareCard(card)!;
        const i = at % token.length;
        const replacement = ALPHABET[(ALPHABET.indexOf(token[i]) + shift) % ALPHABET.length];
        expect(verifyShareToken(token.slice(0, i) + replacement + token.slice(i + 1), NOW)).toBeNull();
      }),
      { numRuns: 500 },
    );
  });

  it("rejects a dropped or added character", () => {
    fc.assert(
      fc.property(cards, fc.nat(), fc.constantFrom(...ALPHABET), (card, at, extra) => {
        const token = signShareCard(card)!;
        const i = at % token.length;
        expect(verifyShareToken(token.slice(0, i) + token.slice(i + 1), NOW)).toBeNull();
        expect(verifyShareToken(token.slice(0, i) + extra + token.slice(i), NOW)).toBeNull();
      }),
      { numRuns: 300 },
    );
  });

  it("keeps a link short: 22 characters for two numbers, 59 with three books", () => {
    const stats = { prickles: 142, streak: 12 };
    expect(signShareCard({ year: 2026, stats })).toHaveLength(22);
    const token = signShareCard({ year: 2026, stats, bookIds: [A, B, C] })!;
    expect(token).toHaveLength(59);
    expect(verifyShareToken(token, NOW)).toEqual({ year: 2026, stats, bookIds: [A, B, C] });
    expect(signShareCard({ year: 2026, stats, bookIds: [A] })).toHaveLength(35);
  });

  it("can carry books alone, with no number", () => {
    const token = signShareCard({ year: 2026, stats: {}, bookIds: [A, B] })!;
    expect(verifyShareToken(token, NOW)).toEqual({ year: 2026, stats: {}, bookIds: [A, B] });
  });

  it("refuses to sign more than 3 books, a repeated book, a book id of another table, a malformed id, or a card with nothing on it", () => {
    const stats = { prickles: 5 };
    expect(signShareCard({ year: 2026, stats, bookIds: [A, B, C, "book_DDDDDDDDDDD4"] })).toBeNull();
    expect(signShareCard({ year: 2026, stats, bookIds: [A, A] })).toBeNull();
    expect(signShareCard({ year: 2026, stats, bookIds: ["mbr_AAAAAAAAAAA1"] })).toBeNull();
    expect(signShareCard({ year: 2026, stats, bookIds: ["book_short"] })).toBeNull();
    expect(signShareCard({ year: 2026, stats, bookIds: ["book_AAAAAAAAAAA0"] })).toBeNull();
    expect(signShareCard({ year: 2026, stats: {} })).toBeNull();
    expect(signShareCard({ year: 2026, stats: {}, bookIds: [] })).toBeNull();
  });

  it("rejects a validly signed token that is malformed: a count of 0 or 4, a short or long id list, an id no one could spell, a stray bit, a repeat", () => {
    const id = [0, 0, 0, 0, 0, 0, 0, 0, 1];
    const prefix = [HEAD, 26, 1 | BOOKS_BIT, 5];
    expect(verifyShareToken(forge([...prefix, 1, ...id]), NOW)).toEqual({ year: 2026, stats: { prickles: 5 }, bookIds: ["book_111111111112"] });
    expect(verifyShareToken(forge([...prefix, 0]), NOW)).toBeNull();
    expect(verifyShareToken(forge([...prefix, 4, ...id, ...id, ...id, ...id]), NOW)).toBeNull();
    expect(verifyShareToken(forge([...prefix, 2, ...id]), NOW)).toBeNull();
    expect(verifyShareToken(forge([...prefix, 1, ...id, 0]), NOW)).toBeNull();
    expect(verifyShareToken(forge([...prefix, 1, ...Array(9).fill(255)]), NOW)).toBeNull();
    expect(verifyShareToken(forge([...prefix, 2, ...id, ...id]), NOW)).toBeNull();
    expect(verifyShareToken(forge([HEAD, 26, 1 | BOOKS_BIT | (BOOKS_BIT << 1), 5, 1, ...id]), NOW)).toBeNull();
    expect(verifyShareToken(forge([HEAD, 26, BOOKS_BIT]), NOW)).toBeNull();
  });
});

describe("the key list", () => {
  const card: ShareCard = { year: 2026, stats: { prickles: 5 }, bookIds: [A] };

  it("signs with the last key and puts its index in the token, and a list of one is key 0", () => {
    setKeys(list(1));
    expect(Buffer.from(signShareCard(card)!, "base64url")[0]).toBe(0x10);
    setKeys(list(3));
    expect(Buffer.from(signShareCard(card)!, "base64url")[0]).toBe(0x12);
    setKeys(list(MAX_SHARE_KEYS));
    expect(Buffer.from(signShareCard(card)!, "base64url")[0]).toBe(0x1f);
  });

  it("checks a link only with the key its index names: it keeps working when keys are appended, and not with another key in its place", () => {
    setKeys(list(2));
    const token = signShareCard(card)!;
    setKeys(list(4));
    expect(verifyShareToken(token, NOW)).toEqual(card);
    setKeys(`${KEYS[0]},other-key,${KEYS[2]}`);
    expect(verifyShareToken(token, NOW)).toBeNull();
    // The old keys are not tried: a link made with key 0, claiming index 1, fails, and so does the reverse.
    setKeys(list(1));
    const zero = signShareCard(card)!;
    const claimed = Buffer.from(zero, "base64url");
    claimed[0] = 0x11;
    setKeys(list(2));
    expect(verifyShareToken(claimed.toString("base64url"), NOW)).toBeNull();
    expect(verifyShareToken(zero, NOW)).toEqual(card);
  });

  it("shows the generic card for a link that names a retired (empty) slot, and signs new links with the key appended after it", () => {
    setKeys(list(2));
    const old = signShareCard(card)!;
    setKeys(`${KEYS[0]},,${KEYS[2]}`);
    expect(verifyShareToken(old, NOW)).toBeNull();
    const fresh = signShareCard(card)!;
    expect(Buffer.from(fresh, "base64url")[0]).toBe(0x12);
    expect(verifyShareToken(fresh, NOW)).toEqual(card);
    const zero = (setKeys(list(1)), signShareCard(card)!);
    setKeys(`${KEYS[0]},,${KEYS[2]}`);
    expect(verifyShareToken(zero, NOW)).toEqual(card);
  });

  it("signs nothing when the last slot is retired or the list is empty, but still reads links of the live keys", () => {
    setKeys(list(1));
    const zero = signShareCard(card)!;
    setKeys(`${KEYS[0]},`);
    expect(canSignShareCards()).toBe(false);
    expect(signShareCard(card)).toBeNull();
    expect(signAllCards(2026, { prickles: 3 }, [A])).toEqual({});
    expect(verifyShareToken(zero, NOW)).toEqual(card);
  });

  it("fails closed, without throwing, for an index beyond the list", () => {
    setKeys(list(3));
    const third = signShareCard(card)!;
    setKeys(list(2));
    expect(verifyShareToken(third, NOW)).toBeNull();
  });

  it("fails closed for a list of more than 16 keys, even for a link of an earlier key", () => {
    setKeys(list(1));
    const zero = signShareCard(card)!;
    setKeys(`${list(MAX_SHARE_KEYS)},one-too-many`);
    expect(canSignShareCards()).toBe(false);
    expect(signShareCard(card)).toBeNull();
    expect(verifyShareToken(zero, NOW)).toBeNull();
    setKeys(list(MAX_SHARE_KEYS));
    expect(canSignShareCards()).toBe(true);
    expect(verifyShareToken(zero, NOW)).toEqual(card);
  });

  it("trims whitespace around entries, and treats an entry with characters outside the key set as retired", () => {
    setKeys(list(1));
    const zero = signShareCard(card)!;
    setKeys(` ${KEYS[0]} , ${KEYS[1]} `);
    expect(verifyShareToken(zero, NOW)).toEqual(card);
    expect(Buffer.from(signShareCard(card)!, "base64url")[0]).toBe(0x11);
    setKeys(`${KEYS[0]},bad key with spaces`);
    expect(signShareCard(card)).toBeNull();
    expect(verifyShareToken(zero, NOW)).toEqual(card);
  });

  it("fails closed without any secret, or with a blank one", () => {
    setKeys(list(1));
    const zero = signShareCard(card)!;
    for (const value of ["", "   ", ","]) {
      setKeys(value);
      expect(canSignShareCards()).toBe(false);
      expect(signShareCard(card)).toBeNull();
      expect(verifyShareToken(zero, NOW)).toBeNull();
    }
    vi.unstubAllEnvs();
    vi.stubEnv("PENNED_SHARE_SECRET", undefined as unknown as string);
    expect(signShareCard(card)).toBeNull();
    expect(verifyShareToken(zero, NOW)).toBeNull();
  });

  it("rejects a token whose first byte is changed: another version, or another key index, even when the tag is recomputed with another key", () => {
    setKeys(list(2));
    const token = signShareCard(card)!;
    const raw = Buffer.from(token, "base64url");
    for (const first of [0x00, 0x20, 0x11 ^ 0x01, 0x10, 0x13, 0xff]) {
      const changed = Buffer.from(raw);
      changed[0] = first;
      if (first === raw[0]) continue;
      expect(verifyShareToken(changed.toString("base64url"), NOW), first.toString(16)).toBeNull();
    }
    // A correctly signed token of another version is not read.
    expect(verifyShareToken(forge([0x20, 26, 1, 5], KEYS[0]), NOW)).toBeNull();
    expect(verifyShareToken(forge([0x00, 26, 1, 5], KEYS[0]), NOW)).toBeNull();
    expect(verifyShareToken(forge([0x10, 26, 1, 5], KEYS[0]), NOW)).toEqual({ year: 2026, stats: { prickles: 5 } });
  });
});

describe("signAllCards with books", () => {
  it("signs every choice of up to 3 books with every choice of numbers, and the key says which", () => {
    const cards = signAllCards(2026, { prickles: 3, streak: 2 }, [A, B, C, "book_DDDDDDDDDDD4"]);
    // 4 choices of numbers (none, prickles, streak, both) times 1 + 4 + 6 + 4 choices of books, less the empty card.
    expect(Object.keys(cards)).toHaveLength(4 * 15 - 1);
    expect(verifyShareToken(cards[shareCardKey(["prickles", "streak"], [A, C])], NOW)).toEqual({ year: 2026, stats: { prickles: 3, streak: 2 }, bookIds: [A, C] });
    expect(verifyShareToken(cards[shareCardKey([], [B])], NOW)).toEqual({ year: 2026, stats: {}, bookIds: [B] });
    expect(cards[shareCardKey(["prickles"], [A, B, C, "book_DDDDDDDDDDD4"])]).toBeUndefined();
    expect(cards[shareCardKey(["prickles"])]).toBe(signShareCard({ year: 2026, stats: { prickles: 3 } }));
  });

  it("offers only the first books, so the table stays small", () => {
    const many = Array.from({ length: 9 }, (_, i) => `book_${"A".repeat(11)}${BASE58[i]}`);
    const cards = signAllCards(2026, { prickles: 3 }, many);
    const used = new Set(Object.keys(cards).flatMap((k) => k.split("|")[1]?.split(",") ?? []));
    expect([...used].sort()).toEqual(many.slice(0, MAX_OFFERED_BOOKS).sort());
  });

  it("without books is the table of numbers it always was, and without a secret is empty", () => {
    expect(Object.keys(signAllCards(2026, { prickles: 3, streak: 2 })).sort()).toEqual(["prickles", "prickles,streak", "streak"]);
    setKeys("");
    expect(signAllCards(2026, { prickles: 3 }, [A])).toEqual({});
  });
});

describe("the member's name in the token", () => {
  const card: ShareCard = { year: 2026, stats: { prickles: 3 }, bookIds: [A], name: "Ada Example" };
  it("comes back with the card, signed with the rest", () => {
    const token = signShareCard(card)!;
    expect(verifyShareToken(token, NOW)).toEqual(card);
    expect(verifyShareToken(signShareCard({ ...card, name: "Ada Examplf" })!, NOW)?.name).toBe("Ada Examplf");
    expect(token).not.toBe(signShareCard({ ...card, name: "Ada Examplf" }));
  });
  it("is optional, and a name the Hub would have cleaned is refused", () => {
    expect(verifyShareToken(signShareCard({ year: 2026, stats: { prickles: 3 } })!, NOW)?.name).toBeUndefined();
    expect(signShareCard({ ...card, name: "" })).toBeNull();
    expect(signShareCard({ ...card, name: " Ada  Example" })).toBeNull();
    expect(signShareCard({ ...card, name: "x".repeat(41) })).toBeNull();
  });
  it("carries a name with no books, and any non-ASCII name, in a token that fits the guard", () => {
    const token = signShareCard({ year: 2026, stats: { prickles: 3, words: 9_999_999 }, bookIds: [A, B, C], name: "é".repeat(20) })!;
    expect(token.length).toBeLessThanOrEqual(150);
    expect(verifyShareToken(token, NOW)?.name).toBe("é".repeat(20));
    expect(verifyShareToken(signShareCard({ year: 2026, stats: { prickles: 3 }, name: "Ada" })!, NOW)?.name).toBe("Ada");
  });
  it("signs every card with the name when signing them all", () => {
    for (const token of Object.values(signAllCards(2026, { prickles: 3 }, [A], "Ada  Example"))) expect(verifyShareToken(token, NOW)?.name).toBe("Ada Example");
  });
});
