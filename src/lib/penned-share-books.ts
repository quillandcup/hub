import sharp from "sharp";
import { getServiceRepos } from "@/lib/data/server";
import type { BookRepository } from "@/lib/data/books";
import type { MediaRepository } from "@/lib/data/media";
import { renditionOf } from "@/lib/media/library";
import { createServiceRoleClient } from "@/lib/supabase/service";
import { MAX_SHARE_BOOKS, type ShareCard } from "@/lib/penned-share";

/**
 * The books on a shared year-in-review card (docs/architecture/SHARING.md, "Signed links"). The signed link carries book ids, never
 * titles or pictures; the share page and the card picture call this when they are drawn, so a title and a cover show only while
 * the book is public on the Hedgie Bookshelf at that moment. A book that is private or community level, deleted or gone is dropped
 * without a word, and a card left with no book is the numbers alone. Titles come through the public Bookshelf's own repository
 * method with the service role (the readers are not signed in).
 */
export interface ShareBookView {
  title: string;
  /** The cover as a `data:image/png` address the card can draw, or null (no cover, or one that could not be loaded). */
  cover: string | null;
}

/** What the lookups read through: the repositories, and the storage the covers' renditions live in. Tests pass their own. */
export interface ShareBookSources {
  books: Pick<BookRepository, "publicCardBooks">;
  media: Pick<MediaRepository, "byId">;
  storage: Parameters<typeof renditionOf>[0];
}

const liveSources = (): ShareBookSources => {
  const service = createServiceRoleClient();
  const repos = getServiceRepos();
  return { books: repos.books, media: repos.media, storage: service.storage };
};

/** A cover more than this is not drawn: the shelf rendition is a few tens of kilobytes, so a bigger one is not what we made. */
export const MAX_COVER_BYTES = 2_000_000;
/** How long the covers of one card may take together before the card is drawn without them. */
export const COVER_TIMEOUT_MS = 3000;
const COVER_TYPES = new Set(["image/webp", "image/jpeg", "image/png"]);

/**
 * The public books of a card, in the order the member ticked them, titles only (the share page). Dropped silently: a book that is not
 * public now, deleted, unknown, or whose title has nothing a built-in font can draw.
 */
export async function shareTitles(card: ShareCard | null, books: Pick<BookRepository, "publicCardBooks"> = getServiceRepos().books): Promise<string[]> {
  return (await publicBooksOf(card, books)).map((b) => b.title);
}

async function publicBooksOf(card: ShareCard | null, books: Pick<BookRepository, "publicCardBooks">) {
  const ids = card?.bookIds ?? [];
  if (ids.length === 0) return [];
  const found = new Map((await books.publicCardBooks(ids.slice(0, MAX_SHARE_BOOKS))).map((b) => [b.id, b]));
  // In the order the member ticked them in, which the signature fixes.
  return ids.flatMap((id) => {
    const book = found.get(id);
    const title = book ? drawableTitle(book.title) : "";
    return book && title ? [{ title, coverAssetId: book.cover_asset_id }] : [];
  });
}

/** The public books of a card with their covers, for the picture. A cover that cannot be had in time is null, and the book shows its title alone. */
export async function shareBooks(card: ShareCard | null, sources: ShareBookSources = liveSources()): Promise<ShareBookView[]> {
  const books = await publicBooksOf(card, sources.books);
  if (books.length === 0) return [];
  const covers = await withTimeout(Promise.all(books.map((b) => (b.coverAssetId ? coverDataUri(b.coverAssetId, sources) : null))), COVER_TIMEOUT_MS, books.map(() => null));
  return books.map((b, i) => ({ title: b.title, cover: covers[i] }));
}

