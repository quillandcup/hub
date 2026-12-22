import { beforeEach, describe, expect, it } from "vitest";
import type { BroadcastInput, BroadcastRepository } from "@/lib/data/broadcasts";

export type BroadcastContractContext = {
  repo: () => BroadcastRepository;
  /** A staff user that exists (the foreign key into the accounts). */
  userId: string;
  /** A string no other run used. */
  unique: (label: string) => string;
  /** Adds members with these statuses, addresses and Kajabi consent, and answers their ids in the same order. */
  seedMembers: (members: { status: string; email: string | null; kajabiSubscribed: boolean | null }[]) => Promise<string[]>;
};

const input = (subject: string): BroadcastInput => ({
  subject,
  preheader: "A line for the inbox list",
  content: { type: "doc", content: [{ type: "paragraph" }] },
  html: "<p>Hello</p>",
  text: "Hello",
});

/** Behavior every `BroadcastRepository` must have; run against the in-memory twin (unit) and Supabase (db). */
export function defineBroadcastContract(name: string, setup: () => BroadcastContractContext) {
  describe(`${name} (BroadcastRepository contract)`, () => {
    let ctx: BroadcastContractContext;
    beforeEach(() => {
      ctx = setup();
    });

    it("saves a draft and reads it back, with nothing sent yet", async () => {
      const subject = ctx.unique("Come back");
      const saved = await ctx.repo().create(input(subject), ctx.userId);
      expect(saved.id).toMatch(/^bcast_/);
      expect(await ctx.repo().byId(saved.id)).toMatchObject({ subject, preheader: "A line for the inbox list", html: "<p>Hello</p>", text: "Hello", sentCount: 0, lastSentAt: null });
      expect(await ctx.repo().byId("bcast_doesnotexist")).toBeNull();
    });

    it("replaces the written parts of a draft, and says when there is no such draft", async () => {
      const saved = await ctx.repo().create(input(ctx.unique("First")), ctx.userId);
      const edited = await ctx.repo().update(saved.id, { ...input(ctx.unique("Second")), html: "<p>Changed</p>", text: "Changed" });
      expect(edited).toMatchObject({ id: saved.id, html: "<p>Changed</p>", text: "Changed" });
      expect(await ctx.repo().update("bcast_doesnotexist", input("x"))).toBeNull();
    });

    it("lists drafts most recently changed first, without their bodies", async () => {
      const first = await ctx.repo().create(input(ctx.unique("Older")), ctx.userId);
      const second = await ctx.repo().create(input(ctx.unique("Newer")), ctx.userId);
      await ctx.repo().update(first.id, input(ctx.unique("Older, edited")));
      const list = await ctx.repo().list();
      const ids = list.map((b) => b.id);
      expect(ids.indexOf(first.id)).toBeGreaterThanOrEqual(0);
      expect(ids.indexOf(first.id)).toBeLessThan(ids.indexOf(second.id));
      expect(Object.keys(list[0]).sort()).toEqual(["id", "lastSentAt", "sentCount", "subject", "updatedAt"]);
    });

    it("adds each real run to the count and notes when the last one was", async () => {
      const saved = await ctx.repo().create(input(ctx.unique("Run")), ctx.userId);
      await ctx.repo().recordRun(saved.id, 40, ctx.userId, new Date("2026-12-28T15:00:00Z"));
      await ctx.repo().recordRun(saved.id, 2, ctx.userId, new Date("2026-12-29T15:00:00Z"));
      const read = await ctx.repo().byId(saved.id);
      expect(read?.sentCount).toBe(42);
      expect(new Date(read!.lastSentAt!).toISOString()).toBe("2026-12-29T15:00:00.000Z");
    });

    it("reads only former members with an address, with what Kajabi says about consent", async () => {
      const [yes, no, unknown, noAddress, active] = await ctx.seedMembers([
        { status: "cancelled", email: `${ctx.unique("yes")}@example.com`, kajabiSubscribed: true },
        { status: "cancelled", email: `${ctx.unique("no")}@example.com`, kajabiSubscribed: false },
        { status: "cancelled", email: `${ctx.unique("unknown")}@example.com`, kajabiSubscribed: null },
        { status: "cancelled", email: null, kajabiSubscribed: true },
        { status: "active", email: `${ctx.unique("active")}@example.com`, kajabiSubscribed: true },
      ]);
      const byId = new Map((await ctx.repo().formerMembers()).map((m) => [m.id, m]));
      expect(byId.get(yes)?.kajabiSubscribed).toBe(true);
      expect(byId.get(no)?.kajabiSubscribed).toBe(false);
      expect(byId.get(unknown)?.kajabiSubscribed).toBeNull();
      expect(byId.has(noAddress)).toBe(false);
      expect(byId.has(active)).toBe(false);
    });
  });
}
