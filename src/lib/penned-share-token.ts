import { createHmac, timingSafeEqual } from "node:crypto";
import { isId } from "@/lib/ids";
import { MAX_OFFERED_BOOKS, MAX_SHARE_AWARDS, MAX_SHARE_BOOKS, MAX_SHARE_NAME_BYTES, MAX_SHARE_NUMBER, SHARE_FIELDS, cleanShareName, shareCardKey, unpackBadges, type ShareCard, type ShareField } from "@/lib/penned-share";
import { PENNED_FIRST_YEAR } from "@/lib/penned";

/**
 * The signed token in a shared year-in-review address (`/penned/share?c=<token>`, docs/architecture/SHARING.md, "Signed links").
 * Server only: it reads `PENNED_SHARE_SECRET`, which never reaches the browser (the member's page signs every card they could pick
 * on the server, and passes the finished tokens down).
 *
 * Layout, before base64url: one byte with the format version in its high four bits and the key index in its low four, one byte for
 * the year (minus 2000), one byte with a bit per field in `SHARE_FIELDS` order (and the books bit), then each ticked number as a
 * varint (7 bits per byte), then the books, then the first 10 bytes of HMAC-SHA256 over a fixed label and all of those bytes, the
 * first one included, so neither the version nor the key index can be altered. A card of two numbers is 16 bytes, 22 characters. A
 * token is accepted only if it decodes and encodes back to the very same bytes, so there is exactly one spelling of a card.
 *
 * The `badges` number is packed: `count * 8 + mask` (`packBadges`, `src/lib/penned-share.ts`), the mask saying which of retreats, programs and
 * courses the count is made of (never general badges), so the card can name what it counts without another field. A value that does
 * not unpack (no sort, or fewer than one per sort) is refused both ways, so there is one meaning of it. The 10,000,000 ceiling applies to the packed
 * value and still fits 4 varint bytes.
 *
 * Books: mask bit 6 says book ids follow the numbers, as one count byte (1 to 3) and then each `book_` id as 9 bytes (its 12 base58
 * characters read as one 72-bit number). They are signed with the numbers, so an id cannot be swapped or added without the Hub's
 * key. Never a title: the page and the picture look titles up when they are drawn, and only for books that are public then
 * (`src/lib/penned-share-books.ts`). Three books and two numbers are 44 bytes, 59 characters.
 *
 * Awards: the mask has no bit left, so a card with awards is format version 2 (one without stays version 1, and its tokens are
 * unchanged). In version 2 the awards come after the books and before the name, as one count byte (1 to 3) and then each
 * `member_awards` id as its 16 bytes (a lowercase uuid). They are signed with the rest, so an id cannot be swapped or added without
 * the Hub's key. Never a name: the page and the picture look names up when they are drawn, and only for awards that are public and
 * not deleted then (`src/lib/penned-share-awards.ts`). Three awards, three books and six numbers are 155 bytes, 207 characters.
 *
 * Name: mask bit 7 says the member's name follows the books, as one length byte (1 to 40) and that many bytes of UTF-8, signed with
 * the rest. It is what the shared page and the link preview call the card ("Ada Example's 2026 at Quill & Cup"); a name that
 * `cleanShareName` would change is refused, so there is one spelling of it too.
 *
 * Keys: `PENNED_SHARE_SECRET` is a comma separated list, and a key's position is its key index (0 to 15). New links are signed with
 * the last entry; a link is verified with only the key its index names. An empty entry is a retired key, and a link that names it
 * is the generic card. A single value is a list of one. Anything that does not make a usable list (empty, more than 16 entries, an
 * entry with characters outside `KEY_CHARS`) fails closed: nothing is signed or accepted, and nothing throws.
 */
