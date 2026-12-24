import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { packBadges, MAX_SHARE_NUMBER, SHARE_FIELDS, shareFieldsKey, type ShareCard } from "@/lib/penned-share";
import { canSignShareCards, signAllCards, signShareCard, verifyShareToken } from "@/lib/penned-share-token";

const NOW = new Date("2026-12-28T15:00:00Z");
const card: ShareCard = { year: 2026, stats: { prickles: 142, streak: 12 } };
const BASE64URL = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

beforeEach(() => {
  vi.stubEnv("PENNED_SHARE_SECRET", "test-secret-one");
});
afterEach(() => vi.unstubAllEnvs());

/** Another character in the same alphabet at one position. */
const change = (token: string, at: number) => token.slice(0, at) + (token[at] === "A" ? "B" : "A") + token.slice(at + 1);

describe("a signed share token", () => {
  it("round trips the card, and is short: 22 characters for two numbers", () => {
    const token = signShareCard(card)!;
    expect(token).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(token).toHaveLength(22);
    expect(verifyShareToken(token, NOW)).toEqual(card);
  });

  it("stays well under 60 characters with every number at its largest", () => {
    const full: ShareCard = { year: 2026, stats: Object.fromEntries(SHARE_FIELDS.map((f) => [f, f === "badges" ? MAX_SHARE_NUMBER - 7 : MAX_SHARE_NUMBER])) };
    const token = signShareCard(full)!;
    expect(token.length).toBeLessThanOrEqual(50);
    expect(verifyShareToken(token, NOW)).toEqual(full);
  });

  it("round trips a packed badges value and refuses one that does not unpack, signed or not", () => {
    const packed: ShareCard = { year: 2026, stats: { badges: packBadges(3, 5) } };
    expect(verifyShareToken(signShareCard(packed)!, NOW)).toEqual(packed);
    expect(signShareCard({ year: 2026, stats: { badges: 5 } })).toBeNull();
    expect(signShareCard({ year: 2026, stats: { badges: packBadges(1, 3) } })).toBeNull();
    expect(signShareCard({ year: 2026, stats: { badges: 8 } })).toBeNull();
  });

  it("is the same token for the same card, and a different one for a different number or year", () => {
    expect(signShareCard(card)).toBe(signShareCard({ year: 2026, stats: { streak: 12, prickles: 142 } }));
    expect(signShareCard(card)).not.toBe(signShareCard({ year: 2026, stats: { prickles: 143, streak: 12 } }));
    expect(signShareCard(card)).not.toBe(signShareCard({ year: 2027, stats: card.stats }));
  });

  it("refuses a tampered number: the figure is part of what is signed", () => {
    const token = signShareCard(card)!;
    for (let i = 0; i < 4; i++) expect(verifyShareToken(change(token, i), NOW), `character ${i}`).toBeNull();
  });

  it("refuses a tampered tag", () => {
    const token = signShareCard(card)!;
    for (let i = 4; i < token.length; i++) expect(verifyShareToken(change(token, i), NOW), `character ${i}`).toBeNull();
  });

  it("refuses a truncated or lengthened token, and anything that is not one", () => {
    const token = signShareCard(card)!;
    for (const bad of [token.slice(0, -1), token.slice(0, 10), token + "A", token + token, "", "A", "not a token", "142", `${token}!`, "%00", "../../etc"]) {
      expect(verifyShareToken(bad, NOW), bad).toBeNull();
    }
    expect(verifyShareToken(null, NOW)).toBeNull();
    expect(verifyShareToken(undefined, NOW)).toBeNull();
  });

  it("refuses a token signed with another secret", () => {
    const token = signShareCard(card)!;
    vi.stubEnv("PENNED_SHARE_SECRET", "test-secret-two");
    expect(verifyShareToken(token, NOW)).toBeNull();
  });

  it("refuses a link signed under the old Wrapped label (the signing label was renamed with the feature)", () => {
    const payload = Buffer.from(signShareCard(card)!, "base64url").subarray(0, -10);
    const tag = createHmac("sha256", "test-secret-one").update("wrapped-share-card-v1").update(payload).digest().subarray(0, 10);
    expect(verifyShareToken(Buffer.concat([payload, tag]).toString("base64url"), NOW)).toBeNull();
  });

  it("refuses a year the Hub has no data for, even when it is signed", () => {
    expect(verifyShareToken(signShareCard({ year: 2025, stats: { prickles: 5 } })!, NOW)).toBeNull();
    expect(verifyShareToken(signShareCard({ year: 2040, stats: { prickles: 5 } })!, NOW)).toBeNull();
    expect(verifyShareToken(signShareCard({ year: 2027, stats: { prickles: 5 } })!, NOW)).toEqual({ year: 2027, stats: { prickles: 5 } });
  });

  it("is never signed for a card that cannot be real", () => {
    expect(signShareCard({ year: 2026, stats: {} })).toBeNull();
    expect(signShareCard({ year: 2026, stats: { prickles: 0 } })).toBeNull();
    expect(signShareCard({ year: 2026, stats: { prickles: 1.5 } })).toBeNull();
    expect(signShareCard({ year: 2026, stats: { prickles: MAX_SHARE_NUMBER + 1 } })).toBeNull();
    expect(signShareCard({ year: 1999, stats: { prickles: 3 } })).toBeNull();
    expect(signShareCard({ year: 2400, stats: { prickles: 3 } })).toBeNull();
  });

  it("fails closed without a secret: nothing is signed, and nothing verifies", () => {
    const token = signShareCard(card)!;
    vi.stubEnv("PENNED_SHARE_SECRET", "");
    expect(canSignShareCards()).toBe(false);
    expect(signShareCard(card)).toBeNull();
    expect(signAllCards(2026, { prickles: 3 })).toEqual({});
    expect(verifyShareToken(token, NOW)).toBeNull();
  });

  it("does not accept the old unsigned form of an address as a token", () => {
    expect(verifyShareToken("y=2026&prickles=142", NOW)).toBeNull();
  });
});

describe("signAllCards", () => {
  it("signs every combination of the numbers the member has, under the key of its fields", () => {
    const all = signAllCards(2026, { prickles: 10, streak: 3, words: 500 });
    expect(Object.keys(all).sort()).toEqual(["prickles", "prickles,streak", "prickles,streak,words", "prickles,words", "streak", "streak,words", "words"]);
    expect(verifyShareToken(all["prickles,words"], NOW)).toEqual({ year: 2026, stats: { prickles: 10, words: 500 } });
    expect(all[shareFieldsKey(["words", "prickles", "streak"])]).toBe(signShareCard({ year: 2026, stats: { prickles: 10, streak: 3, words: 500 } }));
  });

  it("has nothing for a member with nothing to share", () => {
    expect(signAllCards(2026, {})).toEqual({});
  });
});
