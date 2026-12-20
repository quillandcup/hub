import { createHmac, timingSafeEqual } from "node:crypto";
import { MAX_SHARE_NUMBER, SHARE_FIELDS, shareFieldsKey, type ShareCard, type ShareField } from "@/lib/wrapped-share";
import { WRAPPED_FIRST_YEAR } from "@/lib/wrapped";

/**
 * The signed token in a shared year-in-review address (`/wrapped/share?c=<token>`, docs/architecture/SHARING.md, "Signed links").
 * Server only: it reads `WRAPPED_SHARE_SECRET`, which never reaches the browser (the member's page signs every card they could pick
 * on the server, and passes the finished tokens down).
 *
 * Layout, before base64url: one byte for the year (minus 2000), one byte with a bit per field in `SHARE_FIELDS` order, then each
 * ticked number as a varint (7 bits per byte), then the first 10 bytes of HMAC-SHA256 over a fixed label and those bytes. A card of
 * two numbers is 15 bytes, 20 characters. A token is accepted only if it decodes and encodes back to the very same characters, so
 * there is exactly one spelling of a card and a changed character cannot decode to the same card.
 */
const LABEL = "wrapped-share-card-v1";
const TAG_BYTES = 10;
const YEAR_BASE = 2000;
/** Longest valid token: year, mask, six numbers of up to 4 bytes, and the tag, as base64url. A guard before any decoding. */
const MAX_TOKEN_CHARS = 48;

function secret(): string | null {
  return process.env.WRAPPED_SHARE_SECRET || null;
}

/** Whether links can be signed here at all. Without a secret every card is the generic one. */
export const canSignShareCards = (): boolean => secret() !== null;

function tag(payload: Buffer, key: string): Buffer {
  return createHmac("sha256", key).update(LABEL).update(payload).digest().subarray(0, TAG_BYTES);
}

function encodePayload(card: ShareCard): Buffer | null {
  const offset = card.year - YEAR_BASE;
  if (!Number.isInteger(offset) || offset < 0 || offset > 255) return null;
  const bytes: number[] = [offset, 0];
  SHARE_FIELDS.forEach((field, bit) => {
    const value = card.stats[field];
    if (value === undefined) return;
    bytes[1] |= 1 << bit;
    let rest = value;
    while (rest >= 0x80) {
      bytes.push((rest & 0x7f) | 0x80);
      rest = Math.floor(rest / 0x80);
    }
    bytes.push(rest);
  });
  return Buffer.from(bytes);
}

function decodePayload(payload: Buffer, now: Date): ShareCard | null {
  if (payload.length < 3) return null;
  const year = YEAR_BASE + payload[0];
  if (year < WRAPPED_FIRST_YEAR || year > now.getUTCFullYear() + 1) return null;
  const mask = payload[1];
  const stats: Partial<Record<ShareField, number>> = {};
  let at = 2;
  for (const [bit, field] of SHARE_FIELDS.entries()) {
    if (!(mask & (1 << bit))) continue;
    let value = 0;
    let scale = 1;
    for (let i = 0; ; i++) {
      if (i > 3 || at >= payload.length) return null;
      const byte = payload[at++];
      value += (byte & 0x7f) * scale;
      scale *= 0x80;
      if (!(byte & 0x80)) break;
    }
    if (value < 1 || value > MAX_SHARE_NUMBER) return null;
    stats[field] = value;
  }
  if (Object.keys(stats).length === 0 || mask >> SHARE_FIELDS.length !== 0) return null;
  const card = { year, stats };
  // One spelling only: whatever decoded must encode to exactly these bytes.
  return encodePayload(card)?.equals(payload) ? card : null;
}

/** The token for a card, or null when there is no secret, no number, or a number that cannot be on a card. */
export function signShareCard(card: ShareCard): string | null {
  const key = secret();
  if (!key) return null;
  const values = Object.values(card.stats);
  if (values.length === 0 || values.some((v) => !Number.isInteger(v) || v < 1 || v > MAX_SHARE_NUMBER)) return null;
  const payload = encodePayload(card);
  if (!payload) return null;
  return Buffer.concat([payload, tag(payload, key)]).toString("base64url");
}

/** The card a token describes, or null for anything the Hub did not issue: missing, tampered, truncated, another year's rules, no secret. */
export function verifyShareToken(token: string | null | undefined, now: Date = new Date()): ShareCard | null {
  const key = secret();
  if (!key || !token || token.length > MAX_TOKEN_CHARS || !/^[A-Za-z0-9_-]+$/.test(token)) return null;
  const raw = Buffer.from(token, "base64url");
  if (raw.toString("base64url") !== token || raw.length <= TAG_BYTES) return null;
  const payload = raw.subarray(0, raw.length - TAG_BYTES);
  if (!timingSafeEqual(raw.subarray(raw.length - TAG_BYTES), tag(payload, key))) return null;
  return decodePayload(payload, now);
}

/**
 * Every card a member could pick, signed, keyed by `shareFieldsKey` of its fields: a few dozen short strings at most, so the page can
 * hand them to the browser and the browser never needs the secret or a round trip. Empty without a secret (the share step is hidden).
 */
export function signAllCards(year: number, available: Partial<Record<ShareField, number>>): Record<string, string> {
  const fields = SHARE_FIELDS.filter((f) => available[f] !== undefined);
  const out: Record<string, string> = {};
  for (let subset = 1; subset < 1 << fields.length; subset++) {
    const chosen = fields.filter((_, i) => subset & (1 << i));
    const stats: Partial<Record<ShareField, number>> = {};
    for (const f of chosen) stats[f] = available[f];
    const token = signShareCard({ year, stats });
    if (token) out[shareFieldsKey(chosen)] = token;
  }
  return out;
}
