import { isId } from "@/lib/ids";
import { randomInt } from "@/lib/random-int";
import { fetchAllRows, fetchRowWindow } from "@/lib/supabase/paginate";
import type { Db, Insert, Row, Update } from "./db";
import type { InMemoryDataset } from "./in-memory";
import { BOOK_FORMATS, rowEditions, storedEditions, type BookEdition } from "@/lib/book-editions";
import { isVisibility, type Visibility } from "@/lib/writing-visibility";

/** The level a book is at: only the member (private), signed-in members (community) or the web (public). */
export type BookVisibility = Visibility;

/** A book on a member's bookshelf (`member_books`). A deleted one keeps its row, with `deleted_at` set. */
// `book_member` in the generated row is the author function, not a column.
export type BookRow = Omit<Row<"member_books">, "book_member" | "visibility"> & { visibility: BookVisibility };
// The editions go in as `BookEdition`s; the column holds them as JSON (`storedEditions`).
export type NewBook = Omit<Insert<"member_books">, "editions" | "visibility"> & { editions: BookEdition[]; visibility?: BookVisibility };
export type BookPatch = Omit<Update<"member_books">, "editions" | "visibility"> & { editions?: BookEdition[]; visibility?: BookVisibility };

/** What the bookshelf page shows for a book: the book, and its author's names (null when the member is gone). */
export type ShelfBook = Pick<BookRow, "id" | "member_id" | "title" | "description" | "cover_url" | "published_date" | "genres" | "pen_name"> & {
  editions: BookEdition[];
  author: { name: string; display_name: string | null } | null;
};

/** What a member's profile shows for each book. */
export type ProfileBook = Pick<BookRow, "id" | "title" | "cover_url" | "published_date"> & { editions: BookEdition[] };

/** One of a member's own books with the library image behind its cover. */
export type MyBook = Pick<BookRow, "id" | "title" | "description" | "cover_url" | "published_date" | "genres" | "project_id" | "pen_name" | "visibility"> & {
  editions: BookEdition[];
  cover_asset: { id: string; width: number; height: number } | null;
};

export type BookSearch = {
  /** Who is searching: a private book is found only by its own member, whoever else asks (staff included). */
  viewerId: string;
  /** Every word must be in the title or the description (case-insensitive). */
  words: string[];
  /** Only books by these members; null = anyone. Keep it short (a few dozen ids). */
  authorIds: string[] | null;
  /** Published on or after this date (a day, YYYY-MM-DD) / before this date. */
  after?: string;
  before?: string;
  limit: number;
  offset: number;
};

export type BookHit = Pick<BookRow, "id" | "title" | "description" | "cover_url" | "published_date" | "pen_name"> & { author: { id: string; name: string } | null };

/** What the public Bookshelf shows for a book: only what its card on the web needs, never an id or the member. */
export type PublicBook = Pick<BookRow, "title" | "cover_url" | "published_date" | "genres"> & {
  /** The name on the book: its own pen name, else the member's display name, else null. Never the legal name. */
  author: string | null;
  /** The link of the first edition (print before ebook), or null. */
  purchase_url: string | null;
};

/** What a shared card needs of a book at the globe: its id (so a caller can keep its own order), its title, and the library image of its cover to draw. No author, no member. */
export type PublicCardBook = Pick<BookRow, "id" | "title" | "cover_asset_id">;

export type PublicShelfQuery = {
  /** Only books with this genre tag (case-insensitive); null = every genre. */
  genre: string | null;
  /** Most books to return (the block's own cap). */
  limit: number;
};

/** A book whose cover is still a link, not a library image. */
export type BookWithLegacyCover = Pick<BookRow, "id" | "member_id" | "title" | "cover_url">;

/** What matching a book to the name listed for it on the old Bookshelf page needs: never a description, cover or link. */
export type BookAuthorRow = Pick<BookRow, "id" | "member_id" | "title" | "pen_name">;

/** A live book with its publication day and owner, for the year in review: the member's own page and the batched "has something" check. */
export type PublishedBook = Pick<BookRow, "id" | "member_id" | "title" | "published_date" | "visibility" | "cover_url">;

/** Thrown by {@link BookRepository.add} when the book's project already has a live book. */
export class BookExistsError extends Error {
  constructor(message = "This project already has a book") {
    super(message);
    this.name = "BookExistsError";
  }
}