// Part of every signed link: changing it invalidates links signed with the old label ("wrapped-share-card-v1"). Fine here: the feature had not launched, only test links existed when it was renamed (docs/product/PENNED.md).
const LABEL = "penned-share-card-v1";
/** Version 1: numbers, books, name. Version 2 is the same with the awards section, used only for a card that has awards. */
const FORMAT_VERSION = 1;
const AWARDS_VERSION = 2;
const AWARD_ID_BYTES = 16;
const UUID_FORM = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const TAG_BYTES = 10;
const YEAR_BASE = 2000;
/** The most keys a list may hold: the key index is four bits. */
export const MAX_SHARE_KEYS = 16;
/** What a key may be made of: hex or base64url characters, and the few more `openssl rand` and base64 produce. No comma, no space. */
const KEY_CHARS = /^[A-Za-z0-9_+/=.~-]*$/;
/** Longest valid token: version and key index, year, mask, six numbers of up to 4 bytes, a count and three book ids, a count and three award ids, the name and the tag, as base64url. A guard before any decoding. */
const MAX_TOKEN_CHARS = 210;
const BOOKS_BIT = SHARE_FIELDS.length;
const NAME_BIT = BOOKS_BIT + 1;
const BASE58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const ID_CHARS = 12;
const ID_BYTES = 9;
const BOOK_PREFIX = "book_";
const ZERO = BigInt(0);
const B8 = BigInt(8);
const B58 = BigInt(58);
const B255 = BigInt(255);

/** A `book_` id as 9 bytes: its 12 base58 characters read as one number, most significant first. Null for anything that is not a book id. */
function bookIdBytes(id: string): number[] | null {
  if (!isId(id, "book")) return null;
  let n = ZERO;
  for (const ch of id.slice(BOOK_PREFIX.length)) n = n * B58 + BigInt(BASE58.indexOf(ch));
  const out: number[] = [];
  for (let i = 0; i < ID_BYTES; i++) {
    out.unshift(Number(n & B255));
    n >>= B8;
  }
  return out;
}

/** The id for 9 bytes, or null when they are a number no id spells (58 to the 12th or more). */
function bookIdOf(bytes: Buffer): string | null {
  let n = ZERO;
  for (const b of bytes) n = (n << B8) | BigInt(b);
  let limit = BigInt(1);
  for (let i = 0; i < ID_CHARS; i++) limit *= B58;
  if (n >= limit) return null;
  let chars = "";
  for (let i = 0; i < ID_CHARS; i++) {
    chars = BASE58[Number(n % B58)] + chars;
    n /= B58;
  }
  return BOOK_PREFIX + chars;
}

/** An award id as its 16 bytes. Null for anything but a lowercase, hyphenated uuid (the one spelling of it). */
function awardIdBytes(id: string): number[] | null {
  return UUID_FORM.test(id) ? [...Buffer.from(id.replace(/-/g, ""), "hex")] : null;
}

