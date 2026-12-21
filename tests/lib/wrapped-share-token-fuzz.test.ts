import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fc from "fast-check";
import { MAX_SHARE_NUMBER, SHARE_FIELDS, type ShareCard, type ShareField } from "@/lib/wrapped-share";
import { signShareCard, verifyShareToken } from "@/lib/wrapped-share-token";

// Property-based tests (fast-check) over the signed share token: any card the Hub can issue reads back as itself, and no edit to
// the token, whatever the character, is read as a card at all.
const NOW = new Date("2026-12-28T15:00:00Z");
const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

beforeEach(() => vi.stubEnv("WRAPPED_SHARE_SECRET", "fuzz-secret"));
afterEach(() => vi.unstubAllEnvs());

const cards = fc
  .record({
    year: fc.integer({ min: 2026, max: 2027 }),
    values: fc.array(fc.option(fc.integer({ min: 1, max: MAX_SHARE_NUMBER }), { nil: undefined }), { minLength: SHARE_FIELDS.length, maxLength: SHARE_FIELDS.length }),
  })
  .map(({ year, values }): ShareCard => {
    const stats: Partial<Record<ShareField, number>> = {};
    SHARE_FIELDS.forEach((field, i) => {
      if (values[i] !== undefined) stats[field] = values[i];
    });
    return { year, stats };
  })
  .filter((c) => Object.keys(c.stats).length > 0);

describe("the signed share token (fuzz)", () => {
  it("round trips any card that can be issued", () => {
    fc.assert(
      fc.property(cards, (card) => {
        const token = signShareCard(card);
        expect(token).not.toBeNull();
        expect(token!.length).toBeLessThanOrEqual(50);
        expect(verifyShareToken(token, NOW)).toEqual(card);
      }),
      { numRuns: 300 },
    );
  });

  it("rejects any single changed character", () => {
    fc.assert(
      fc.property(cards, fc.nat(), fc.integer({ min: 1, max: ALPHABET.length - 1 }), (card, at, shift) => {
        const token = signShareCard(card)!;
        const i = at % token.length;
        const replacement = ALPHABET[(ALPHABET.indexOf(token[i]) + shift) % ALPHABET.length];
        expect(verifyShareToken(token.slice(0, i) + replacement + token.slice(i + 1), NOW)).toBeNull();
      }),
      { numRuns: 500 },
    );
  });

  it("rejects any token with a character dropped or added", () => {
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

  it("never throws or accepts arbitrary text", () => {
    fc.assert(
      fc.property(fc.oneof(fc.string(), fc.string({ unit: "binary" }), fc.array(fc.constantFrom(...ALPHABET), { maxLength: 60 }).map((chars) => chars.join(""))), (text) => {
        expect(verifyShareToken(text, NOW)).toBeNull();
      }),
      { numRuns: 300 },
    );
  });
});