/** The PostgREST filter for the books a viewer may see: not private, or their own. A member id is plain text (`mem_` and letters). */
const mayBeSeenBy = (viewerId: string) => `visibility.neq.private,member_id.eq.${viewerId.replace(/[^A-Za-z0-9_-]/g, "")}`;

/** The first edition's link: print comes before ebook in the stored list. */
const firstPurchaseUrl = (editions: BookEdition[]) => editions[0]?.purchase_url ?? null;

/** The card of a book at the globe: its pen name, else the member's display name, else no author. Neither is ever the legal name. */
function publicBook(
  book: Pick<BookRow, "title" | "cover_url" | "published_date" | "genres" | "pen_name">,
  editions: BookEdition[],
  displayName: string | null,
): PublicBook {
  return {
    title: book.title,
    cover_url: book.cover_url,
    published_date: book.published_date,
    genres: book.genres,
    author: book.pen_name?.trim() || displayName?.trim() || null,
    purchase_url: firstPurchaseUrl(editions),
  };
}

/** How many ids {@link BookRepository.publicCardBooks} looks at: a card has three, so more is never a card. */
const PUBLIC_CARD_BOOKS_MAX_IDS = 10;

/** The distinct, well-formed `book_` ids among those asked for, the first `PUBLIC_CARD_BOOKS_MAX_IDS`. */
const askedBookIds = (ids: readonly string[]) => [...new Set(ids.slice(0, PUBLIC_CARD_BOOKS_MAX_IDS).filter((id) => isId(id, "book")))];