/** The uuid for 16 bytes, lowercase and hyphenated. */
function awardIdOf(bytes: Buffer): string {
  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/**
 * The keys by index, from `PENNED_SHARE_SECRET`: entries split at commas and trimmed, an empty or unusable one is "" (retired).
 * Null when there is no usable list at all, so the caller fails closed.
 */
function keys(): string[] | null {
  const raw = process.env.PENNED_SHARE_SECRET;
  if (!raw || !raw.trim()) return null;
  const list = raw.split(",").map((entry) => entry.trim());
  if (list.length > MAX_SHARE_KEYS) return null;
  return list.map((entry) => (KEY_CHARS.test(entry) ? entry : ""));
}

/** The key new links are signed with (the last entry) and its index, or null when there is none (no list, or the last entry is retired). */
function currentKey(): { key: string; index: number } | null {
  const list = keys();
  if (!list) return null;
  const index = list.length - 1;
  return list[index] ? { key: list[index], index } : null;
}

/** Whether links can be signed here at all. Without a usable key every card is the generic one. */
export const canSignShareCards = (): boolean => currentKey() !== null;

function tag(payload: Buffer, key: string): Buffer {
  return createHmac("sha256", key).update(LABEL).update(payload).digest().subarray(0, TAG_BYTES);
}

function encodePayload(card: ShareCard, keyIndex: number): Buffer | null {
  const offset = card.year - YEAR_BASE;
  if (!Number.isInteger(offset) || offset < 0 || offset > 255) return null;
  const awardIds = card.awardIds ?? [];
  const bytes: number[] = [((awardIds.length > 0 ? AWARDS_VERSION : FORMAT_VERSION) << 4) | keyIndex, offset, 0];
  SHARE_FIELDS.forEach((field, bit) => {
    const value = card.stats[field];
    if (value === undefined) return;
    bytes[2] |= 1 << bit;
    let rest = value;
    while (rest >= 0x80) {
      bytes.push((rest & 0x7f) | 0x80);
      rest = Math.floor(rest / 0x80);
    }
    bytes.push(rest);
  });
  const ids = card.bookIds ?? [];
  if (ids.length > 0) {
    if (ids.length > MAX_SHARE_BOOKS || new Set(ids).size !== ids.length) return null;
    bytes[2] |= 1 << BOOKS_BIT;
    bytes.push(ids.length);
    for (const id of ids) {
      const idBytes = bookIdBytes(id);
      if (!idBytes) return null;
      bytes.push(...idBytes);
    }
  }
  if (awardIds.length > 0) {
    if (awardIds.length > MAX_SHARE_AWARDS || new Set(awardIds).size !== awardIds.length) return null;
    bytes.push(awardIds.length);
    for (const id of awardIds) {
      const idBytes = awardIdBytes(id);
      if (!idBytes) return null;
      bytes.push(...idBytes);
    }
  }
  if (card.name !== undefined) {
    const name = Buffer.from(card.name, "utf8");
    if (card.name === "" || cleanShareName(card.name) !== card.name || name.length > MAX_SHARE_NAME_BYTES) return null;
    bytes[2] |= 1 << NAME_BIT;
    bytes.push(name.length, ...name);
  }
  return Buffer.from(bytes);
}

function decodePayload(payload: Buffer, now: Date): ShareCard | null {
  const version = payload[0] >> 4;
  if (payload.length < 4 || (version !== FORMAT_VERSION && version !== AWARDS_VERSION)) return null;
  const keyIndex = payload[0] & 0x0f;
  const year = YEAR_BASE + payload[1];
  if (year < PENNED_FIRST_YEAR || year > now.getUTCFullYear() + 1) return null;
  const mask = payload[2];
  const stats: Partial<Record<ShareField, number>> = {};
  let at = 3;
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
    if (field === "badges" && !unpackBadges(value)) return null;
    stats[field] = value;
  }
  const bookIds: string[] = [];
  if (mask & (1 << BOOKS_BIT)) {
    const count = payload[at++];
    if (!(count >= 1 && count <= MAX_SHARE_BOOKS) || payload.length - at < count * ID_BYTES) return null;
    for (let i = 0; i < count; i++) {
      const id = bookIdOf(payload.subarray(at + i * ID_BYTES, at + (i + 1) * ID_BYTES));
      if (!id) return null;
      bookIds.push(id);
    }
    at += count * ID_BYTES;
  }
  const awardIds: string[] = [];
  if (version === AWARDS_VERSION) {
    const count = payload[at++];
    if (!(count >= 1 && count <= MAX_SHARE_AWARDS) || payload.length - at < count * AWARD_ID_BYTES) return null;
    for (let i = 0; i < count; i++) awardIds.push(awardIdOf(payload.subarray(at + i * AWARD_ID_BYTES, at + (i + 1) * AWARD_ID_BYTES)));
    at += count * AWARD_ID_BYTES;
  }
  let name: string | undefined;
  if (mask & (1 << NAME_BIT)) {
    const length = payload[at++];
    if (!(length >= 1 && length <= MAX_SHARE_NAME_BYTES) || payload.length - at !== length) return null;
    name = payload.subarray(at, at + length).toString("utf8");
  } else if (at !== payload.length) return null;
  if (Object.keys(stats).length === 0 && bookIds.length === 0 && awardIds.length === 0) return null;
  const card: ShareCard = { year, stats, ...(bookIds.length > 0 ? { bookIds } : {}), ...(awardIds.length > 0 ? { awardIds } : {}), ...(name ? { name } : {}) };
  // One spelling only: whatever decoded must encode to exactly these bytes.
  return encodePayload(card, keyIndex)?.equals(payload) ? card : null;
}

