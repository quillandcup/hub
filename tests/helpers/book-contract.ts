import { describe, it, expect, beforeEach } from "vitest";
import { BookExistsError, type BookRepository, type NewBook } from "@/lib/data/books";

export type BookContractMember = { id: string; name: string; displayName: string | null };

export type BookContractContext = {
  repo: () => BookRepository;
  /** A string no other run has used (titles are searched across the whole table). */
  unique: (label: string) => string;
  /** Two members that exist, to own books. */
  members: () => Promise<[BookContractMember, BookContractMember]>;
  /** A library image (with its size) a book can have as its cover. */
  coverAsset: (width: number, height: number) => Promise<string>;
  /** A writing project of this member, for a book to be published from. */
  project: (memberId: string) => Promise<string>;
};

/** Behavior every `BookRepository` must have; run against the in-memory twin (unit) and Supabase (db). */
export function defineBookContract(name: string, setup: () => BookContractContext) {
  describe(`${name} (BookRepository contract)`, () => {
    let ctx: BookContractContext;
    beforeEach(() => {
      ctx = setup();
    });

    const PRINT = { format: "print", purchase_url: "https://example.com/buy", price: null } as const;
    const EBOOK = { format: "ebook", purchase_url: "https://example.com/ebook", price: 4.99 } as const;

    const book = (memberId: string, title: string, extra: Partial<NewBook> = {}): NewBook => ({
      member_id: memberId,
      title,
      cover_url: "https://example.com/cover.png",
      published_date: "2026-03-05",
      editions: [PRINT],
      ...extra,
    });

    it("adds a book with the defaults a new one gets, and shows it on the shelf, the profile and My Books", async () => {
      const [m1] = await ctx.members();
      const title = ctx.unique("Defaults");
      const id = await ctx.repo().add(book(m1.id, title, { description: "A tale." }));
      expect(id).toMatch(/^book_[1-9A-HJ-NP-Za-km-z]{12}$/);

      expect(await ctx.repo().ofMember(m1.id, m1.id)).toEqual([{ id, title, cover_url: "https://example.com/cover.png", published_date: "2026-03-05", editions: [PRINT] }]);
      expect(await ctx.repo().mine(m1.id)).toEqual([
        { id, title, description: "A tale.", cover_url: "https://example.com/cover.png", published_date: "2026-03-05", editions: [PRINT], genres: [], project_id: null, pen_name: null, visibility: "public", cover_asset: null },
      ]);
      const onShelf = (await ctx.repo().shelf(m1.id)).find((b) => b.id === id);
      expect(onShelf).toEqual({
        id,
        member_id: m1.id,
        title,
        description: "A tale.",
        cover_url: "https://example.com/cover.png",
        published_date: "2026-03-05",
        editions: [PRINT],
        genres: [],
        pen_name: null,
        author: { name: m1.name, display_name: m1.displayName },
      });
    });

    it("keeps the pen name, genres and both editions, print first, and the library image behind the cover with its size", async () => {
      const [m1] = await ctx.members();
      const asset = await ctx.coverAsset(1600, 2560);
      const id = await ctx.repo().add(book(m1.id, ctx.unique("Full"), { pen_name: "A. E. Byron", genres: ["Fantasy", "Cozy Mystery"], editions: [EBOOK, { ...PRINT, price: 17.99 }], cover_asset_id: asset }));
      const mine = (await ctx.repo().mine(m1.id)).find((b) => b.id === id);
      expect(mine).toMatchObject({ pen_name: "A. E. Byron", genres: ["Fantasy", "Cozy Mystery"], editions: [{ ...PRINT, price: 17.99 }, EBOOK], cover_asset: { id: asset, width: 1600, height: 2560 } });
      expect((await ctx.repo().shelf(m1.id)).find((b) => b.id === id)?.editions).toEqual([{ ...PRINT, price: 17.99 }, EBOOK]);
      expect((await ctx.repo().ofMember(m1.id, m1.id)).find((b) => b.id === id)?.editions).toEqual([{ ...PRINT, price: 17.99 }, EBOOK]);
    });

    it("lists a member's books newest published first, the id breaking ties, and not another member's", async () => {
      const [m1, m2] = await ctx.members();
      const a = await ctx.repo().add(book(m1.id, ctx.unique("Old"), { published_date: "2025-01-01" }));
      const b = await ctx.repo().add(book(m1.id, ctx.unique("New"), { published_date: "2026-06-01" }));
      const c = await ctx.repo().add(book(m1.id, ctx.unique("Same day"), { published_date: "2026-06-01" }));
      await ctx.repo().add(book(m2.id, ctx.unique("Theirs"), { published_date: "2026-07-01" }));
      // Books of one day come in the same order every time (by id), whatever the database's collation makes of it.
      const inOrder = (list: { id: string }[]) => {
        const ids = list.map((x) => x.id).filter((id) => [a, b, c].includes(id));
        expect(new Set(ids.slice(0, 2))).toEqual(new Set([b, c]));
        expect(ids[2]).toBe(a);
        return ids;
      };
      const first = inOrder(await ctx.repo().ofMember(m1.id, m1.id));
      expect(inOrder(await ctx.repo().mine(m1.id))).toEqual(first);
      expect(inOrder(await ctx.repo().shelf(m1.id))).toEqual(first);
      expect(first).toHaveLength(3);
      expect((await ctx.repo().ofMember(m1.id, m1.id)).some((x) => x.published_date === "2026-07-01")).toBe(false);
    });

    it("counts live books published on or before a day, and not deleted or later ones", async () => {
      const [m1] = await ctx.members();
      const before = await ctx.repo().countPublishedOnOrBefore("2026-06-01");
      await ctx.repo().add(book(m1.id, ctx.unique("Count a"), { published_date: "2026-06-01" }));
      await ctx.repo().add(book(m1.id, ctx.unique("Count b"), { published_date: "2026-05-31" }));
      await ctx.repo().add(book(m1.id, ctx.unique("Count later"), { published_date: "2026-06-02" }));
      const gone = await ctx.repo().add(book(m1.id, ctx.unique("Count deleted"), { published_date: "2026-05-01" }));
      await ctx.repo().remove(gone);
      expect(await ctx.repo().countPublishedOnOrBefore("2026-06-01")).toBe(before + 2);
    });

    it("refuses a second live book for one project, but allows it once the first is deleted", async () => {
      const [m1] = await ctx.members();
      const project = await ctx.project(m1.id);
      const first = await ctx.repo().add(book(m1.id, ctx.unique("P1"), { project_id: project }));
      await expect(ctx.repo().add(book(m1.id, ctx.unique("P2"), { project_id: project }))).rejects.toBeInstanceOf(BookExistsError);
      expect(await ctx.repo().remove(first)).toBe(true);
      const second = await ctx.repo().add(book(m1.id, ctx.unique("P3"), { project_id: project }));
      expect((await ctx.repo().mine(m1.id)).find((b) => b.id === second)?.project_id).toBe(project);
    });

    it("throws on a book the database refuses", async () => {
      const [m1] = await ctx.members();
      const audio = { format: "audio", purchase_url: "https://example.com/a", price: null } as unknown as NewBook["editions"][number];
      await expect(ctx.repo().add(book(m1.id, ctx.unique("Bad format"), { editions: [audio] }))).rejects.toThrow();
      await expect(ctx.repo().add(book(m1.id, ctx.unique("Two prints"), { editions: [PRINT, { ...PRINT, purchase_url: "https://example.com/other" }] }))).rejects.toThrow();
      await expect(ctx.repo().add(book(m1.id, ctx.unique("No link"), { editions: [{ ...PRINT, purchase_url: " " }] }))).rejects.toThrow();
      await expect(ctx.repo().add(book(m1.id, ctx.unique("Negative price"), { editions: [{ ...PRINT, price: -1 }] }))).rejects.toThrow();
      await expect(ctx.repo().add(book("mbr_ZZZZZZZZZZZZ", ctx.unique("No member")))).rejects.toThrow();
    });

    it("changes a live book and says whether there was one", async () => {
      const [m1] = await ctx.members();
      const id = await ctx.repo().add(book(m1.id, ctx.unique("Before")));
      const asset = await ctx.coverAsset(800, 1200);
      expect(await ctx.repo().update(id, { title: "After", editions: [{ ...PRINT, price: 9.5 }, EBOOK], cover_asset_id: asset, cover_url: "/api/media/x/book_cover_shelf" })).toBe(true);
      expect((await ctx.repo().mine(m1.id)).find((b) => b.id === id)).toMatchObject({ title: "After", editions: [{ ...PRINT, price: 9.5 }, EBOOK], cover_url: "/api/media/x/book_cover_shelf", cover_asset: { id: asset } });
      expect(await ctx.repo().update("book_ZZZZZZZZZZZZ", { title: "Nope" })).toBe(false);
    });

    it("changes the editions as a whole and leaves them alone when a patch doesn't name them", async () => {
      const [m1] = await ctx.members();
      const id = await ctx.repo().add(book(m1.id, ctx.unique("Editions"), { editions: [PRINT, EBOOK] }));
      const editionsOf = async () => (await ctx.repo().mine(m1.id)).find((b) => b.id === id)?.editions;
      expect(await ctx.repo().update(id, { title: "Renamed" })).toBe(true);
      expect(await editionsOf()).toEqual([PRINT, EBOOK]);
      expect(await ctx.repo().update(id, { editions: [EBOOK] })).toBe(true);
      expect(await editionsOf()).toEqual([EBOOK]);
      await expect(ctx.repo().update(id, { editions: [EBOOK, EBOOK] })).rejects.toThrow();
      expect(await editionsOf()).toEqual([EBOOK]);
    });

    it("soft deletes: the book leaves every list and count but its cover can still be read, and it can't be changed or deleted again", async () => {
      const [m1] = await ctx.members();
      const asset = await ctx.coverAsset(800, 1200);
      const keep = await ctx.repo().add(book(m1.id, ctx.unique("Keep")));
      const id = await ctx.repo().add(book(m1.id, ctx.unique("Gone"), { cover_asset_id: asset }));
      expect(await ctx.repo().countLive(m1.id)).toBe(2);

      expect(await ctx.repo().remove(id)).toBe(true);
      expect(await ctx.repo().remove(id)).toBe(false);
      expect(await ctx.repo().update(id, { title: "Back" })).toBe(false);
      expect(await ctx.repo().remove("book_ZZZZZZZZZZZZ")).toBe(false);

      expect((await ctx.repo().ofMember(m1.id, m1.id)).map((b) => b.id)).toEqual([keep]);
      expect((await ctx.repo().mine(m1.id)).map((b) => b.id)).toEqual([keep]);
      expect((await ctx.repo().shelf(m1.id)).some((b) => b.id === id)).toBe(false);
      expect(await ctx.repo().countLive(m1.id)).toBe(1);
      expect(await ctx.repo().coverAssetIdOf(id)).toBe(asset);
    });

    it("tells the library image a cover is now: null for an older cover or no such book", async () => {
      const [m1] = await ctx.members();
      const asset = await ctx.coverAsset(800, 1200);
      const withAsset = await ctx.repo().add(book(m1.id, ctx.unique("Asset"), { cover_asset_id: asset }));
      const without = await ctx.repo().add(book(m1.id, ctx.unique("Link")));
      expect(await ctx.repo().coverAssetIdOf(withAsset)).toBe(asset);
      expect(await ctx.repo().coverAssetIdOf(without)).toBeNull();
      expect(await ctx.repo().coverAssetIdOf("book_ZZZZZZZZZZZZ")).toBeNull();
    });

    it("counts live books per member", async () => {
      const [m1, m2] = await ctx.members();
      expect(await ctx.repo().countLive(m1.id)).toBe(0);
      const gone = await ctx.repo().add(book(m1.id, ctx.unique("c1")));
      await ctx.repo().add(book(m1.id, ctx.unique("c2")));
      await ctx.repo().add(book(m1.id, ctx.unique("c3")));
      await ctx.repo().remove(gone);
      expect(await ctx.repo().countLive(m1.id)).toBe(2);
      expect(await ctx.repo().countLive(m2.id)).toBe(0);
      const dates = await ctx.repo().liveDatesByMember();
      expect(dates.get(m1.id)).toEqual(["2026-03-05", "2026-03-05"]);
      expect(dates.has(m2.id)).toBe(false);
      expect(await ctx.repo().liveDates(m1.id, "self")).toEqual(["2026-03-05", "2026-03-05"]);
      expect(await ctx.repo().liveDates(m2.id, "self")).toEqual([]);
    });

    it("lists the live books published in a range of days, oldest first, whatever their visibility, for one member or everyone", async () => {
      const [m1, m2] = await ctx.members();
      const tag = ctx.unique("Pb");
      const t = (label: string) => `${tag} ${label}`;
      const first = await ctx.repo().add(book(m1.id, t("First"), { published_date: "2026-01-01" }));
      const last = await ctx.repo().add(book(m1.id, t("Last"), { published_date: "2026-12-31", visibility: "private" }));
      const early = await ctx.repo().add(book(m1.id, t("Early"), { published_date: "2025-12-31" }));
      const late = await ctx.repo().add(book(m1.id, t("Late"), { published_date: "2027-01-01" }));
      const gone = await ctx.repo().add(book(m1.id, t("Gone"), { published_date: "2026-06-01" }));
      await ctx.repo().remove(gone);
      const other = await ctx.repo().add(book(m2.id, t("Other"), { published_date: "2026-03-01" }));
      const titles = async (memberId?: string) => (await ctx.repo().publishedBetween("2026-01-01", "2026-12-31", memberId)).filter((b) => b.title.startsWith(tag));
      const mine = await titles(m1.id);
      expect(mine.map((b) => b.published_date)).toEqual(["2026-01-01", "2026-12-31"]);
      expect(mine[0]).toEqual({ id: first, member_id: m1.id, title: t("First"), published_date: "2026-01-01", visibility: "public", cover_url: "https://example.com/cover.png" });
      expect(mine[1].visibility).toBe("private");
      expect(mine[1].title).toBe(t("Last"));
      expect((await titles()).map((b) => b.member_id).sort()).toEqual([m1.id, m1.id, m2.id].sort());
      expect(await titles(m2.id)).toHaveLength(1);
      expect([first, last, early, late, gone, other]).toHaveLength(6);
    });

    it("gives the card only the id, title and cover image of the asked-for books that are live and at the globe, and nothing for the rest", async () => {
      const [m1] = await ctx.members();
      const pubTitle = ctx.unique("Cardpublic");
      const pub = await ctx.repo().add(book(m1.id, pubTitle));
      const community = await ctx.repo().add(book(m1.id, ctx.unique("Card community"), { visibility: "community" }));
      const priv = await ctx.repo().add(book(m1.id, ctx.unique("Card private"), { visibility: "private" }));
      const gone = await ctx.repo().add(book(m1.id, ctx.unique("Card deleted")));
      await ctx.repo().remove(gone);
      const unasked = await ctx.repo().add(book(m1.id, ctx.unique("Card unasked")));

      const found = await ctx.repo().publicCardBooks([pub, community, priv, gone, "book_AAAAAAAAAAA9", "not an id", pub]);
      expect(found.map((b) => b.id)).toEqual([pub]);
      expect(Object.keys(found[0]).sort()).toEqual(["cover_asset_id", "id", "title"]);
      expect(found[0].title).toBe(pubTitle);
      expect(found.some((b) => b.id === unasked)).toBe(false);
      expect(await ctx.repo().publicCardBooks([])).toEqual([]);
      expect(await ctx.repo().publicCardBooks(["not an id", "x,y"])).toEqual([]);
      // A book at the globe that is made private later is no longer given.
      await ctx.repo().update(pub, { visibility: "private" });
      expect(await ctx.repo().publicCardBooks([pub])).toEqual([]);
    });

    it("looks at no more than ten asked-for ids", async () => {
      const [m1] = await ctx.members();
      const ids: string[] = [];
      for (let i = 0; i < 11; i++) ids.push(await ctx.repo().add(book(m1.id, ctx.unique(`Many${i}`))));
      const found = await ctx.repo().publicCardBooks(ids);
      expect(found).toHaveLength(10);
      expect(found.some((b) => b.id === ids[10])).toBe(false);
    });

    it("searches live books for every word in the title or description, any case, newest first", async () => {
      const [m1, m2] = await ctx.members();
      const tag = ctx.unique("zq").toLowerCase().replace(/[^a-z0-9]/g, "");
      const byTitle = await ctx.repo().add(book(m1.id, `The ${tag.toUpperCase()} Garden`, { published_date: "2026-01-01" }));
      const byDescription = await ctx.repo().add(book(m2.id, ctx.unique("Other"), { description: `A tale of a ${tag} dragon`, published_date: "2026-02-01" }));
      const both = await ctx.repo().add(book(m1.id, `${tag} dragon`, { published_date: "2026-03-01", pen_name: "Pen" }));
      const deleted = await ctx.repo().add(book(m1.id, `${tag} deleted`, { published_date: "2026-04-01" }));
      await ctx.repo().remove(deleted);
      const search = (extra: Partial<Parameters<BookRepository["search"]>[0]> = {}) => ctx.repo().search({ viewerId: m1.id, words: [tag], authorIds: null, limit: 10, offset: 0, ...extra });

      expect((await search()).map((b) => b.id)).toEqual([both, byDescription, byTitle]);
      expect((await search({ words: [tag, "DRAGON"] })).map((b) => b.id)).toEqual([both, byDescription]);
      expect((await search({ words: [tag, "garden", "dragon"] })).map((b) => b.id)).toEqual([]);
      expect((await search()).find((b) => b.id === both)).toEqual({
        id: both,
        title: `${tag} dragon`,
        description: null,
        cover_url: "https://example.com/cover.png",
        published_date: "2026-03-01",
        pen_name: "Pen",
        author: { id: m1.id, name: m1.name },
      });
    });

    it("finds a book by one of its genres, any case, along with its title and description words", async () => {
      const [m1] = await ctx.members();
      const tag = ctx.unique("zg").toLowerCase().replace(/[^a-z0-9]/g, "");
      const tagged = await ctx.repo().add(book(m1.id, ctx.unique("Genre book"), { genres: ["Cozy Mystery", tag.toUpperCase()], published_date: "2026-01-01" }));
      const plain = await ctx.repo().add(book(m1.id, `${tag} plain`, { published_date: "2026-02-01" }));
      const search = (words: string[]) => ctx.repo().search({ viewerId: m1.id, words, authorIds: null, limit: 10, offset: 0 });

      expect((await search([tag])).map((b) => b.id)).toEqual([plain, tagged]);
      expect((await search([tag, "cozy"])).map((b) => b.id)).toEqual([tagged]);
      expect((await search(["cozy mystery", tag])).map((b) => b.id)).toEqual([tagged]);
    });

    it("narrows a search by author and by publish date, and pages through it", async () => {
      const [m1, m2] = await ctx.members();
      const tag = ctx.unique("yq").toLowerCase().replace(/[^a-z0-9]/g, "");
      const a = await ctx.repo().add(book(m1.id, `${tag} a`, { published_date: "2026-01-10" }));
      const b = await ctx.repo().add(book(m2.id, `${tag} b`, { published_date: "2026-02-10" }));
      const c = await ctx.repo().add(book(m1.id, `${tag} c`, { published_date: "2026-03-10" }));
      const search = (extra: Partial<Parameters<BookRepository["search"]>[0]> = {}) => ctx.repo().search({ viewerId: m1.id, words: [tag], authorIds: null, limit: 10, offset: 0, ...extra });
      const ids = async (extra = {}) => (await search(extra)).map((x) => x.id);

      expect(await ids({ authorIds: [m1.id] })).toEqual([c, a]);
      expect(await ids({ authorIds: [m2.id] })).toEqual([b]);
      expect(await ids({ authorIds: [] })).toEqual([]);
      expect(await ids({ after: "2026-02-10T12:00:00Z" })).toEqual([c, b]);
      expect(await ids({ before: "2026-03-10" })).toEqual([b, a]);
      expect(await ids({ after: "2026-02-01", before: "2026-03-01" })).toEqual([b]);
      expect(await ids({ limit: 2 })).toEqual([c, b]);
      expect(await ids({ limit: 2, offset: 2 })).toEqual([a]);
    });

    it("treats % _ , ( ) and quotes in a search word as plain separators, not as wildcards or filter syntax", async () => {
      const [m1] = await ctx.members();
      const tag = ctx.unique("xq").toLowerCase().replace(/[^a-z0-9]/g, "");
      const id = await ctx.repo().add(book(m1.id, `${tag} plain`));
      expect((await ctx.repo().search({ viewerId: m1.id, words: [`${tag}%`], authorIds: null, limit: 10, offset: 0 })).map((b) => b.id)).toEqual([id]);
      expect(await ctx.repo().search({ viewerId: m1.id, words: [`${tag},("x`], authorIds: null, limit: 10, offset: 0 })).toBeDefined();
      expect(await ctx.repo().search({ viewerId: m1.id, words: ["%"], authorIds: [m1.id], limit: 1, offset: 0 })).toHaveLength(1);
    });

    it("reads every book past 1000 rows, on the shelf and in the counts", async () => {
      const [m1, m2] = await ctx.members();
      const ids: string[] = [];
      for (let start = 0; start < 1010; start += 50) {
        const batch = await Promise.all(Array.from({ length: Math.min(50, 1010 - start) }, (_, i) => ctx.repo().add(book(m2.id, ctx.unique(`bulk${start + i}`), { published_date: `2025-${String((i % 12) + 1).padStart(2, "0")}-01` }))));
        ids.push(...batch);
      }
      const shelf = (await ctx.repo().shelf(m1.id)).map((b) => b.id);
      expect(new Set(shelf).size).toBe(shelf.length);
      expect(ids.every((id) => shelf.includes(id))).toBe(true);
      expect((await ctx.repo().liveDatesByMember()).get(m2.id)).toHaveLength(1010);
      expect(await ctx.repo().liveDates(m2.id, "self")).toHaveLength(1010);
      expect(await ctx.repo().countLive(m2.id)).toBe(1010);
      expect(await ctx.repo().countLive(m1.id)).toBe(0);
    }, 60_000);

    describe("who may see a book (private, community, public)", () => {
      const levels = ["private", "community", "public"] as const;

      /** One book of m1 at each level, with a word to search them by. */
      async function threeLevels() {
        const [m1, m2] = await ctx.members();
        const tag = ctx.unique("lv").toLowerCase().replace(/[^a-z0-9]/g, "");
        const ids = {} as Record<(typeof levels)[number], string>;
        for (const level of levels) ids[level] = await ctx.repo().add(book(m1.id, `${tag} ${level}`, { visibility: level, published_date: "2026-04-01" }));
        return { m1, m2, tag, ids };
      }

      it("starts a book at the globe and changes the level with an ordinary update", async () => {
        const [m1] = await ctx.members();
        const id = await ctx.repo().add(book(m1.id, ctx.unique("Starts public")));
        expect((await ctx.repo().mine(m1.id)).find((b) => b.id === id)?.visibility).toBe("public");
        for (const level of ["private", "community", "public"] as const) {
          expect(await ctx.repo().update(id, { visibility: level })).toBe(true);
          expect((await ctx.repo().mine(m1.id)).find((b) => b.id === id)?.visibility).toBe(level);
        }
      });

      it("refuses a level that is not one of the three", async () => {
        const [m1] = await ctx.members();
        const id = await ctx.repo().add(book(m1.id, ctx.unique("Bad level")));
        await expect(ctx.repo().update(id, { visibility: "everyone" as never })).rejects.toThrow();
        await expect(ctx.repo().add(book(m1.id, ctx.unique("Bad level new"), { visibility: "web" as never }))).rejects.toThrow();
        expect((await ctx.repo().mine(m1.id)).find((b) => b.id === id)?.visibility).toBe("public");
      });

      it("shows the owner all three on My Books, the shelf, the profile and in search, and everyone else only community and public", async () => {
        const { m1, m2, tag, ids } = await threeLevels();
        const idsOf = (list: { id: string }[]) => list.map((b) => b.id).filter((id) => Object.values(ids).includes(id)).sort();
        const all = Object.values(ids).sort();
        const seen = [ids.community, ids.public].sort();

        expect(idsOf(await ctx.repo().mine(m1.id))).toEqual(all);
        expect(idsOf(await ctx.repo().shelf(m1.id))).toEqual(all);
        expect(idsOf(await ctx.repo().shelf(m2.id))).toEqual(seen);
        expect(idsOf(await ctx.repo().ofMember(m1.id, m1.id))).toEqual(all);
        expect(idsOf(await ctx.repo().ofMember(m1.id, m2.id))).toEqual(seen);
        expect(idsOf(await ctx.repo().search({ viewerId: m1.id, words: [tag], authorIds: null, limit: 10, offset: 0 }))).toEqual(all);
        expect(idsOf(await ctx.repo().search({ viewerId: m2.id, words: [tag], authorIds: null, limit: 10, offset: 0 }))).toEqual(seen);
        // A viewer nobody knows (a blank id, or a made-up one) is an ordinary other member.
        expect(idsOf(await ctx.repo().search({ viewerId: "", words: [tag], authorIds: null, limit: 10, offset: 0 }))).toEqual(seen);
      });

      it("counts a book for other viewers only when they may see it, and for the member always", async () => {
        const { m1, m2 } = await threeLevels();
        expect(await ctx.repo().liveDates(m1.id, "self")).toHaveLength(3);
        expect(await ctx.repo().liveDates(m1.id, "others")).toHaveLength(2);
        expect((await ctx.repo().liveDatesByMember()).get(m1.id)).toHaveLength(2);
        expect(await ctx.repo().liveDates(m2.id, "others")).toEqual([]);
        const before = await ctx.repo().countPublishedOnOrBefore("2026-04-01");
        const id = await ctx.repo().add(book(m1.id, ctx.unique("Hidden count"), { visibility: "private", published_date: "2026-04-01" }));
        expect(await ctx.repo().countPublishedOnOrBefore("2026-04-01")).toBe(before);
        await ctx.repo().update(id, { visibility: "community" });
        expect(await ctx.repo().countPublishedOnOrBefore("2026-04-01")).toBe(before + 1);
      });

      it("hides a member whose books are all private from the other members' counts", async () => {
        const [m1] = await ctx.members();
        await ctx.repo().add(book(m1.id, ctx.unique("Only private"), { visibility: "private" }));
        expect((await ctx.repo().liveDatesByMember()).has(m1.id)).toBe(false);
        expect(await ctx.repo().liveDates(m1.id, "others")).toEqual([]);
        expect(await ctx.repo().liveDates(m1.id, "self")).toHaveLength(1);
      });

      it("lists on the public shelf only live books at the globe, newest first, with no id and no member", async () => {
        const { m1, ids } = await threeLevels();
        const genre = ctx.unique("pubgenre").toLowerCase().replace(/[^a-z0-9]/g, "");
        const newest = await ctx.repo().add(book(m1.id, ctx.unique("Newest"), { genres: [genre], published_date: "2026-09-01" }));
        const older = await ctx.repo().add(book(m1.id, ctx.unique("Older"), { genres: [genre], published_date: "2026-05-01" }));
        const hidden = await ctx.repo().add(book(m1.id, ctx.unique("Hidden"), { genres: [genre], visibility: "community", published_date: "2026-10-01" }));
        const gone = await ctx.repo().add(book(m1.id, ctx.unique("Deleted"), { genres: [genre], published_date: "2026-11-01" }));
        await ctx.repo().remove(gone);
        await ctx.repo().update(ids.public, { genres: [genre] });

        const shelf = await ctx.repo().publicShelf({ genre, limit: 50 });
        const titles = (await ctx.repo().mine(m1.id)).filter((b) => [newest, older, ids.public].includes(b.id)).sort((a, b) => (a.published_date < b.published_date ? 1 : -1)).map((b) => b.title);
        expect(shelf.map((b) => b.title)).toEqual(titles);
        expect(shelf.some((b) => b.title.includes("Hidden") || b.title.includes("Deleted") || b.title.endsWith("private"))).toBe(false);
        expect(Object.keys(shelf[0]).sort()).toEqual(["author", "cover_url", "genres", "published_date", "purchase_url", "title"]);
        expect(hidden).toBeDefined();
      });

      it("names the author by the book's pen name, else the display name, else nothing, and never the legal name", async () => {
        const [m1, m2] = await ctx.members();
        const genre = ctx.unique("authgenre").toLowerCase().replace(/[^a-z0-9]/g, "");
        await ctx.repo().add(book(m1.id, ctx.unique("Penned"), { genres: [genre], pen_name: "A. E. Byron", published_date: "2026-03-03" }));
        await ctx.repo().add(book(m1.id, ctx.unique("Displayed"), { genres: [genre], published_date: "2026-03-02" }));
        await ctx.repo().add(book(m2.id, ctx.unique("Nameless"), { genres: [genre], published_date: "2026-03-01" }));
        await ctx.repo().add(book(m2.id, ctx.unique("Blank pen"), { genres: [genre], pen_name: "  ", published_date: "2026-02-01" }));

        const shelf = await ctx.repo().publicShelf({ genre, limit: 10 });
        expect(shelf.map((b) => b.author)).toEqual(["A. E. Byron", m1.displayName, null, null]);
        // m2 has no display name, so the book shows no author at all: the account name is the legal name.
        expect(JSON.stringify(shelf)).not.toContain(m2.name);
        expect(JSON.stringify(shelf)).not.toContain(m1.name);
      });

      it("gives the link of the first edition, print before ebook, and null when there is none", async () => {
        const [m1] = await ctx.members();
        const genre = ctx.unique("linkgenre").toLowerCase().replace(/[^a-z0-9]/g, "");
        await ctx.repo().add(book(m1.id, ctx.unique("Both"), { genres: [genre], editions: [EBOOK, PRINT], published_date: "2026-03-02" }));
        await ctx.repo().add(book(m1.id, ctx.unique("Ebook"), { genres: [genre], editions: [EBOOK], published_date: "2026-03-01" }));
        expect((await ctx.repo().publicShelf({ genre, limit: 10 })).map((b) => b.purchase_url)).toEqual([PRINT.purchase_url, EBOOK.purchase_url]);
      });

      it("filters the public shelf by genre, any case, and keeps to the count asked for", async () => {
        const [m1] = await ctx.members();
        const tag = ctx.unique("fg").toLowerCase().replace(/[^a-z0-9]/g, "");
        for (let i = 0; i < 4; i++) await ctx.repo().add(book(m1.id, ctx.unique(`Fg${i}`), { genres: [`Cozy ${tag.toUpperCase()}`], published_date: `2026-02-0${i + 1}` }));
        await ctx.repo().add(book(m1.id, ctx.unique("Other genre"), { genres: ["Memoir"] }));
        expect(await ctx.repo().publicShelf({ genre: tag, limit: 100 })).toHaveLength(4);
        expect((await ctx.repo().publicShelf({ genre: `COZY ${tag}`, limit: 100 })).map((b) => b.published_date)).toEqual(["2026-02-04", "2026-02-03", "2026-02-02", "2026-02-01"]);
        expect(await ctx.repo().publicShelf({ genre: tag, limit: 3 })).toHaveLength(3);
        expect(await ctx.repo().publicShelf({ genre: `${tag}-none`, limit: 100 })).toEqual([]);
        // Characters that mean something to a filter are separators, not syntax.
        expect(await ctx.repo().publicShelf({ genre: `${tag}%,(")`, limit: 100 })).toBeDefined();
      });

      it("pages past 1000 rows on the public shelf: 999, 1000, 1001 and 2000 books asked of 2000, no repeats, newest first", async () => {
        const [m1] = await ctx.members();
        const genre = ctx.unique("bulkpub").toLowerCase().replace(/[^a-z0-9]/g, "");
        const total = 2000;
        for (let start = 0; start < total; start += 100) {
          await Promise.all(
            Array.from({ length: 100 }, (_, i) => {
              const n = start + i;
              // A day for each book, so the order is the date's and never a tie.
              const day = new Date(Date.UTC(2020, 0, 1) + n * 86_400_000).toISOString().slice(0, 10);
              return ctx.repo().add(book(m1.id, ctx.unique(`bp${n}`), { genres: [genre], published_date: day }));
            }),
          );
        }
        for (const [limit, expected] of [[999, 999], [1000, 1000], [1001, 1001], [2000, 2000], [2500, 2000]] as const) {
          const shelf = await ctx.repo().publicShelf({ genre, limit });
          expect(shelf).toHaveLength(expected);
          expect(new Set(shelf.map((b) => b.title)).size).toBe(expected);
          expect(shelf.every((b, i) => i === 0 || shelf[i - 1].published_date > b.published_date)).toBe(true);
        }
        // The same count asked of a shelf one short of the page: 999 books, then exactly 1000 and 1001 books.
        const small = await ctx.repo().publicShelf({ genre, limit: 1 });
        expect(small[0].published_date).toBe(new Date(Date.UTC(2020, 0, 1) + (total - 1) * 86_400_000).toISOString().slice(0, 10));
      }, 180_000);

      it("serves a cover to visitors only while a live book at the globe uses it", async () => {
        const [m1] = await ctx.members();
        const asset = await ctx.coverAsset(800, 1200);
        const id = await ctx.repo().add(book(m1.id, ctx.unique("Cover"), { cover_asset_id: asset }));
        expect(await ctx.repo().isPublicCover(asset)).toBe(true);
        await ctx.repo().update(id, { visibility: "community" });
        expect(await ctx.repo().isPublicCover(asset)).toBe(false);
        await ctx.repo().update(id, { visibility: "private" });
        expect(await ctx.repo().isPublicCover(asset)).toBe(false);
        await ctx.repo().update(id, { visibility: "public" });
        expect(await ctx.repo().isPublicCover(asset)).toBe(true);
        await ctx.repo().remove(id);
        expect(await ctx.repo().isPublicCover(asset)).toBe(false);
        expect(await ctx.repo().isPublicCover("media_ZZZZZZZZZZZZ")).toBe(false);
      });
    });

    it("finds books whose cover is not a library image yet, and moves one only if its cover is still what was read", async () => {
      const [m1] = await ctx.members();
      const asset = await ctx.coverAsset(1600, 2560);
      const link = `https://pics.example.test/${ctx.unique("link")}.png`;
      const old = await ctx.repo().add(book(m1.id, ctx.unique("Legacy"), { cover_url: link }));
      const done = await ctx.repo().add(book(m1.id, ctx.unique("Done"), { cover_asset_id: asset }));
      const gone = await ctx.repo().add(book(m1.id, ctx.unique("Deleted legacy"), { cover_url: `${link}?deleted` }));
      await ctx.repo().remove(gone);

      const legacy = (await ctx.repo().withoutCoverAsset()).filter((b) => [old, done, gone].includes(b.id));
      expect(legacy).toHaveLength(2);
      expect(legacy).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ id: old, member_id: m1.id, cover_url: link }),
          expect.objectContaining({ id: gone, member_id: m1.id, cover_url: `${link}?deleted` }),
        ])
      );

      const moved = { url: `/api/media/${asset}/book_cover_shelf`, assetId: asset };
      expect(await ctx.repo().adoptCover(old, "https://pics.example.test/earlier.png", moved)).toBe(false);
      expect((await ctx.repo().mine(m1.id)).find((b) => b.id === old)).toMatchObject({ cover_url: link, cover_asset: null });

      expect(await ctx.repo().adoptCover(old, link, moved)).toBe(true);
      expect((await ctx.repo().mine(m1.id)).find((b) => b.id === old)).toMatchObject({ cover_url: moved.url, cover_asset: { id: asset } });
      expect(await ctx.repo().adoptCover(old, moved.url, moved)).toBe(false);
      expect((await ctx.repo().withoutCoverAsset()).some((b) => b.id === old)).toBe(false);
    });

    it("lists live books for author matching and sets a pen name only while there is none", async () => {
      const [m1, m2] = await ctx.members();
      const plain = await ctx.repo().add(book(m1.id, ctx.unique("Plain")));
      const named = await ctx.repo().add(book(m2.id, ctx.unique("Named"), { pen_name: "Chosen Pen" }));
      const gone = await ctx.repo().add(book(m1.id, ctx.unique("Gone")));
      await ctx.repo().remove(gone);

      const listed = (await ctx.repo().liveForAuthorMatch()).filter((b) => [plain, named, gone].includes(b.id));
      expect(listed.map((b) => b.id).sort()).toEqual([plain, named].sort());
      expect(listed.find((b) => b.id === plain)).toEqual({ id: plain, member_id: m1.id, title: expect.any(String), pen_name: null });
      expect(listed.find((b) => b.id === named)).toMatchObject({ member_id: m2.id, pen_name: "Chosen Pen" });

      expect(await ctx.repo().setPenNameIfEmpty(plain, "Listed Name")).toBe(true);
      expect((await ctx.repo().mine(m1.id)).find((b) => b.id === plain)?.pen_name).toBe("Listed Name");
      // Run twice is safe, and a name a member chose is never replaced.
      expect(await ctx.repo().setPenNameIfEmpty(plain, "Other Name")).toBe(false);
      expect(await ctx.repo().setPenNameIfEmpty(named, "Listed Name")).toBe(false);
      expect((await ctx.repo().mine(m2.id)).find((b) => b.id === named)?.pen_name).toBe("Chosen Pen");
      // A deleted book is not touched, and an empty pen name counts as none.
      expect(await ctx.repo().setPenNameIfEmpty(gone, "Listed Name")).toBe(false);
      const empty = await ctx.repo().add(book(m1.id, ctx.unique("Empty"), { pen_name: "" }));
      expect(await ctx.repo().setPenNameIfEmpty(empty, "Listed Name")).toBe(true);
    });
  });
}