/** A search word with the characters that mean something to LIKE or to a PostgREST filter neutralized. */
const searchWord = (word: string) => word.replace(/[\\%_,()"]/g, " ").trim();

const SEARCH_FIELDS = ["title", "description", "genres_search"] as const;

/** Newest published first, the id as tie-break so pages never repeat or skip a row. */
const newestFirst = (a: { published_date: string; id: string }, b: { published_date: string; id: string }) =>
  a.published_date !== b.published_date ? (a.published_date < b.published_date ? 1 : -1) : a.id < b.id ? -1 : a.id > b.id ? 1 : 0;

function one<T>(embed: T | T[] | null | undefined): T | null {
  return (Array.isArray(embed) ? embed[0] : embed) ?? null;
}

type WithStoredEditions = { editions: Row<"member_books">["editions"] };

/** The row with its stored editions read into `BookEdition`s. */
function withEditions<T extends WithStoredEditions>(row: T) {
  return { ...row, editions: rowEditions(row.editions) };
}

/** The column an insert or update writes for these editions. */
const editionPatch = (editions: BookEdition[] | undefined) => (editions ? { editions: storedEditions(editions) } : {});

/**
 * Members' bookshelves (`member_books`). Local data: the table is the source of truth, not reprocessed.
 * A book is soft deleted (`deleted_at`) and then never read back, except by `previousCoverAssetId`
 * and the cover move. Every method throws on a database error. The signed-in member's client runs
 * under RLS (own rows, or an admin's during sudo; other members see live books only).
 */
export interface BookRepository {
  /**
   * Every live book `viewerId` may see, with its author, newest published first: community and public books, and the viewer's own
   * private ones. The viewer is the member being acted as, not the signed-in user, so staff in sudo see that member's shelf. Paginated.
   */
  shelf(viewerId: string): Promise<ShelfBook[]>;
  /** A member's live books `viewerId` may see (a private one only when the viewer is that member), newest published first. */
  ofMember(memberId: string, viewerId: string): Promise<ProfileBook[]>;
  /** A member's live books with the library image behind each cover, newest published first. */
  mine(memberId: string): Promise<MyBook[]>;
  /** Adds a book and returns its id. Throws {@link BookExistsError} when its project already has a live book. */
  add(book: NewBook): Promise<string>;
  /** Changes a live book. False when there is no such live book (or it is not the caller's). */
  update(id: string, patch: BookPatch): Promise<boolean>;
  /** Soft deletes a live book. False when there is no such live book (or it is not the caller's). */
  remove(id: string): Promise<boolean>;
  /** The library image a book's cover is now, or null (no such book, or an older cover). Deleted books included. */
  coverAssetIdOf(id: string): Promise<string | null>;
  /** How many live books a member has. */
  countLive(memberId: string): Promise<number>;
  /**
   * The published day of each of a member's live books, for the Published Author badge (which counts only books published while a
   * member). `self` is the member's own view and counts every book; `others` counts only the books others may see (not private).
   */
  liveDates(memberId: string, viewer: "self" | "others"): Promise<string[]>;
  /** The published days of every member's live books that others may see (not private), by member (a member with none is left out). Paginated. */
  liveDatesByMember(): Promise<Map<string, string[]>>;
  /** How many live books that others may see (not private) were published on or before `date` (a YYYY-MM-DD day): a count, never a title or an author. A book with a later date is not published yet. */
  countPublishedOnOrBefore(date: string): Promise<number>;
  /**
   * Live books published from `from` to `to` (both inclusive YYYY-MM-DD days, no time zone), oldest first, whatever their visibility:
   * the year in review is the member's own page and never shows a title to anyone else. One member's, or everyone's with no `memberId`
   * (the batched check of who has something in their year). Paginated.
   */
  publishedBetween(from: string, to: string, memberId?: string): Promise<PublishedBook[]>;
  /** Live books matching the words, by author and publish date, newest published first; a private book only for its own member (`viewerId`). */
  search(query: BookSearch): Promise<BookHit[]>;
  /**
   * The books at the globe, newest published first, for the public Bookshelf (service role: its readers are not signed in). Pages
   * past 1000 rows. The author is the book's pen name, else the member's display name, else null: never the legal name.
   */
  publicShelf(query: PublicShelfQuery): Promise<PublicBook[]>;
  /**
   * The titles of these books, only those that are live and at the globe right now (service role: its readers are not signed in; the
   * year in review's shared card). An id that is not a book id, is private or community level, deleted or unknown is left out, silently.
   * At most `PUBLIC_CARD_BOOKS_MAX_IDS` ids are looked at. Never an author or a member.
   */
  publicCardBooks(ids: readonly string[]): Promise<PublicCardBook[]>;
  /** Whether a live book at the globe uses this library image as its cover: only then may a visitor who is not signed in be given it. */
  isPublicCover(assetId: string): Promise<boolean>;
  /** Books (deleted ones included) whose cover is not a library image yet, by id. Paginated. */
  withoutCoverAsset(): Promise<BookWithLegacyCover[]>;
  /** Points a book at a library image, only if its cover is still `currentUrl` and no image yet. False when it changed meanwhile. */
  adoptCover(id: string, currentUrl: string, cover: { url: string; assetId: string }): Promise<boolean>;
  /** Every live book with the member it belongs to and its pen name, by id. Paginated. For `pnpm books:authors` (service role). */
  liveForAuthorMatch(): Promise<BookAuthorRow[]>;
  /** Sets a live book's pen name only while it has none (null or empty), so a name a member chose is never replaced. False when there is no such live book or it already has one. */
  setPenNameIfEmpty(id: string, penName: string): Promise<boolean>;
}


export class SupabaseBookRepository implements BookRepository {
  constructor(private readonly db: Db) {}

  async shelf(viewerId: string) {
    type Raw = Omit<ShelfBook, "author" | "editions"> & WithStoredEditions & { author: ShelfBook["author"] | ShelfBook["author"][] };
    const rows = await fetchAllRows<Raw>(
      (from, to) =>
        this.db
          .from("member_books")
          .select(`id, member_id, title, description, cover_url, published_date, genres, pen_name, editions, author:book_member(name, display_name)`)
          .is("deleted_at", null)
          .or(mayBeSeenBy(viewerId))
          .order("published_date", { ascending: false })
          .order("id")
          .range(from, to)
    );
    return rows.map((row) => ({ ...withEditions(row), author: one(row.author) }));
  }

  async ofMember(memberId: string, viewerId: string) {
    let query = this.db.from("member_books").select(`id, title, cover_url, published_date, editions`).eq("member_id", memberId).is("deleted_at", null);
    if (viewerId !== memberId) query = query.neq("visibility", "private");
    const { data, error } = await query.order("published_date", { ascending: false }).order("id");
    if (error) throw new Error(error.message);
    return (data ?? []).map(withEditions);
  }

  async mine(memberId: string) {
    const { data, error } = await this.db
      .from("member_books")
      .select(`id, title, description, cover_url, published_date, genres, project_id, pen_name, visibility, editions, cover_asset:media_assets(id, width, height)`)
      .eq("member_id", memberId)
      .is("deleted_at", null)
      .order("published_date", { ascending: false })
      .order("id");
    if (error) throw new Error(error.message);
    return (data ?? []).map((row) => ({ ...withEditions(row), visibility: row.visibility as BookVisibility, cover_asset: one(row.cover_asset) }));
  }

  async add({ editions, ...book }: NewBook) {
    const { data, error } = await this.db.from("member_books").insert({ ...book, ...editionPatch(editions) }).select("id").single();
    if (error) {
      if (error.code === "23505") throw new BookExistsError(error.message);
      throw new Error(error.message);
    }
    return data.id;
  }

  async update(id: string, { editions, ...patch }: BookPatch) {
    const { data, error } = await this.db.from("member_books").update({ ...patch, ...editionPatch(editions) }).eq("id", id).is("deleted_at", null).select("id").maybeSingle();
    if (error) throw new Error(error.message);
    return data !== null;
  }

  async remove(id: string) {
    return this.update(id, { deleted_at: new Date().toISOString() });
  }

  async coverAssetIdOf(id: string) {
    const { data, error } = await this.db.from("member_books").select("cover_asset_id").eq("id", id).maybeSingle();
    if (error) throw new Error(error.message);
    return data?.cover_asset_id ?? null;
  }

  async countLive(memberId: string) {
    const { count, error } = await this.db.from("member_books").select("id", { count: "exact", head: true }).eq("member_id", memberId).is("deleted_at", null);
    if (error) throw new Error(error.message);
    return count ?? 0;
  }

  async countPublishedOnOrBefore(date: string) {
    const { count, error } = await this.db.from("member_books").select("id", { count: "exact", head: true }).is("deleted_at", null).neq("visibility", "private").lte("published_date", date);
    if (error) throw new Error(error.message);
    return count ?? 0;
  }

  async liveDates(memberId: string, viewer: "self" | "others") {
    const rows = await fetchAllRows<{ published_date: string }>((from, to) => {
      let query = this.db.from("member_books").select("published_date").eq("member_id", memberId).is("deleted_at", null);
      if (viewer === "others") query = query.neq("visibility", "private");
      return query.order("id").range(from, to);
    });
    return rows.map((r) => r.published_date);
  }

  async liveDatesByMember() {
    const rows = await fetchAllRows<{ member_id: string; published_date: string }>(
      (from, to) => this.db.from("member_books").select("member_id, published_date").is("deleted_at", null).neq("visibility", "private").order("id").range(from, to)
    );
    const dates = new Map<string, string[]>();
    for (const row of rows) dates.set(row.member_id, [...(dates.get(row.member_id) ?? []), row.published_date]);
    return dates;
  }

  async publishedBetween(from: string, to: string, memberId?: string) {
    const rows = await fetchAllRows<Omit<PublishedBook, "visibility"> & { visibility: string }>((a, b) => {
      let query = this.db.from("member_books").select("id, member_id, title, published_date, visibility, cover_url").is("deleted_at", null).gte("published_date", from).lte("published_date", to);
      if (memberId) query = query.eq("member_id", memberId);
      return query.order("published_date").order("id").range(a, b);
    });
    // The check constraint allows only the three levels; anything else is held back as private.
    return rows.map((r): PublishedBook => ({ ...r, visibility: isVisibility(r.visibility) ? r.visibility : "private" }));
  }

  async search(q: BookSearch) {
    if (q.authorIds && q.authorIds.length === 0) return [];
    let query = this.db.from("member_books").select("id, title, description, cover_url, published_date, pen_name, author:book_member(id, name)");
    for (const word of q.words) {
      query = query.or(SEARCH_FIELDS.map((f) => `${f}.ilike."%${searchWord(word)}%"`).join(","));
    }
    query = query.is("deleted_at", null).or(mayBeSeenBy(q.viewerId));
    if (q.authorIds) query = query.in("member_id", q.authorIds);
    if (q.after) query = query.gte("published_date", q.after.slice(0, 10));
    if (q.before) query = query.lt("published_date", q.before.slice(0, 10));
    const { data, error } = await query.order("published_date", { ascending: false }).order("id").range(q.offset, q.offset + q.limit - 1);
    if (error) throw new Error(error.message);
    return (data ?? []).map((row) => ({ ...row, author: one(row.author) }));
  }

  async publicShelf({ genre, limit }: PublicShelfQuery) {
    type Raw = Pick<BookRow, "title" | "cover_url" | "published_date" | "genres" | "pen_name"> & WithStoredEditions & { author: { display_name: string | null } | { display_name: string | null }[] | null };
    const word = genre ? searchWord(genre).toLowerCase() : "";
    const rows = await fetchRowWindow<Raw>(0, limit, (from, to) => {
      // The legal name is never read: only the display name comes with the book.
      let query = this.db
        .from("member_books")
        .select("title, cover_url, published_date, genres, pen_name, editions, author:book_member(display_name)")
        .eq("visibility", "public")
        .is("deleted_at", null);
      if (word) query = query.ilike("genres_search", `%${word}%`);
      return query.order("published_date", { ascending: false }).order("id").range(from, to);
    });
    return rows.map((row) => publicBook(row, rowEditions(row.editions), one(row.author)?.display_name ?? null));
  }

  async publicCardBooks(ids: readonly string[]) {
    const wanted = askedBookIds(ids);
    if (wanted.length === 0) return [];
    const { data, error } = await this.db.from("member_books").select("id, title, cover_asset_id").in("id", wanted).eq("visibility", "public").is("deleted_at", null);
    if (error) throw new Error(error.message);
    return data ?? [];
  }

  async isPublicCover(assetId: string) {
    const { count, error } = await this.db
      .from("member_books")
      .select("id", { count: "exact", head: true })
      .eq("cover_asset_id", assetId)
      .eq("visibility", "public")
      .is("deleted_at", null);
    if (error) throw new Error(error.message);
    return (count ?? 0) > 0;
  }

  async withoutCoverAsset() {
    return fetchAllRows<BookWithLegacyCover>(
      (from, to) => this.db.from("member_books").select("id, member_id, title, cover_url").is("cover_asset_id", null).order("id").range(from, to)
    );
  }

  async adoptCover(id: string, currentUrl: string, cover: { url: string; assetId: string }) {
    const { data, error } = await this.db
      .from("member_books")
      .update({ cover_url: cover.url, cover_asset_id: cover.assetId })
      .eq("id", id)
      .eq("cover_url", currentUrl)
      .is("cover_asset_id", null)
      .select("id");
    if (error) throw new Error(error.message);
    return (data ?? []).length > 0;
  }

  async liveForAuthorMatch() {
    return fetchAllRows<BookAuthorRow>((from, to) => this.db.from("member_books").select("id, member_id, title, pen_name").is("deleted_at", null).order("id").range(from, to));
  }

  async setPenNameIfEmpty(id: string, penName: string) {
    // Two conditional updates, one per way of having no name (null, then empty text), each a single statement that checks as it writes.
    for (const empty of [(q: ReturnType<typeof this.start>) => q.is("pen_name", null), (q: ReturnType<typeof this.start>) => q.eq("pen_name", "")]) {
      const { data, error } = await empty(this.start(id, penName)).select("id");
      if (error) throw new Error(error.message);
      if ((data ?? []).length > 0) return true;
    }
    return false;
  }

  private start(id: string, penName: string) {
    return this.db.from("member_books").update({ pen_name: penName }).eq("id", id).is("deleted_at", null);
  }
}

const BASE58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const newBookId = () => `book_${Array.from({ length: 12 }, () => BASE58[randomInt(BASE58.length)]).join("")}`;

/** A book as a test or seed profile writes it: the columns the library and bookshelf joins need, the rest defaulted. */
export type BookSeed = Pick<BookRow, "id" | "member_id" | "title" | "published_date" | "cover_asset_id"> & Partial<BookRow>;

/** Fills in the columns a seed leaves out. */
export function bookRow(seed: BookSeed): BookRow {
  return {
    description: null,
    cover_url: "",
    editions: [],
    genres: [],
    genres_search: null,
    project_id: null,
    pen_name: null,
    visibility: "public",
    deleted_at: null,
    created_at: "2026-01-01T00:00:00Z",
    ...(Object.fromEntries(Object.entries(seed).filter(([, v]) => v !== undefined)) as BookSeed),
  };
}

/** In-memory twin over an `InMemoryDataset`. */
export class InMemoryBookRepository implements BookRepository {
  constructor(private readonly data: InMemoryDataset) {}

  private live() {
    return this.data.memberBooks.map((b) => bookRow(b)).filter((b) => b.deleted_at === null);
  }

  private editionsOf(b: BookRow) {
    return rowEditions(b.editions);
  }

  private author(memberId: string) {
    return this.data.members.find((m) => m.id === memberId) ?? null;
  }

  /** The live books `viewerId` may see: not private, or their own. */
  private seenBy(viewerId: string) {
    return this.live().filter((b) => b.visibility !== "private" || b.member_id === viewerId);
  }

  async shelf(viewerId: string) {
    return this.seenBy(viewerId)
      .sort(newestFirst)
      .map((b) => {
        const m = this.author(b.member_id);
        return {
          id: b.id,
          member_id: b.member_id,
          title: b.title,
          description: b.description,
          cover_url: b.cover_url,
          published_date: b.published_date,
          genres: b.genres,
          editions: this.editionsOf(b),
          pen_name: b.pen_name,
          author: m ? { name: m.name, display_name: m.displayName ?? null } : null,
        };
      });
  }

  async ofMember(memberId: string, viewerId: string) {
    return this.seenBy(viewerId)
      .filter((b) => b.member_id === memberId)
      .sort(newestFirst)
      .map((b) => ({ id: b.id, title: b.title, cover_url: b.cover_url, published_date: b.published_date, editions: this.editionsOf(b) }));
  }

  async mine(memberId: string) {
    return this.live()
      .filter((b) => b.member_id === memberId)
      .sort(newestFirst)
      .map((b) => {
        const asset = this.data.mediaAssets.find((a) => a.id === b.cover_asset_id);
        return {
          id: b.id,
          title: b.title,
          description: b.description,
          cover_url: b.cover_url,
          published_date: b.published_date,
          genres: b.genres,
          editions: this.editionsOf(b),
          project_id: b.project_id,
          pen_name: b.pen_name,
          visibility: b.visibility,
          cover_asset: asset ? { id: asset.id, width: asset.width, height: asset.height } : null,
        };
      });
  }

  /** The database's CHECK on `editions`: at most one edition per format, each print or ebook, with a link and a price of zero or more. */
  private assertEditions(editions: BookEdition[]) {
    const formats = new Set(editions.map((e) => e.format));
    const valid = editions.length <= 2 && formats.size === editions.length
      && editions.every((e) => (BOOK_FORMATS as readonly string[]).includes(e.format) && e.purchase_url.trim() !== "" && (e.price === null || e.price >= 0));
    if (!valid) throw new Error("violates check constraint member_books_editions_valid");
  }

  /** The database's CHECK on `visibility`. */
  private assertVisibility(visibility: string | undefined) {
    if (visibility !== undefined && !isVisibility(visibility)) throw new Error("violates check constraint member_books_visibility_check");
  }

  async add({ editions, ...book }: NewBook) {
    if (!this.author(book.member_id)) throw new Error("violates foreign key constraint on member_id");
    this.assertEditions(editions);
    this.assertVisibility(book.visibility);
    if (book.project_id && this.live().some((b) => b.project_id === book.project_id)) throw new BookExistsError();
    const row = bookRow({ ...book, ...editionPatch(editions), id: book.id ?? newBookId(), cover_asset_id: book.cover_asset_id ?? null, created_at: new Date().toISOString() } as BookSeed);
    this.data.memberBooks.push(row);
    return row.id;
  }

  async update(id: string, { editions, ...patch }: BookPatch) {
    const index = this.data.memberBooks.findIndex((b) => b.id === id && (b.deleted_at ?? null) === null);
    if (index < 0) return false;
    if (editions) this.assertEditions(editions);
    this.assertVisibility(patch.visibility);
    this.data.memberBooks[index] = bookRow({ ...bookRow(this.data.memberBooks[index]), ...patch, ...editionPatch(editions) } as BookSeed);
    return true;
  }

  async remove(id: string) {
    return this.update(id, { deleted_at: new Date().toISOString() });
  }

  async coverAssetIdOf(id: string) {
    return this.data.memberBooks.find((b) => b.id === id)?.cover_asset_id ?? null;
  }

  async countLive(memberId: string) {
    return this.live().filter((b) => b.member_id === memberId).length;
  }

  async countPublishedOnOrBefore(date: string) {
    return this.live().filter((b) => b.visibility !== "private" && b.published_date <= date).length;
  }

  async liveDates(memberId: string, viewer: "self" | "others") {
    return this.live().filter((b) => b.member_id === memberId && (viewer === "self" || b.visibility !== "private")).map((b) => b.published_date);
  }

  async liveDatesByMember() {
    const dates = new Map<string, string[]>();
    for (const b of this.live().filter((x) => x.visibility !== "private")) dates.set(b.member_id, [...(dates.get(b.member_id) ?? []), b.published_date]);
    return dates;
  }

  async publishedBetween(from: string, to: string, memberId?: string) {
    return this.live()
      .filter((b) => b.published_date >= from && b.published_date <= to && (memberId === undefined || b.member_id === memberId))
      .sort((a, b) => (a.published_date !== b.published_date ? (a.published_date < b.published_date ? -1 : 1) : a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
      .map(({ id, member_id, title, published_date, visibility, cover_url }) => ({ id, member_id, title, published_date, visibility, cover_url }));
  }

  async search(q: BookSearch) {
    if (q.authorIds && q.authorIds.length === 0) return [];
    const words = q.words.map((w) => searchWord(w).toLowerCase());
    const day = (d: string) => d.slice(0, 10);
    return this.seenBy(q.viewerId)
      .filter((b) => {
        if (q.authorIds && !q.authorIds.includes(b.member_id)) return false;
        if (q.after && b.published_date < day(q.after)) return false;
        if (q.before && b.published_date >= day(q.before)) return false;
        return words.every((w) => SEARCH_FIELDS.some((f) => (f === "genres_search" ? b.genres.join(" ") : (b[f] ?? "")).toLowerCase().includes(w)));
      })
      .sort(newestFirst)
      .slice(q.offset, q.offset + q.limit)
      .map((b) => {
        const m = this.author(b.member_id);
        return { id: b.id, title: b.title, description: b.description, cover_url: b.cover_url, published_date: b.published_date, pen_name: b.pen_name, author: m ? { id: m.id, name: m.name } : null };
      });
  }

  async publicShelf({ genre, limit }: PublicShelfQuery) {
    const word = genre ? searchWord(genre).toLowerCase() : "";
    return this.live()
      .filter((b) => b.visibility === "public" && (!word || b.genres.join(" ").toLowerCase().includes(word)))
      .sort(newestFirst)
      .slice(0, limit)
      .map((b) => publicBook(b, this.editionsOf(b), this.author(b.member_id)?.displayName ?? null));
  }

  async publicCardBooks(ids: readonly string[]) {
    const wanted = new Set(askedBookIds(ids));
    return this.live()
      .filter((b) => b.visibility === "public" && wanted.has(b.id))
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
      .map(({ id, title, cover_asset_id }) => ({ id, title, cover_asset_id }));
  }

  async isPublicCover(assetId: string) {
    return this.live().some((b) => b.cover_asset_id === assetId && b.visibility === "public");
  }

  async withoutCoverAsset() {
    return this.data.memberBooks
      .filter((b) => b.cover_asset_id === null)
      .map((b) => bookRow(b))
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
      .map(({ id, member_id, title, cover_url }) => ({ id, member_id, title, cover_url }));
  }

  async adoptCover(id: string, currentUrl: string, cover: { url: string; assetId: string }) {
    const index = this.data.memberBooks.findIndex((b) => b.id === id && b.cover_asset_id === null && bookRow(b).cover_url === currentUrl);
    if (index < 0) return false;
    this.data.memberBooks[index] = { ...this.data.memberBooks[index], cover_url: cover.url, cover_asset_id: cover.assetId };
    return true;
  }

  async liveForAuthorMatch() {
    return this.live()
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
      .map(({ id, member_id, title, pen_name }) => ({ id, member_id, title, pen_name }));
  }

  async setPenNameIfEmpty(id: string, penName: string) {
    const index = this.data.memberBooks.findIndex((b) => b.id === id && (b.deleted_at ?? null) === null && !bookRow(b).pen_name);
    if (index < 0) return false;
    this.data.memberBooks[index] = { ...this.data.memberBooks[index], pen_name: penName };
    return true;
  }
}

