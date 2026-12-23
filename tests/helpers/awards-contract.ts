import { describe, it, expect, beforeEach } from "vitest";
import type { AwardRepository } from "@/lib/data/awards";

export type AwardsContractContext = {
  repo: () => AwardRepository;
  /** Two members: "Ada Example" and "Bo Example". */
  members: readonly { id: string }[];
  /** An id nothing has. */
  missingId: string;
  /** A member id nothing has. */
  missingMemberId: string;
  /** Removes everything stored for the two members. */
  clear: () => Promise<void>;
};

/** Behavior every `AwardRepository` must have; run against the in-memory twin (unit) and Supabase (db). */
export function defineAwardsContract(name: string, setup: () => AwardsContractContext) {
  describe(`${name} (AwardRepository contract)`, () => {
    let ctx: AwardsContractContext;
    beforeEach(async () => {
      ctx = setup();
      await ctx.clear();
    });

    const [ada, bo] = [0, 1];
    const id = (i: number) => ctx.members[i].id;
    const award = (i: number, fields: { award_name: string; work_title: string; award_date: string; category?: string }) => ({ member_id: id(i), ...fields });

    it("records awards and lists a member's own, latest first, with the optional columns empty", async () => {
      const repo = ctx.repo();
      await repo.add(award(ada, { award_name: "Golden Quill", work_title: "First Book", award_date: "2026-01-10" }));
      await repo.add({ ...award(ada, { award_name: "Silver Pen", work_title: "Second Book", award_date: "2026-05-20", category: "Fiction" }), url: "https://example.com/w", notes: "Shortlist" });
      await repo.add(award(bo, { award_name: "Bo's Prize", work_title: "Other", award_date: "2026-03-01" }));

      const mine = await repo.ofMember(id(ada), id(ada));
      expect(mine.map((a) => a.award_name)).toEqual(["Silver Pen", "Golden Quill"]);
      expect(mine[0]).toMatchObject({ category: "Fiction", work_title: "Second Book", award_date: "2026-05-20", url: "https://example.com/w", notes: "Shortlist", book_id: null, project_id: null });
      expect(mine[1]).toMatchObject({ category: null, url: null, notes: null });
      expect(mine[0].id).toEqual(expect.any(String));
      expect(await repo.ofMember(ctx.missingMemberId, id(ada))).toEqual([]);
    });

    it("refuses an award for a member that does not exist", async () => {
      await expect(ctx.repo().add({ member_id: ctx.missingMemberId, award_name: "x", work_title: "y", award_date: "2026-01-01" })).rejects.toThrow();
    });

    it("replaces an award's fields and says when there is no such live award", async () => {
      const repo = ctx.repo();
      await repo.add(award(ada, { award_name: "Golden Quill", work_title: "First Book", award_date: "2026-01-10", category: "Poetry" }));
      const [row] = await repo.ofMember(id(ada), id(ada));

      expect(await repo.update(row.id, { award_name: "Platinum Quill", work_title: "First Book", award_date: "2026-02-02", category: null, notes: "Won" })).toBe(true);
      expect((await repo.ofMember(id(ada), id(ada)))[0]).toMatchObject({ id: row.id, award_name: "Platinum Quill", award_date: "2026-02-02", category: null, notes: "Won" });
      expect(await repo.update(ctx.missingId, { award_name: "x", work_title: "y", award_date: "2026-01-01" })).toBe(false);
    });

    it("soft-deletes an award once, and then it can no longer be changed or deleted", async () => {
      const repo = ctx.repo();
      await repo.add(award(ada, { award_name: "Golden Quill", work_title: "First Book", award_date: "2026-01-10" }));
      const [row] = await repo.ofMember(id(ada), id(ada));

      expect(await repo.remove(row.id)).toBe(true);
      expect(await repo.ofMember(id(ada), id(ada))).toEqual([]);
      expect(await repo.remove(row.id)).toBe(false);
      expect(await repo.update(row.id, { award_name: "x", work_title: "y", award_date: "2026-01-01" })).toBe(false);
      expect(await repo.remove(ctx.missingId)).toBe(false);
    });

    describe("visibility", () => {
      it("starts an award public, like a book, and keeps the level a member chose", async () => {
        const repo = ctx.repo();
        await repo.add(award(ada, { award_name: "Default Prize", work_title: "One", award_date: "2026-01-10" }));
        await repo.add({ ...award(ada, { award_name: "Quiet Prize", work_title: "Two", award_date: "2026-01-11" }), visibility: "private" });
        const mine = await repo.ofMember(id(ada), id(ada));
        expect(mine.map((a) => [a.award_name, a.visibility])).toEqual([["Quiet Prize", "private"], ["Default Prize", "public"]]);
      });

      it("lists a private award only for its own member, in a profile and in a search", async () => {
        const repo = ctx.repo();
        await repo.add({ ...award(ada, { award_name: "Quiet Prize", work_title: "Two", award_date: "2026-01-11" }), visibility: "private" });
        await repo.add({ ...award(ada, { award_name: "House Prize", work_title: "Three", award_date: "2026-01-12" }), visibility: "community" });
        await repo.add({ ...award(ada, { award_name: "Loud Prize", work_title: "Four", award_date: "2026-01-13" }), visibility: "public" });

        expect((await repo.ofMember(id(ada), id(bo))).map((a) => a.award_name)).toEqual(["Loud Prize", "House Prize"]);
        expect((await repo.ofMember(id(ada), id(ada))).map((a) => a.award_name)).toEqual(["Loud Prize", "House Prize", "Quiet Prize"]);
        const found = (viewerId: string) => repo.search({ viewerId, words: ["prize"], memberIds: [id(ada)], limit: 10, offset: 0 }).then((r) => r.map((a) => a.award_name));
        expect(await found(id(bo))).toEqual(["Loud Prize", "House Prize"]);
        expect(await found(id(ada))).toEqual(["Loud Prize", "House Prize", "Quiet Prize"]);
      });

      it("changes the level with an update", async () => {
        const repo = ctx.repo();
        await repo.add(award(ada, { award_name: "Default Prize", work_title: "One", award_date: "2026-01-10" }));
        const [row] = await repo.ofMember(id(ada), id(ada));
        expect(await repo.update(row.id, { award_name: "Default Prize", work_title: "One", award_date: "2026-01-10", visibility: "private" })).toBe(true);
        expect(await repo.ofMember(id(ada), id(bo))).toEqual([]);
        expect((await repo.ofMember(id(ada), id(ada)))[0].visibility).toBe("private");
      });
    });

    describe("publicCardAwards (a shared card)", () => {
      it("gives the name, placement and work of public live awards only, and nothing else about them", async () => {
        const repo = ctx.repo();
        await repo.add(award(ada, { award_name: "Public Prize", work_title: "One", award_date: "2026-01-10", category: "Finalist" }));
        await repo.add({ ...award(ada, { award_name: "Quiet Prize", work_title: "Two", award_date: "2026-01-11" }), visibility: "private" });
        await repo.add({ ...award(ada, { award_name: "House Prize", work_title: "Three", award_date: "2026-01-12" }), visibility: "community" });
        await repo.add(award(ada, { award_name: "Gone Prize", work_title: "Four", award_date: "2026-01-13" }));
        await repo.add(award(bo, { award_name: "Unasked Prize", work_title: "Five", award_date: "2026-01-14" }));
        const all = await repo.ofMember(id(ada), id(ada));
        const byName = (name: string) => all.find((a) => a.award_name === name)!.id;
        await repo.remove(byName("Gone Prize"));

        const asked = ["Public Prize", "Quiet Prize", "House Prize", "Gone Prize"].map(byName);
        const found = await repo.publicCardAwards([...asked, ctx.missingId, "not an id", "x,y", byName("Public Prize")]);
        expect(found).toEqual([{ id: byName("Public Prize"), award_name: "Public Prize", category: "Finalist", work_title: "One" }]);
        expect(await repo.publicCardAwards([])).toEqual([]);
        expect(await repo.publicCardAwards(["not an id", "x,y"])).toEqual([]);
        // An award made private later is no longer given, and a public one is given to anyone who holds its id.
        const [row] = await repo.ofMember(id(bo), id(bo));
        expect((await repo.publicCardAwards([row.id])).map((a) => a.award_name)).toEqual(["Unasked Prize"]);
        expect(await repo.update(byName("Public Prize"), { award_name: "Public Prize", work_title: "One", award_date: "2026-01-10", visibility: "private" })).toBe(true);
        expect(await repo.publicCardAwards([byName("Public Prize")])).toEqual([]);
      });

      it("matches an id however it is written, and looks at no more than ten", async () => {
        const repo = ctx.repo();
        for (let i = 0; i < 11; i++) await repo.add(award(ada, { award_name: `Many ${i}`, work_title: "W", award_date: `2026-02-${String(i + 1).padStart(2, "0")}` }));
        const all = await repo.ofMember(id(ada), id(ada));
        expect((await repo.publicCardAwards([all[0].id.toUpperCase()])).map((a) => a.id)).toEqual([all[0].id]);
        expect(await repo.publicCardAwards(all.map((a) => a.id))).toHaveLength(10);
      });
    });

    describe("search", () => {
      const search = (q: Partial<Parameters<AwardRepository["search"]>[0]> = {}) =>
        ctx.repo().search({ viewerId: id(ada), words: [], limit: 10, offset: 0, ...q });

      beforeEach(async () => {
        const repo = ctx.repo();
        await repo.add(award(ada, { award_name: "Golden Quill", work_title: "Moonlit Road", award_date: "2026-01-10", category: "Poetry" }));
        await repo.add(award(ada, { award_name: "Silver Pen", work_title: "Sun Harvest", award_date: "2026-05-20", category: "Fiction" }));
        await repo.add(award(bo, { award_name: "Golden Pen", work_title: "Moonlit Sea", award_date: "2026-03-01", category: "Fiction" }));
        await repo.add(award(bo, { award_name: "Golden Hidden", work_title: "Moonlit Gone", award_date: "2026-04-01" }));
        const gone = (await repo.ofMember(id(bo), id(bo))).find((a) => a.award_name === "Golden Hidden")!;
        await repo.remove(gone.id);
      });

      const namesOf = async (q: Parameters<typeof search>[0]) => (await search({ memberIds: [id(ada), id(bo)], ...q })).map((a) => a.award_name);

      it("matches every word in the name, category or work title, ignoring case and deleted awards", async () => {
        expect(await namesOf({ words: ["golden"] })).toEqual(["Golden Pen", "Golden Quill"]);
        expect(await namesOf({ words: ["golden", "MOONLIT", "fiction"] })).toEqual(["Golden Pen"]);
        expect(await namesOf({ words: ["poetry"] })).toEqual(["Golden Quill"]);
        expect(await namesOf({ words: ["nothing like it"] })).toEqual([]);
        expect(await namesOf({ words: ["Gone"] })).toEqual([]);
        // Characters meaningful to the filter syntax do not break it.
        expect(await namesOf({ words: ['gol,den)("'] })).toEqual([]);
      });

      it("limits to members, dates and a page, latest award date first", async () => {
        expect(await namesOf({ words: [], memberIds: [id(bo)] })).toEqual(["Golden Pen"]);
        expect(await search({ words: [], memberIds: [] })).toEqual([]);
        expect(await namesOf({ words: [], after: "2026-03-01T12:00:00Z" })).toEqual(["Silver Pen", "Golden Pen"]);
        expect(await namesOf({ words: [], before: "2026-03-01" })).toEqual(["Golden Quill"]);
        expect(await namesOf({ words: [], after: "2026-02-01", before: "2026-05-01" })).toEqual(["Golden Pen"]);

        const page = (await search({ words: [], memberIds: [id(ada), id(bo)], limit: 1, offset: 1 })).map((a) => a.award_name);
        expect(page).toEqual(["Golden Pen"]);
        const hit = (await search({ words: ["silver"], memberIds: [id(ada)] }))[0];
        expect(hit).toEqual({ id: expect.any(String), award_name: "Silver Pen", category: "Fiction", work_title: "Sun Harvest", award_date: "2026-05-20" });
      });
    });
  });
}