async function withTimeout<T>(work: Promise<T>, ms: number, fallback: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<T>((resolve) => {
    timer = setTimeout(() => resolve(fallback), ms);
  });
  try {
    return await Promise.race([work, late]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * A book's cover as a PNG data address, from the shelf size of the library image the book uses (the same rendition the public
 * Bookshelf shows). It is read from our own storage by the image's id, never by a web address, so a link in a column can never make
 * the server fetch anything. Any problem (no image, deleted, not there, too big, not an image type, corrupt) is null.
 */
async function coverDataUri(assetId: string, { media, storage }: ShareBookSources): Promise<string | null> {
  try {
    const asset = await media.byId(assetId);
    if (!asset || asset.deleted_at) return null;
    const result = await renditionOf(storage, asset, "book_cover_shelf");
    if (!result.ok || result.body.byteLength > MAX_COVER_BYTES || !COVER_TYPES.has(result.contentType.split(";")[0].trim())) return null;
    // The card's drawing library takes PNG and JPEG, and the shelf rendition is WebP: convert it, at the size it was made.
    const png = await sharp(Buffer.from(result.body)).resize({ width: 290, height: 430, fit: "inside", withoutEnlargement: true }).png().toBuffer();
    return `data:image/png;base64,${png.toString("base64")}`;
  } catch {
    return null;
  }
}

/** What a built-in font can draw: Latin letters, digits, marks, punctuation and a few symbols. Emoji and other scripts are not, and are left out. */
const NOT_DRAWABLE = /[^\p{Script=Latin}̀-ͯ\p{N}\p{P}\s+=<>$~^|`]/gu;

/**
 * A title as plain text the card can draw: whitespace made single, and anything the built-in font has no letter for removed (an emoji
 * would make the image library fetch a font from a CDN, and a title is never worth a failed picture). Empty when nothing is left, and
 * then the title is simply not shown.
 */
export function drawableTitle(title: string): string {
  // Some pictographs are also punctuation (U+3030 wavy dash, U+303D part alternation mark), so they pass the filter above and are removed here.
  return title.replace(NOT_DRAWABLE, "").replace(/\p{Extended_Pictographic}/gu, "").replace(/\s+/g, " ").trim();
}

/** A word cut to at most `max` characters, the last of them an ellipsis. */
const cutWord = (word: string, max: number) => (word.length <= max ? word : `${word.slice(0, Math.max(1, max - 1))}…`);

/**
 * A title split into at most `maxLines` lines of about `perLine` characters, on spaces only, the last one ending in an ellipsis when
 * the title was cut. A word is never split in two: one longer than a line is cut at the end of its own line with an ellipsis and the
 * rest of it is dropped (`fitTitle` first tries a smaller size so that it fits whole).
 */
export function titleLines(title: string, perLine: number, maxLines: number): string[] {
  const words = title.replace(/\s+/g, " ").trim().split(" ").filter(Boolean);
  const lines: string[] = [];
  let i = 0;
  while (i < words.length && lines.length < maxLines) {
    let line = cutWord(words[i], perLine);
    i++;
    while (i < words.length && !line.endsWith("…") && line.length + 1 + words[i].length <= perLine) {
      line += ` ${words[i]}`;
      i++;
    }
    lines.push(line);
  }
  if (i < words.length) {
    // More title than lines: the last line gives up whole words until its ellipsis fits, or a single word is cut.
    let last = lines[lines.length - 1].replace(/…$/, "");
    while (last.length + 1 > perLine && last.includes(" ")) last = last.slice(0, last.lastIndexOf(" "));
    lines[lines.length - 1] = `${last.length + 1 > perLine ? last.slice(0, Math.max(1, perLine - 1)) : last}…`.replace(/[\s.,;:]+…$/, "…");
  }
  return lines;
}

/** The smallest a title is drawn, as a share of the size the layout gives it. */
const MIN_TITLE_SHARE = 0.55;

/**
 * A title for a space `size` px, `perLine` characters and `lines` lines large (`CardLayout`): the size is stepped down, as far as
 * a readable minimum, until its longest word fits a line whole (a line holds `perLine * size / s` characters at size `s`), then
 * `titleLines` breaks it on spaces. A word still too long at the minimum is cut with an ellipsis, never in the middle.
 */
export function fitTitle(title: string, { size, perLine, lines }: { size: number; perLine: number; lines: number }): { size: number; lines: string[] } {
  const longest = Math.max(0, ...title.split(/\s+/).map((w) => w.length));
  const min = Math.max(1, Math.round(size * MIN_TITLE_SHARE));
  let s = size;
  while (s > min && Math.floor((perLine * size) / s) < longest) s--;
  return { size: s, lines: titleLines(title, Math.floor((perLine * size) / s), lines) };
}