/** The token for a card, signed with the current key, or null when there is none, nothing on the card, a number that cannot be on it, books that are more than 3, repeated or not book ids, or awards that are more than 3, repeated or not lowercase uuids. */
export function signShareCard(card: ShareCard): string | null {
  const current = currentKey();
  if (!current) return null;
  const values = Object.values(card.stats);
  if (values.length === 0 && !card.bookIds?.length && !card.awardIds?.length) return null;
  if (values.some((v) => !Number.isInteger(v) || v < 1 || v > MAX_SHARE_NUMBER)) return null;
  if (card.stats.badges !== undefined && !unpackBadges(card.stats.badges)) return null;
  const payload = encodePayload(card, current.index);
  if (!payload) return null;
  return Buffer.concat([payload, tag(payload, current.key)]).toString("base64url");
}

/**
 * The card a token describes, or null for anything the Hub did not issue: missing, tampered, truncated, another version, a key that
 * is retired or not in the list, no usable list. Only the key the token's own index names is tried.
 */
export function verifyShareToken(token: string | null | undefined, now: Date = new Date()): ShareCard | null {
  const list = keys();
  if (!list || !token || token.length > MAX_TOKEN_CHARS || !/^[A-Za-z0-9_-]+$/.test(token)) return null;
  const raw = Buffer.from(token, "base64url");
  if (raw.toString("base64url") !== token || raw.length <= TAG_BYTES) return null;
  const payload = raw.subarray(0, raw.length - TAG_BYTES);
  const key = list[payload[0] & 0x0f];
  if (!key || !timingSafeEqual(raw.subarray(raw.length - TAG_BYTES), tag(payload, key))) return null;
  return decodePayload(payload, now);
}

/**
 * Every card a member could pick, signed, keyed by `shareCardKey` of its fields and books: short strings, so the page can hand them
 * to the browser and the browser never needs the secret or a round trip. `bookIds` are the books the member may tick (public ones,
 * in the page's order; only the first `MAX_OFFERED_BOOKS` are offered), and every choice of up to 3 of them is signed, with or
 * without each choice of numbers. `awardIds` are the member's public awards of the year (the first `MAX_SHARE_AWARDS`): they are on every
 * card, not ticked, so they do not multiply the table. Empty without a secret (the share step is hidden).
 */
export function signAllCards(year: number, available: Partial<Record<ShareField, number>>, bookIds: readonly string[] = [], memberName?: string, awardIds: readonly string[] = []): Record<string, string> {
  const awards = awardIds.slice(0, MAX_SHARE_AWARDS);
  const name = cleanShareName(memberName);
  const fields = SHARE_FIELDS.filter((f) => available[f] !== undefined);
  const offered = bookIds.slice(0, MAX_OFFERED_BOOKS);
  const bookChoices: string[][] = [[]];
  for (let subset = 1; subset < 1 << offered.length; subset++) {
    const chosen = offered.filter((_, i) => subset & (1 << i));
    if (chosen.length <= MAX_SHARE_BOOKS) bookChoices.push(chosen);
  }
  const out: Record<string, string> = {};
  for (let subset = 0; subset < 1 << fields.length; subset++) {
    const chosen = fields.filter((_, i) => subset & (1 << i));
    const stats: Partial<Record<ShareField, number>> = {};
    for (const f of chosen) stats[f] = available[f];
    for (const books of bookChoices) {
      const token = signShareCard({ year, stats, ...(books.length > 0 ? { bookIds: books } : {}), ...(awards.length > 0 ? { awardIds: awards } : {}), ...(name ? { name } : {}) });
      if (token) out[shareCardKey(chosen, books)] = token;
    }
  }
  return out;
}
