import { describe, it, expect, beforeEach } from "vitest";
import type { KajabiEmailRepository, NewKajabiEmailBroadcast, NewKajabiEmailEvent } from "@/lib/data/kajabi-emails";

export type KajabiEmailContractContext = {
  repo: () => KajabiEmailRepository;
  /** A numeric-looking string no other run has used (Kajabi ids are digits). */
  unique: (label: string) => string;
  /** Removes every broadcast and event this run wrote. */
  clear: () => Promise<void>;
};

/** Behavior every `KajabiEmailRepository` must have; run against the in-memory twin (unit) and Supabase (db). */
export function defineKajabiEmailContract(name: string, setup: () => KajabiEmailContractContext) {
  describe(`${name} (KajabiEmailRepository contract)`, () => {
    let ctx: KajabiEmailContractContext;
    beforeEach(async () => {
      ctx = setup();
      await ctx.clear();
    });

    const broadcast = (id: string, extra: Partial<NewKajabiEmailBroadcast> = {}): NewKajabiEmailBroadcast => ({
      kajabi_id: id,
      status: "sent",
      subject: "Hello from the example team",
      sent_at: "2097-02-01T10:00:00Z",
      content_hash: "h1",
      ...extra,
    });
    const event = (id: string, email: string, type: string, extra: Partial<NewKajabiEmailEvent> = {}): NewKajabiEmailEvent => ({
      broadcast_kajabi_id: id,
      email,
      event_type: type,
      occurred_at: "2097-02-01T10:05:00Z",
      content_hash: "e1",
      ...extra,
    });

    it("saves a broadcast, reports its hash, replaces it on a second save and restores one marked deleted", async () => {
      const id = ctx.unique("bc");
      await ctx.repo().saveBroadcasts([broadcast(id)]);
      expect((await ctx.repo().broadcastStates([id, "nope"])).get(id)).toEqual({ content_hash: "h1", deleted_at: null });

      await ctx.repo().saveBroadcasts([broadcast(id, { content_hash: "h2", subject: "Changed" })]);
      expect((await ctx.repo().summaries([id]))[0]).toMatchObject({ kajabi_id: id, subject: "Changed", sent_at: expect.any(String) });
      expect((await ctx.repo().broadcastStates([id])).get(id)?.content_hash).toBe("h2");

      const others = (await ctx.repo().liveBroadcastIds()).filter((x) => x !== id);
      expect(await ctx.repo().softDeleteBroadcastsExcept(others, "2097-03-01T00:00:00Z")).toBe(1);
      expect((await ctx.repo().broadcastStates([id])).get(id)?.deleted_at).not.toBeNull();
      expect(await ctx.repo().liveBroadcastIds()).not.toContain(id);

      await ctx.repo().saveBroadcasts([broadcast(id, { content_hash: "h2" })]);
      expect((await ctx.repo().broadcastStates([id])).get(id)?.deleted_at).toBeNull();
      expect(await ctx.repo().liveBroadcastIds()).toContain(id);
    });

    it("keeps broadcasts it is told to keep when marking the rest deleted", async () => {
      const [keep, drop] = [ctx.unique("keep"), ctx.unique("drop")];
      await ctx.repo().saveBroadcasts([broadcast(keep), broadcast(drop)]);
      const all = await ctx.repo().liveBroadcastIds();
      await ctx.repo().softDeleteBroadcastsExcept(all.filter((x) => x !== drop), "2097-03-01T00:00:00Z");
      const live = await ctx.repo().liveBroadcastIds();
      expect(live).toContain(keep);
      expect(live).not.toContain(drop);
    });

    it("serves live bodies for the layout report", async () => {
      const id = ctx.unique("body");
      await ctx.repo().saveBroadcasts([broadcast(id, { body_html: "<p>Hi</p>" })]);
      expect((await ctx.repo().liveBodies()).find((b) => b.kajabi_id === id)).toMatchObject({ body_html: "<p>Hi</p>" });
    });

    it("stores events by their key, replaces one on a second save, and lists the live ones oldest first", async () => {
      const id = ctx.unique("ev");
      await ctx.repo().saveEvents([
        event(id, "ada@example.com", "opened", { occurred_at: "2097-02-01T11:00:00Z" }),
        event(id, "ada@example.com", "sent", { occurred_at: "2097-02-01T10:00:00Z" }),
        event(id, "ada@example.com", "clicked", { link: "https://example.com/a", occurred_at: "2097-02-01T12:00:00Z", click_count: 2 }),
        event(id, "ada@example.com", "clicked", { link: "https://example.com/b", occurred_at: "2097-02-01T12:30:00Z" }),
      ]);
      await ctx.repo().saveEvents([event(id, "ada@example.com", "opened", { occurred_at: "2097-02-01T11:30:00Z", content_hash: "e2", time_approximate: true })]);

      const live = await ctx.repo().liveEvents([id, "nope"]);
      expect(live.map((e) => e.event_type)).toEqual(["sent", "opened", "clicked", "clicked"]);
      expect(live[1]).toMatchObject({ content_hash: "e2", time_approximate: true });
      expect(live[2]).toMatchObject({ link: "https://example.com/a", click_count: 2 });
      expect(await ctx.repo().eventStates(id)).toHaveLength(4);
    });

    it("marks events deleted by key, leaves the others, and restores one that comes back", async () => {
      const id = ctx.unique("del");
      await ctx.repo().saveEvents([
        event(id, "ada@example.com", "sent"),
        event(id, "ada@example.com", "opened"),
        event(id, "bo@example.com", "opened"),
        event(id, "ada@example.com", "clicked", { link: "https://example.com/a" }),
        event(id, "ada@example.com", "clicked", { link: "https://example.com/b" }),
      ]);
      await ctx.repo().softDeleteEvents(
        [
          { broadcast_kajabi_id: id, email: "ada@example.com", event_type: "opened", link: "" },
          { broadcast_kajabi_id: id, email: "ada@example.com", event_type: "clicked", link: "https://example.com/a" },
        ],
        "2097-03-01T00:00:00Z",
      );
      const live = await ctx.repo().liveEvents([id]);
      expect(live.map((e) => `${e.email}:${e.event_type}:${e.link}`).sort()).toEqual([
        "ada@example.com:clicked:https://example.com/b",
        "ada@example.com:sent:",
        "bo@example.com:opened:",
      ]);
      const states = await ctx.repo().eventStates(id);
      expect(states).toHaveLength(5);
      expect(states.filter((s) => s.deleted_at !== null)).toHaveLength(2);

      await ctx.repo().saveEvents([event(id, "ada@example.com", "opened")]);
      expect((await ctx.repo().liveEvents([id])).some((e) => e.email === "ada@example.com" && e.event_type === "opened")).toBe(true);
      await ctx.repo().softDeleteEvents([], "2097-03-01T00:00:00Z");
    });

    it("pages past 1000 events of one broadcast", async () => {
      const id = ctx.unique("many");
      await ctx.repo().saveEvents(Array.from({ length: 1100 }, (_, i) => event(id, `member${i}@example.com`, "sent")));
      expect(await ctx.repo().liveEvents([id])).toHaveLength(1100);
      expect(await ctx.repo().eventStates(id)).toHaveLength(1100);
    });
  });
}
