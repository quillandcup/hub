import { describe, it, expect, beforeEach } from "vitest";
import type { MemberStatusRepository } from "@/lib/data/member-status-overrides";

export type MemberStatusContractContext = {
  repo: () => MemberStatusRepository;
  /** Three members: "Ada Example" (display name "Ada E."), "Bo Example" and "Cy Example". Emails are `members[i].email`. */
  members: readonly { id: string; name: string; email: string }[];
  /** An auth user id (what `updated_by` and `created_by` point at). */
  userId: string;
  /** A row id (a hiatus) nothing has. */
  missingId: string;
  /** A member id nothing has. */
  missingMemberId: string;
  /** Stores a legacy join-date correction (the app never writes them). */
  seedJoinDate: (memberId: string, firstJoinedAt: string) => Promise<void>;
  /** Removes everything stored for the three members. */
  clear: () => Promise<void>;
};

/** Behavior every `MemberStatusRepository` must have; run against the in-memory twin (unit) and Supabase (db). */
export function defineMemberStatusContract(name: string, setup: () => MemberStatusContractContext) {
  describe(`${name} (MemberStatusRepository contract)`, () => {
    let ctx: MemberStatusContractContext;
    beforeEach(async () => {
      ctx = setup();
      await ctx.clear();
    });

    const [ada, bo, cy] = [0, 1, 2];
    const mine = (id: string) => ctx.members.some((m) => m.id === id);

    describe("hiatus", () => {
      it("creates a hiatus with its defaults, finds it by id, changes it and deletes it", async () => {
        const created = await ctx.repo().createHiatus({ member_id: ctx.members[ada].id, start_date: "2026-01-10" });
        expect(created).toMatchObject({ member_id: ctx.members[ada].id, start_date: "2026-01-10", end_date: null, reason: null, notes: null });
        expect(await ctx.repo().hiatusById(created.id)).toEqual(created);
        expect(await ctx.repo().hiatusById(ctx.missingId)).toBeNull();

        const changed = await ctx.repo().updateHiatus(created.id, { end_date: "2026-02-01", reason: "travel", notes: "back soon" });
        expect(changed).toMatchObject({ id: created.id, start_date: "2026-01-10", end_date: "2026-02-01", reason: "travel", notes: "back soon" });
        expect(await ctx.repo().hiatusById(created.id)).toMatchObject({ end_date: "2026-02-01", reason: "travel" });
        await expect(ctx.repo().updateHiatus(ctx.missingId, { reason: "x" })).rejects.toThrow();

        await ctx.repo().deleteHiatus(created.id);
        expect(await ctx.repo().hiatusById(created.id)).toBeNull();
        await ctx.repo().deleteHiatus(created.id); // already gone
      });

      it("refuses a hiatus for a member that does not exist", async () => {
        await expect(ctx.repo().createHiatus({ member_id: ctx.missingMemberId, start_date: "2026-01-10" })).rejects.toThrow();
      });

      it("lists a member's hiatuses latest start first, without other members'", async () => {
        const repo = ctx.repo();
        const early = await repo.createHiatus({ member_id: ctx.members[ada].id, start_date: "2026-01-01", end_date: "2026-01-31", reason: "a", notes: "n" });
        const late = await repo.createHiatus({ member_id: ctx.members[ada].id, start_date: "2026-05-01" });
        await repo.createHiatus({ member_id: ctx.members[bo].id, start_date: "2026-03-01" });

        const list = await repo.hiatusesOf(ctx.members[ada].id);
        expect(list.map((h) => h.id)).toEqual([late.id, early.id]);
        expect(list[1]).toEqual({ id: early.id, start_date: "2026-01-01", end_date: "2026-01-31", reason: "a", notes: "n" });
        expect(await repo.hiatusesOf(ctx.members[cy].id)).toEqual([]);
      });

      it("scans every member's hiatuses by id", async () => {
        const repo = ctx.repo();
        const a = await repo.createHiatus({ member_id: ctx.members[ada].id, start_date: "2026-01-01" });
        const b = await repo.createHiatus({ member_id: ctx.members[bo].id, start_date: "2026-02-01", end_date: "2026-03-01" });

        const all = await repo.allHiatuses();
        const ours = all.filter((h) => mine(h.member_id));
        expect(ours).toHaveLength(2);
        expect(ours.find((h) => h.id === a.id)).toEqual({ id: a.id, member_id: ctx.members[ada].id, start_date: "2026-01-01", end_date: null });
        expect(ours.find((h) => h.id === b.id)).toMatchObject({ end_date: "2026-03-01" });
        // The order is by id, but which one is the database's collation (random mixed-case ids sort 'g' before 'W' there, after it in JavaScript):
        // assert the scan is unique and repeats in the same order, not that it matches a JavaScript sort.
        const ids = all.map((h) => h.id);
        expect(new Set(ids).size).toBe(ids.length);
        expect((await repo.allHiatuses()).map((h) => h.id)).toEqual(ids);
      });

      it("knows who is on hiatus on a day: begun, and open or ending on or after it", async () => {
        const repo = ctx.repo();
        await repo.createHiatus({ member_id: ctx.members[ada].id, start_date: "2026-06-01" }); // open
        await repo.createHiatus({ member_id: ctx.members[bo].id, start_date: "2026-05-01", end_date: "2026-06-10" }); // ends that day
        await repo.createHiatus({ member_id: ctx.members[cy].id, start_date: "2026-06-11" }); // not begun

        const on = async (day: string) => [...(await repo.memberIdsOnHiatus(day))].filter(mine).sort();
        expect(await on("2026-06-10")).toEqual([ctx.members[ada].id, ctx.members[bo].id].sort());
        expect(await on("2026-06-11")).toEqual([ctx.members[ada].id, ctx.members[cy].id].sort());
        expect(await on("2026-04-30")).toEqual([]);
      });
    });

    it("moves every hiatus of one member to another", async () => {
      const repo = ctx.repo();
      const hiatus = await repo.createHiatus({ member_id: ctx.members[ada].id, start_date: "2026-01-01" });
      const staying = await repo.createHiatus({ member_id: ctx.members[cy].id, start_date: "2026-02-01" });

      await repo.reassignHiatuses(ctx.members[ada].id, ctx.members[bo].id);

      expect((await repo.hiatusById(hiatus.id))?.member_id).toBe(ctx.members[bo].id);
      expect(await repo.hiatusesOf(ctx.members[ada].id)).toEqual([]);
      expect((await repo.hiatusById(staying.id))?.member_id).toBe(ctx.members[cy].id);
      await repo.reassignHiatuses(ctx.members[ada].id, ctx.members[bo].id); // nothing left to move
    });

    it("lists legacy join-date corrections", async () => {
      expect((await ctx.repo().joinDateOverrides()).filter((o) => mine(o.member_id))).toEqual([]);
      await ctx.seedJoinDate(ctx.members[bo].id, "2019-03-04T00:00:00Z");
      await ctx.seedJoinDate(ctx.members[ada].id, "2018-01-02T00:00:00Z");

      const ours = (await ctx.repo().joinDateOverrides()).filter((o) => mine(o.member_id));
      // Ids are random mixed-case text, which the database orders by its collation and JavaScript by code unit: compare as sets.
      expect(ours.map((o) => o.member_id).sort()).toEqual([ctx.members[ada].id, ctx.members[bo].id].sort());
      expect(new Date(ours.find((o) => o.member_id === ctx.members[bo].id)!.first_joined_at).toISOString()).toBe("2019-03-04T00:00:00.000Z");
      expect(Object.keys(ours[0]).sort()).toEqual(["first_joined_at", "member_id"]);
    });

    describe("who can see each profile item", () => {
      it("is community for every item until the member changes one", async () => {
        const community = { bio: "community", photo: "community", instagram: "community", facebook: "community", x: "community" };
        expect(await ctx.repo().profileVisibilitiesOf(ctx.members[ada].id)).toEqual(community);
      });

      it("sets one item at a time, keeps the others and everything else on the row, and is per member", async () => {
        const repo = ctx.repo();
        await repo.saveProfileOverride(ctx.members[ada].id, { bio: "Hello there" }, ctx.userId);

        await repo.saveProfileVisibility(ctx.members[ada].id, "bio", "private", ctx.userId);
        await repo.saveProfileVisibility(ctx.members[ada].id, "x", "public", ctx.userId);
        await repo.saveProfileVisibility(ctx.members[bo].id, "photo", "public", ctx.userId);

        expect(await repo.profileVisibilitiesOf(ctx.members[ada].id)).toEqual({ bio: "private", photo: "community", instagram: "community", facebook: "community", x: "public" });
        expect(await repo.profileVisibilitiesOf(ctx.members[bo].id)).toEqual({ bio: "community", photo: "public", instagram: "community", facebook: "community", x: "community" });
        expect(await repo.profileOverrideOf(ctx.members[ada].id)).toMatchObject({ bio: "Hello there" });

        await repo.saveProfileVisibility(ctx.members[ada].id, "bio", "community", ctx.userId);
        expect((await repo.profileVisibilitiesOf(ctx.members[ada].id)).bio).toBe("community");
      });

      it("leaves the text fields as they were (never set stays never set) when only a level is saved", async () => {
        await ctx.repo().saveProfileVisibility(ctx.members[cy].id, "instagram", "private", ctx.userId);
        expect(await ctx.repo().profileOverrideOf(ctx.members[cy].id)).toEqual({ bio: null, instagram_url: null, facebook_url: null, twitter_url: null, photo_path: null });
      });

      it("refuses a member that does not exist", async () => {
        await expect(ctx.repo().saveProfileVisibility(ctx.missingMemberId, "bio", "private", ctx.userId)).rejects.toThrow();
      });
    });

    describe("profile overrides", () => {
      it("is null until the member saves something", async () => {
        expect(await ctx.repo().profileOverrideOf(ctx.members[ada].id)).toBeNull();
        expect((await ctx.repo().profileOverrides()).filter((p) => mine(p.member_id))).toEqual([]);
      });

      it("saves some fields, keeps the others on the next save and keeps one member apart from another", async () => {
        const repo = ctx.repo();
        await repo.saveProfileOverride(ctx.members[ada].id, { bio: "Hello there", facebook_url: "https://facebook.example/ada" }, ctx.userId);
        expect(await repo.profileOverrideOf(ctx.members[ada].id)).toEqual({ bio: "Hello there", instagram_url: null, facebook_url: "https://facebook.example/ada", twitter_url: null, photo_path: null });

        await repo.saveProfileOverride(ctx.members[ada].id, { instagram_url: "https://instagram.example/ada", bio: null }, ctx.userId);
        expect(await repo.profileOverrideOf(ctx.members[ada].id)).toEqual({
          bio: null,
          instagram_url: "https://instagram.example/ada",
          facebook_url: "https://facebook.example/ada",
          twitter_url: null,
          photo_path: null,
        });

        await repo.saveProfileOverride(ctx.members[bo].id, { twitter_url: "https://x.example/bo" }, ctx.userId);
        expect(await repo.profileOverrideOf(ctx.members[bo].id)).toEqual({ bio: null, instagram_url: null, facebook_url: null, twitter_url: "https://x.example/bo", photo_path: null });
      });

      it("leaves a field out of the save when it is undefined", async () => {
        const repo = ctx.repo();
        await repo.saveProfileOverride(ctx.members[ada].id, { bio: "Kept" }, ctx.userId);
        await repo.saveProfileOverride(ctx.members[ada].id, { bio: undefined, twitter_url: "https://x.example/ada" }, ctx.userId);
        expect(await repo.profileOverrideOf(ctx.members[ada].id)).toMatchObject({ bio: "Kept", twitter_url: "https://x.example/ada" });
      });

      it("keeps a photo path of its own, saved with no signed-in user (the adoption script), apart from the text fields", async () => {
        const repo = ctx.repo();
        await repo.saveProfileOverride(ctx.members[ada].id, { bio: "Kept" }, ctx.userId);
        await repo.saveProfileOverride(ctx.members[ada].id, { photo_path: `${ctx.members[ada].id}/abc.webp` }, null);
        expect(await repo.profileOverrideOf(ctx.members[ada].id)).toMatchObject({ bio: "Kept", photo_path: `${ctx.members[ada].id}/abc.webp` });
        await repo.saveProfileOverride(ctx.members[ada].id, { photo_path: null }, null);
        expect((await repo.profileOverrideOf(ctx.members[ada].id))?.photo_path).toBeNull();
      });

      it("scans every member's overrides by member", async () => {
        const repo = ctx.repo();
        await repo.saveProfileOverride(ctx.members[bo].id, { bio: "Bo bio" }, ctx.userId);
        await repo.saveProfileOverride(ctx.members[ada].id, { bio: "Ada bio" }, ctx.userId);

        // The database orders ids by its collation, not by code point: compare the rows regardless of order.
        const byMember = <T extends { member_id: string }>(rows: T[]) => [...rows].sort((a, b) => (a.member_id < b.member_id ? -1 : 1));
        const ours = (await repo.profileOverrides()).filter((p) => mine(p.member_id));
        expect(byMember(ours)).toEqual(
          byMember([
            { member_id: ctx.members[ada].id, bio: "Ada bio", instagram_url: null, facebook_url: null, twitter_url: null, photo_path: null },
            { member_id: ctx.members[bo].id, bio: "Bo bio", instagram_url: null, facebook_url: null, twitter_url: null, photo_path: null },
          ]),
        );
      });

      it("refuses an override for a member that does not exist", async () => {
        await expect(ctx.repo().saveProfileOverride(ctx.missingMemberId, { bio: "x" }, ctx.userId)).rejects.toThrow();
      });

      describe("moving a duplicate's override to the kept member (a merge)", () => {
        const kept = () => ctx.members[ada].id;
        const dup = () => ctx.members[bo].id;

        it("gives the kept member the duplicate's fields and levels, but not its photo file, when the kept member has none", async () => {
          const repo = ctx.repo();
          await repo.saveProfileOverride(dup(), { bio: "Dup bio", photo_path: `${dup()}/p.webp` }, ctx.userId);
          await repo.saveProfileVisibility(dup(), "bio", "private", ctx.userId);

          await repo.moveProfileOverride(dup(), kept());

          expect(await repo.profileOverrideOf(kept())).toEqual({ bio: "Dup bio", instagram_url: null, facebook_url: null, twitter_url: null, photo_path: null });
          expect((await repo.profileVisibilitiesOf(kept())).bio).toBe("private");
        });

        it("keeps every value the kept member has and fills the empty fields (not the photo), each with its own visibility", async () => {
          const repo = ctx.repo();
          await repo.saveProfileOverride(kept(), { bio: "Kept bio" }, ctx.userId);
          await repo.saveProfileVisibility(kept(), "bio", "public", ctx.userId);
          await repo.saveProfileOverride(dup(), { bio: "Dup bio", instagram_url: "https://instagram.example/bo", photo_path: `${dup()}/p.webp` }, ctx.userId);
          await repo.saveProfileVisibility(dup(), "bio", "private", ctx.userId);
          await repo.saveProfileVisibility(dup(), "instagram", "private", ctx.userId);

          await repo.moveProfileOverride(dup(), kept());

          expect(await repo.profileOverrideOf(kept())).toEqual({ bio: "Kept bio", instagram_url: "https://instagram.example/bo", facebook_url: null, twitter_url: null, photo_path: null });
          expect(await repo.profileVisibilitiesOf(kept())).toEqual({ bio: "public", photo: "community", instagram: "private", facebook: "community", x: "community" });
        });

        it("changes nothing when the kept member has every field the duplicate has", async () => {
          const repo = ctx.repo();
          await repo.saveProfileOverride(kept(), { bio: "Kept bio" }, ctx.userId);
          await repo.saveProfileOverride(dup(), { bio: "Dup bio" }, ctx.userId);
          await repo.saveProfileVisibility(dup(), "bio", "private", ctx.userId);

          await repo.moveProfileOverride(dup(), kept());

          expect(await repo.profileOverrideOf(kept())).toMatchObject({ bio: "Kept bio" });
          expect((await repo.profileVisibilitiesOf(kept())).bio).toBe("community");
        });

        it("does nothing when the duplicate has no row", async () => {
          const repo = ctx.repo();
          await repo.saveProfileOverride(kept(), { bio: "Kept bio" }, ctx.userId);
          await repo.moveProfileOverride(dup(), kept());
          expect(await repo.profileOverrideOf(kept())).toMatchObject({ bio: "Kept bio" });
          expect(await repo.profileOverrideOf(dup())).toBeNull();
        });
      });
    });
  });
}
