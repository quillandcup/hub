import { describe, it, expect, beforeEach } from "vitest";
import type { EventPhotoRow, EventRepository } from "@/lib/data/events";

export type SeedEvent = { key: string; title: string; startsAt: string; calendarEventId?: string; deletedAt?: string };

/** A prickle for an event to stand on. A null title falls back to the name of the event-only prickle type, "Event". */
export type SeedPrickle = { title: string | null; startTime: string; endTime: string; location?: string; guestSpeaker?: string; calendarEventId?: string };

export type EventContractContext = {
  repo: () => EventRepository;
  /** Replaces the events this context created with these; returns each one's id by its key. */
  seed: (events: SeedEvent[]) => Promise<Record<string, string>>;
  // --- admin events ---
  /** Makes an id an event can follow (a calendar event). */
  calendarEvent: () => Promise<string>;
  /** Makes a prickle of the event-only type, returning its id (the event the test creates stands on it). */
  prickle: (p: SeedPrickle) => Promise<string>;
  /** Makes a member, returning the id. */
  member: (m: { name: string; displayName: string | null; email: string }) => Promise<string>;
  attend: (eventId: string, memberId: string, createdAt: string) => Promise<void>;
  photo: (eventId: string, p: { path: string; takenAt: string | null; createdAt: string; hidden?: boolean }) => Promise<string>;
  /** Cleans up an event the test created through the repository. */
  track: (eventId: string) => void;
};

/** Behavior every `EventRepository` must have; run against the in-memory twin (unit) and Supabase (db). */
export function defineEventContract(name: string, setup: () => EventContractContext) {
  describe(`${name} (EventRepository contract)`, () => {
    let ctx: EventContractContext;
    beforeEach(() => {
      ctx = setup();
    });

    it("lists events for a picker, newest first", async () => {
      const ids = await ctx.seed([
        { key: "old", title: "Spring Retreat", startsAt: "2097-03-01T09:00:00Z" },
        { key: "new", title: "Autumn Retreat", startsAt: "2097-09-01T09:00:00Z" },
        { key: "mid", title: "Summer Workshop", startsAt: "2097-06-01T09:00:00Z" },
      ]);

      const ours = (await ctx.repo().choices()).filter((e) => Object.values(ids).includes(e.id));

      expect(ours.map((e) => [e.title, e.starts_at.slice(0, 10)])).toEqual([
        ["Autumn Retreat", "2097-09-01"],
        ["Summer Workshop", "2097-06-01"],
        ["Spring Retreat", "2097-03-01"],
      ]);
    });

    // --- photos ---
    describe("photos", () => {
      const missingId = "00000000-0000-4000-8000-000000000001";
      const seedTwo = async () => {
        const ids = await ctx.seed([
          { key: "a", title: "Photo Retreat", startsAt: "2097-03-01T09:00:00Z" },
          { key: "b", title: "Other Retreat", startsAt: "2097-04-01T09:00:00Z" },
        ]);
        return { a: ids.a, b: ids.b };
      };

      it("lists the imported media item ids of one event, hidden photos included", async () => {
        const { a, b } = await seedTwo();
        const repo = ctx.repo();
        await repo.addPhoto({ event_id: a, storage_path: `${a}/m1.jpg`, google_media_item_id: "m1" });
        const hidden = await repo.addPhoto({ event_id: a, storage_path: `${a}/m2.jpg`, google_media_item_id: "m2" });
        await repo.addPhoto({ event_id: b, storage_path: `${b}/m3.jpg`, google_media_item_id: "m3" });
        await repo.setPhotoHidden(a, hidden.id, true);

        expect([...(await repo.importedPhotoIds(a))].sort()).toEqual(["m1", "m2"]);
        expect([...(await repo.importedPhotoIds(b))]).toEqual(["m3"]);
      });

      it("stores the photo's details and refuses the same media item twice for one event", async () => {
        const { a, b } = await seedTwo();
        const repo = ctx.repo();
        const photo = await repo.addPhoto({
          event_id: a,
          storage_path: `${a}/p.jpg`,
          google_media_item_id: "m1",
          width: 800,
          height: 600,
          mime_type: "image/jpeg",
          taken_at: "2097-03-01T10:00:00+00:00",
        });

        expect(photo).toMatchObject({ event_id: a, storage_path: `${a}/p.jpg`, google_media_item_id: "m1", width: 800, height: 600, mime_type: "image/jpeg", hidden_at: null });
        await expect(repo.addPhoto({ event_id: a, storage_path: `${a}/again.jpg`, google_media_item_id: "m1" })).rejects.toThrow();
        await expect(repo.addPhoto({ event_id: b, storage_path: `${b}/m1.jpg`, google_media_item_id: "m1" })).resolves.toMatchObject({ event_id: b });
      });

      it("hides and unhides a photo of its own event only", async () => {
        const { a, b } = await seedTwo();
        const repo = ctx.repo();
        const photo = await repo.addPhoto({ event_id: a, storage_path: `${a}/m1.jpg`, google_media_item_id: "m1" });

        expect((await repo.setPhotoHidden(a, photo.id, true))?.hidden_at).toBeTruthy();
        expect((await repo.photoFile(a, photo.id))?.hidden_at).toBeTruthy();
        expect((await repo.setPhotoHidden(a, photo.id, false))?.hidden_at).toBeNull();
        expect(await repo.setPhotoHidden(b, photo.id, true)).toBeNull();
        expect((await repo.photoFile(a, photo.id))?.hidden_at).toBeNull();
      });

      it("gives the image proxy a photo's file and type, and nothing for another event's or a missing one", async () => {
        const { a, b } = await seedTwo();
        const repo = ctx.repo();
        const photo = await repo.addPhoto({ event_id: a, storage_path: `${a}/m1.png`, google_media_item_id: "m1", mime_type: "image/png" });

        expect(await repo.photoFile(a, photo.id)).toEqual({ storage_path: `${a}/m1.png`, mime_type: "image/png", hidden_at: null });
        expect(await repo.photoFile(b, photo.id)).toBeNull();
        expect(await repo.photoFile(a, missingId)).toBeNull();
        expect(await repo.setPhotoHidden(a, missingId, true)).toBeNull();
      });
    });

    describe("admin events", () => {
      const NONE = "00000000-0000-4000-8000-000000000000";
      const fields = async (p: Partial<SeedPrickle> = {}, extra: object = {}) => ({
        slug: `contract-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        event_type: "other",
        prickle_id: await ctx.prickle({ title: "Open House", startTime: "2097-05-01T09:00:00Z", endTime: "2097-05-01T10:00:00Z", ...p }),
        ...extra,
      });

      it("creates, reads, updates and deletes an event", async () => {
        const repo = ctx.repo();
        const made = await repo.create(await fields({ location: "Lakehouse", guestSpeaker: "Ada Example" }));
        ctx.track(made.id);
        expect(made).toMatchObject({ title: "Open House", location: "Lakehouse", speakers: "Ada Example", starts_at: "2097-05-01", ends_at: "2097-05-01" });

        expect(await repo.byId(made.id)).toMatchObject({ id: made.id, title: "Open House" });
        expect(await repo.byId(NONE)).toBeNull();
        expect((await repo.byIds([made.id, NONE])).map((e) => e.id)).toEqual([made.id]);
        expect(await repo.byIds([])).toEqual([]);
        expect(await repo.bySlug(made.slug)).toMatchObject({ id: made.id, title: "Open House" });
        expect(await repo.bySlug("no-such-slug")).toBeNull();

        const updated = await repo.edit(made.id, { focus: "Craft", automatic: true });
        expect(updated).toMatchObject({ id: made.id, title: "Open House", focus: "Craft", automatic: true });
        await expect(repo.edit(NONE, { focus: "Nope" })).rejects.toThrow();

        await repo.remove(made.id);
        expect(await repo.byId(made.id)).toBeNull();
      });

      it("throws when the database refuses a write", async () => {
        await expect(ctx.repo().create({ focus: "No slug, no prickle" } as never)).rejects.toThrow();
      });

      it("hides and shows an event", async () => {
        const repo = ctx.repo();
        const made = await repo.create(await fields());
        ctx.track(made.id);

        const hidden = await repo.setDeletedAt(made.id, "2097-01-01T00:00:00Z");
        expect(hidden?.deleted_at?.slice(0, 10)).toBe("2097-01-01");
        expect((await repo.setDeletedAt(made.id, null))?.deleted_at).toBeNull();
        expect(await repo.setDeletedAt(NONE, null)).toBeNull();
      });

      it("refuses a second event on the same prickle, or an event on no prickle", async () => {
        const repo = ctx.repo();
        const first = await fields();
        const made = await repo.create(first);
        ctx.track(made.id);

        await expect(repo.create({ ...(await fields()), prickle_id: first.prickle_id })).rejects.toThrow();
        await expect(repo.create({ slug: "no-prickle", event_type: "other" } as never)).rejects.toThrow();
      });

      it("reads the schedule from the prickle: the title falls back to the type's name, and the days are Eastern", async () => {
        const repo = ctx.repo();
        const untitled = await repo.create(await fields({ title: null }));
        // 03:30Z on the 2nd is 23:30 on the 1st in Eastern time (daylight saving).
        const lateNight = await repo.create(await fields({ title: "Late", startTime: "2097-07-02T03:30:00Z", endTime: "2097-07-02T05:00:00Z" }));
        // Ends exactly at Eastern midnight: the event ends the day before.
        const midnight = await repo.create(await fields({ title: "Midnight", startTime: "2097-07-03T20:00:00Z", endTime: "2097-07-04T04:00:00Z" }));
        // 2097-03-10 is the second Sunday of March: a 23-hour Eastern day. Ends at the next midnight.
        const springForward = await repo.create(await fields({ title: "Spring", startTime: "2097-03-10T05:00:00Z", endTime: "2097-03-11T04:00:00Z" }));
        for (const e of [untitled, lateNight, midnight, springForward]) ctx.track(e.id);

        expect(untitled.title).toBe("Event");
        expect([lateNight.starts_at, lateNight.ends_at]).toEqual(["2097-07-01", "2097-07-02"]);
        expect([midnight.starts_at, midnight.ends_at]).toEqual(["2097-07-03", "2097-07-03"]);
        expect([springForward.starts_at, springForward.ends_at]).toEqual(["2097-03-10", "2097-03-10"]);
      });

      it("finds the event standing on a prickle", async () => {
        const repo = ctx.repo();
        const made = await repo.create(await fields());
        ctx.track(made.id);

        expect(await repo.byPrickleId(made.prickle_id)).toMatchObject({ id: made.id, title: "Open House" });
        expect(await repo.byPrickleId("prkl_AAAAAAAAAAA1")).toBeNull();
      });

      it("lists events newest first with the count of photos that are not hidden", async () => {
        const ids = await ctx.seed([
          { key: "old", title: "Older", startsAt: "2097-03-01T09:00:00Z" },
          { key: "new", title: "Newer", startsAt: "2097-09-01T09:00:00Z" },
        ]);
        await ctx.photo(ids.new, { path: "a.jpg", takenAt: null, createdAt: "2097-01-01T00:00:00Z" });
        await ctx.photo(ids.new, { path: "b.jpg", takenAt: null, createdAt: "2097-01-02T00:00:00Z" });
        await ctx.photo(ids.new, { path: "c.jpg", takenAt: null, createdAt: "2097-01-03T00:00:00Z", hidden: true });

        const ours = (await ctx.repo().listWithPhotoCounts()).filter((e) => Object.values(ids).includes(e.id));

        expect(ours.map((e) => [e.title, e.photo_count])).toEqual([
          ["Newer", 2],
          ["Older", 0],
        ]);
        expect(ours[0]).not.toHaveProperty("event_photos");
      });

      it("lists an event's photos oldest first with undated ones last, and their storage paths", async () => {
        const ids = await ctx.seed([{ key: "e", title: "With photos", startsAt: "2097-03-01T09:00:00Z" }]);
        await ctx.photo(ids.e, { path: "undated.jpg", takenAt: null, createdAt: "2097-01-01T00:00:00Z" });
        await ctx.photo(ids.e, { path: "late.jpg", takenAt: "2097-03-01T12:00:00Z", createdAt: "2097-01-02T00:00:00Z" });
        await ctx.photo(ids.e, { path: "early.jpg", takenAt: "2097-03-01T10:00:00Z", createdAt: "2097-01-03T00:00:00Z" });

        const photos = await ctx.repo().allPhotosOf(ids.e);

        expect(photos.map((p) => p.storage_path)).toEqual(["early.jpg", "late.jpg", "undated.jpg"]);
        expect((await ctx.repo().photoPaths(ids.e)).sort()).toEqual(["early.jpg", "late.jpg", "undated.jpg"]);
        expect(await ctx.repo().allPhotosOf(NONE)).toEqual([]);
        expect(await ctx.repo().photoPaths(NONE)).toEqual([]);
      });

      it("lists attendees in the order they were added, with the member's names", async () => {
        const ids = await ctx.seed([{ key: "e", title: "With guests", startsAt: "2097-03-01T09:00:00Z" }]);
        const ada = await ctx.member({ name: "Ada Example", displayName: "Ada E", email: "ada@example.com" });
        const bo = await ctx.member({ name: "Bo Example", displayName: null, email: "bo@example.com" });
        await ctx.attend(ids.e, bo, "2097-01-02T00:00:00Z");
        await ctx.attend(ids.e, ada, "2097-01-01T00:00:00Z");

        const attendees = await ctx.repo().attendeesOf(ids.e);

        expect(attendees.map((a) => [a.member_id, a.member])).toEqual([
          [ada, { name: "Ada Example", display_name: "Ada E", email: expect.stringMatching(/ada@example\.com$/) }],
          [bo, { name: "Bo Example", display_name: null, email: expect.stringMatching(/bo@example\.com$/) }],
        ]);
      });

      it("records how an attendee got in, changing only the fields given", async () => {
        const ids = await ctx.seed([{ key: "e", title: "Comped guests", startsAt: "2097-03-01T09:00:00Z" }]);
        const ada = await ctx.member({ name: "Ada Example", displayName: null, email: "ada@example.com" });
        const bo = await ctx.member({ name: "Bo Example", displayName: null, email: "bo@example.com" });
        await ctx.attend(ids.e, ada, "2097-01-01T00:00:00Z");
        await ctx.attend(ids.e, bo, "2097-01-02T00:00:00Z");
        const ticketOf = async (memberId: string) => {
          const a = (await ctx.repo().attendeesOf(ids.e)).find((x) => x.member_id === memberId)!;
          return [a.ticket_source, a.ticket_note];
        };

        expect(await ticketOf(ada)).toEqual([null, null]);
        expect(await ctx.repo().setAttendeeTicket(ids.e, ada, { source: "comped", note: "covered by staff" })).toBe("set");
        expect(await ticketOf(ada)).toEqual(["comped", "covered by staff"]);
        expect(await ticketOf(bo)).toEqual([null, null]);

        expect(await ctx.repo().setAttendeeTicket(ids.e, ada, { source: "gifted" })).toBe("giver_required");
        expect(await ticketOf(ada)).toEqual(["comped", "covered by staff"]);

        await ctx.repo().setAttendeeTicket(ids.e, ada, { source: null, note: null });
        expect(await ticketOf(ada)).toEqual([null, null]);
      });

      it("moves a member's event attendances to another member, keeping the ticket, and skips events the target attends", async () => {
        const ids = await ctx.seed([
          { key: "a", title: "Retreat A", startsAt: "2097-03-01T09:00:00Z" },
          { key: "b", title: "Retreat B", startsAt: "2097-04-01T09:00:00Z" },
          { key: "c", title: "Retreat C", startsAt: "2097-05-01T09:00:00Z" },
        ]);
        const dup = await ctx.member({ name: "Ada Example", displayName: null, email: "ada@example.com" });
        const keep = await ctx.member({ name: "Ada E", displayName: null, email: "ada.new@example.com" });
        await ctx.attend(ids.a, dup, "2097-01-01T00:00:00Z");
        await ctx.attend(ids.b, dup, "2097-01-01T00:00:00Z");
        await ctx.attend(ids.b, keep, "2097-01-02T00:00:00Z");
        await ctx.repo().setAttendeeTicket(ids.a, dup, { source: "comped", note: "covered by staff" });

        expect(await ctx.repo().moveAttendances(dup, keep)).toBe(1);

        const ofKeep = async (eventId: string) => (await ctx.repo().attendeesOf(eventId)).filter((a) => a.member_id === keep).map((a) => [a.ticket_source, a.ticket_note]);
        expect(await ofKeep(ids.a)).toEqual([["comped", "covered by staff"]]);
        expect(await ofKeep(ids.b)).toEqual([[null, null]]);
        expect((await ctx.repo().attendeesOf(ids.a)).some((a) => a.member_id === dup)).toBe(false);
        // The one the target already attended stays with the source (it goes when the source is deleted).
        expect((await ctx.repo().attendeesOf(ids.b)).filter((a) => a.member_id === dup)).toHaveLength(1);
        expect(await ctx.repo().moveAttendances(dup, keep)).toBe(0);
      });

      it("records who gave a gifted ticket, clears it with the source, and refuses a self-gift or a giver without a gift", async () => {
        const ids = await ctx.seed([{ key: "e", title: "Gifted guests", startsAt: "2097-03-01T09:00:00Z" }]);
        const ada = await ctx.member({ name: "Ada Example", displayName: "Ada E", email: "ada@example.com" });
        const bo = await ctx.member({ name: "Bo Example", displayName: null, email: "bo@example.com" });
        await ctx.attend(ids.e, bo, "2097-01-01T00:00:00Z");
        const giverOf = async () => (await ctx.repo().attendeesOf(ids.e)).find((x) => x.member_id === bo)!.ticket_giver;

        expect(await giverOf()).toBeNull();
        expect(await ctx.repo().setAttendeeTicket(ids.e, bo, { giverId: ada })).toBe("not_gifted");
        expect(await ctx.repo().setAttendeeTicket(ids.e, bo, { source: "gifted", giverId: bo })).toBe("self_gift");
        expect(await giverOf()).toBeNull();
        expect(await ctx.repo().setAttendeeTicket(ids.e, bo, { source: "gifted", giverId: NONE })).toBe("unknown_giver");
        expect(await ctx.repo().setAttendeeTicket(ids.e, bo, { source: "gifted", giverId: ada })).toBe("set");
        expect(await giverOf()).toEqual({ id: ada, name: "Ada Example", display_name: "Ada E" });

        // A note change leaves the giver alone; a source other than gifted clears it.
        await ctx.repo().setAttendeeTicket(ids.e, bo, { note: "thank you" });
        expect((await giverOf())?.id).toBe(ada);
        // A gifted ticket always has a giver: clearing it while gifted, or going gifted without one, is refused.
        expect(await ctx.repo().setAttendeeTicket(ids.e, bo, { giverId: null })).toBe("giver_required");
        expect((await giverOf())?.id).toBe(ada);
        expect(await ctx.repo().setAttendeeTicket(ids.e, bo, { source: null, giverId: null })).toBe("set");
        expect(await giverOf()).toBeNull();
        expect(await ctx.repo().setAttendeeTicket(ids.e, bo, { source: "gifted" })).toBe("giver_required");
        expect(await ctx.repo().setAttendeeTicket(ids.e, bo, { source: "gifted", giverId: ada })).toBe("set");
        expect(await ctx.repo().setAttendeeTicket(ids.e, bo, { source: "gifted", note: "again" })).toBe("set");
        await ctx.repo().setAttendeeTicket(ids.e, bo, { giverId: ada });
        await ctx.repo().setAttendeeTicket(ids.e, bo, { source: "comped" });
        expect(await giverOf()).toBeNull();
      });

      it("clears a comped or gifted source (and giver) kept on the attendee row, and leaves a transferred or empty one alone", async () => {
        const ids = await ctx.seed([
          { key: "e", title: "Legacy tickets", startsAt: "2097-03-01T09:00:00Z" },
          { key: "from", title: "Origin", startsAt: "2097-02-01T09:00:00Z" },
        ]);
        const ada = await ctx.member({ name: "Ada Example", displayName: null, email: "ada@example.com" });
        const bo = await ctx.member({ name: "Bo Example", displayName: null, email: "bo@example.com" });
        const cy = await ctx.member({ name: "Cy Example", displayName: null, email: "cy@example.com" });
        const dee = await ctx.member({ name: "Dee Example", displayName: null, email: "dee@example.com" });
        for (const m of [ada, bo, cy]) await ctx.attend(ids.e, m, "2097-01-01T00:00:00Z");
        await ctx.repo().setAttendeeTicket(ids.e, ada, { source: "gifted", giverId: dee });
        await ctx.repo().setAttendeeTicket(ids.e, bo, { source: "transferred", fromEventId: ids.from });
        const source = async (m: string) => (await ctx.repo().attendeesOf(ids.e)).find((a) => a.member_id === m)!;

        expect(await ctx.repo().clearLegacySponsoredTicket(ids.e, ada)).toBe(true);
        expect(await source(ada)).toMatchObject({ ticket_source: null, ticket_giver: null });
        expect(await ctx.repo().clearLegacySponsoredTicket(ids.e, ada)).toBe(false);
        expect(await ctx.repo().clearLegacySponsoredTicket(ids.e, bo)).toBe(false);
        expect((await source(bo)).ticket_source).toBe("transferred");
        expect(await ctx.repo().clearLegacySponsoredTicket(ids.e, cy)).toBe(false);
        expect(await ctx.repo().clearLegacySponsoredTicket(ids.e, dee)).toBe(false);
      });

      it("moves the gifted-by link from one member to another, never leaving a member their own giver", async () => {
        const ids = await ctx.seed([{ key: "e", title: "Merge guests", startsAt: "2097-03-01T09:00:00Z" }]);
        const dup = await ctx.member({ name: "Ada Example", displayName: null, email: "ada@example.com" });
        const keep = await ctx.member({ name: "Ada E", displayName: null, email: "ada.new@example.com" });
        const bo = await ctx.member({ name: "Bo Example", displayName: null, email: "bo@example.com" });
        await ctx.attend(ids.e, bo, "2097-01-01T00:00:00Z");
        await ctx.attend(ids.e, keep, "2097-01-02T00:00:00Z");
        await ctx.repo().setAttendeeTicket(ids.e, bo, { source: "gifted", giverId: dup });
        await ctx.repo().setAttendeeTicket(ids.e, keep, { source: "gifted", giverId: dup });

        expect(await ctx.repo().moveTicketGiver(dup, keep)).toBe(2);

        const attendees = await ctx.repo().attendeesOf(ids.e);
        expect(attendees.find((a) => a.member_id === bo)!.ticket_giver?.id).toBe(keep);
        expect(attendees.find((a) => a.member_id === keep)!.ticket_giver).toBeNull();
        expect(await ctx.repo().moveTicketGiver(dup, keep)).toBe(0);
      });

      it("records the event a transferred ticket came from, refuses every misuse, clears it with the source, and keeps the attendee when the origin is deleted", async () => {
        const ids = await ctx.seed([
          { key: "to", title: "Autumn retreat", startsAt: "2097-09-01T09:00:00Z" },
          { key: "from", title: "Spring retreat", startsAt: "2097-03-01T09:00:00Z" },
        ]);
        const bo = await ctx.member({ name: "Bo Example", displayName: null, email: "bo@example.com" });
        await ctx.attend(ids.to, bo, "2097-01-01T00:00:00Z");
        const row = async () => (await ctx.repo().attendeesOf(ids.to)).find((x) => x.member_id === bo)!;
        const set = (ticket: Parameters<EventRepository["setAttendeeTicket"]>[2]) => ctx.repo().setAttendeeTicket(ids.to, bo, ticket);

        // Misuse is refused and changes nothing.
        expect(await set({ fromEventId: ids.from })).toBe("not_transferred");
        expect(await set({ source: "comped", fromEventId: ids.from })).toBe("not_transferred");
        expect(await set({ source: "transferred" })).toBe("origin_required");
        expect(await set({ source: "transferred", fromEventId: ids.to })).toBe("same_event");
        expect(await set({ source: "transferred", fromEventId: NONE })).toBe("unknown_origin");
        expect(await set({ source: "transferred", fromEventId: ids.from, giverId: bo })).toBe("self_gift");
        expect(await set({ source: "transferred", fromEventId: ids.from, giverId: NONE })).toBe("not_gifted");
        expect((await row()).ticket_source).toBeNull();

        expect(await set({ source: "transferred", fromEventId: ids.from })).toBe("set");
        expect((await row()).ticket_source).toBe("transferred");
        expect((await row()).ticket_from_event).toEqual({ id: ids.from, title: "Spring retreat" });

        // A note edit leaves the origin alone; clearing it while transferred is refused.
        expect(await set({ note: "moved over" })).toBe("set");
        expect((await row()).ticket_from_event?.id).toBe(ids.from);
        expect(await set({ fromEventId: null })).toBe("origin_required");
        expect((await row()).ticket_from_event?.id).toBe(ids.from);

        // The origin side reads it back, for that member only.
        expect(await ctx.repo().ticketsMovedAwayFrom(ids.from)).toEqual([{ member_id: bo, event_id: ids.to, event_title: "Autumn retreat" }]);
        expect(await ctx.repo().ticketsMovedAwayFrom(ids.to)).toEqual([]);

        // Another source clears the origin; so does going back to nothing.
        expect(await set({ source: "comped" })).toBe("set");
        expect((await row()).ticket_from_event).toBeNull();
        expect(await ctx.repo().ticketsMovedAwayFrom(ids.from)).toEqual([]);

        // Deleting the origin event keeps the attendee and clears the link.
        expect(await set({ source: "transferred", fromEventId: ids.from })).toBe("set");
        await ctx.repo().remove(ids.from);
        expect((await row()).ticket_source).toBe("transferred");
        expect((await row()).ticket_from_event).toBeNull();
        // A note edit on the orphaned row still saves, and a source change or an origin is held to the rule again.
        expect(await set({ note: "origin deleted" })).toBe("set");
        expect(await set({ source: "transferred" })).toBe("origin_required");
      });

      it("marks a buyer as not attending, replaces the mark, refuses an attendee and an 'other' without a note, and undoes it", async () => {
        const ids = await ctx.seed([{ key: "e", title: "Deposit retreat", startsAt: "2097-03-01T09:00:00Z" }]);
        const ada = await ctx.member({ name: "Ada Example", displayName: null, email: "ada@example.com" });
        const bo = await ctx.member({ name: "Bo Example", displayName: null, email: "bo@example.com" });
        await ctx.attend(ids.e, bo, "2097-01-01T00:00:00Z");

        expect(await ctx.repo().notAttendingOf(ids.e)).toEqual([]);
        expect(await ctx.repo().markNotAttending(ids.e, ada, "other", null, null)).toBe("invalid_note");
        expect(await ctx.repo().markNotAttending(ids.e, ada, "other", "   ", null)).toBe("invalid_note");
        expect(await ctx.repo().markNotAttending(ids.e, bo, "forfeited", null, null)).toBe("already_attendee");
        expect(await ctx.repo().notAttendingOf(ids.e)).toEqual([]);

        expect(await ctx.repo().markNotAttending(ids.e, ada, "forfeited", null, null)).toBe("set");
        expect((await ctx.repo().notAttendingOf(ids.e)).map((m) => [m.member_id, m.reason, m.note])).toEqual([[ada, "forfeited", null]]);

        // Marking again replaces the reason and note instead of adding a second row.
        expect(await ctx.repo().markNotAttending(ids.e, ada, "other", "  moved to the autumn retreat ", null)).toBe("set");
        expect((await ctx.repo().notAttendingOf(ids.e)).map((m) => [m.member_id, m.reason, m.note])).toEqual([[ada, "other", "moved to the autumn retreat"]]);

        expect(await ctx.repo().unmarkNotAttending(ids.e, ada)).toBe(true);
        expect(await ctx.repo().unmarkNotAttending(ids.e, ada)).toBe(false);
        expect(await ctx.repo().notAttendingOf(ids.e)).toEqual([]);
      });

      it("reads how members got in and who was marked not attending, for every event or for some members", async () => {
        const ids = await ctx.seed([
          { key: "a", title: "Records retreat", startsAt: "2097-03-01T09:00:00Z" },
          { key: "b", title: "Records autumn", startsAt: "2097-09-01T09:00:00Z" },
        ]);
        const ada = await ctx.member({ name: "Ada Example", displayName: null, email: "ada@example.com" });
        const bo = await ctx.member({ name: "Bo Example", displayName: null, email: "bo@example.com" });
        const cy = await ctx.member({ name: "Cy Example", displayName: null, email: "cy@example.com" });
        await ctx.attend(ids.a, ada, "2097-01-01T00:00:00Z");
        await ctx.attend(ids.b, bo, "2097-01-02T00:00:00Z");
        expect(await ctx.repo().setAttendeeTicket(ids.a, ada, { source: "gifted", giverId: bo })).toBe("set");
        expect(await ctx.repo().setAttendeeTicket(ids.b, bo, { source: "transferred", fromEventId: ids.a })).toBe("set");
        await ctx.repo().markNotAttending(ids.a, cy, "forfeited", null, null);

        const records = await ctx.repo().ticketRecords({ memberIds: [ada, bo, cy] });
        expect(records.map((r) => [r.event_id, r.member_id, r.ticket_source, r.ticket_giver_id, r.ticket_from_event_id]).sort()).toEqual(
          [
            [ids.a, ada, "gifted", bo, null],
            [ids.b, bo, "transferred", null, ids.a],
          ].sort()
        );
        expect((await ctx.repo().ticketRecords({ memberIds: [ada] })).map((r) => r.member_id)).toEqual([ada]);
        expect(await ctx.repo().ticketRecords({ memberIds: [] })).toEqual([]);
        expect((await ctx.repo().ticketRecords()).filter((r) => [ada, bo].includes(r.member_id))).toHaveLength(2);

        expect((await ctx.repo().notAttendingMarks({ memberIds: [ada, cy] })).map((m) => [m.event_id, m.member_id, m.reason, m.note])).toEqual([[ids.a, cy, "forfeited", null]]);
        expect(await ctx.repo().notAttendingMarks({ memberIds: [ada] })).toEqual([]);
        expect((await ctx.repo().notAttendingMarks()).some((m) => m.member_id === cy)).toBe(true);
      });

      it("moves not-attending marks to another member, keeping the target's own mark and dropping one for an event the target attends", async () => {
        const ids = await ctx.seed([
          { key: "a", title: "Moved retreat", startsAt: "2097-03-01T09:00:00Z" },
          { key: "b", title: "Both marked retreat", startsAt: "2097-04-01T09:00:00Z" },
          { key: "c", title: "Attended retreat", startsAt: "2097-05-01T09:00:00Z" },
        ]);
        const dup = await ctx.member({ name: "Ada Example", displayName: null, email: "ada@example.com" });
        const keep = await ctx.member({ name: "Ada E", displayName: null, email: "ada.new@example.com" });
        await ctx.repo().markNotAttending(ids.a, dup, "forfeited", null, null);
        await ctx.repo().markNotAttending(ids.b, dup, "forfeited", null, null);
        await ctx.repo().markNotAttending(ids.b, keep, "other", "ticket moved", null);
        await ctx.repo().markNotAttending(ids.c, dup, "forfeited", null, null);
        await ctx.attend(ids.c, keep, "2097-01-01T00:00:00Z");

        expect(await ctx.repo().moveNotAttending(dup, keep)).toBe(1);

        expect((await ctx.repo().notAttendingOf(ids.a)).map((m) => m.member_id)).toEqual([keep]);
        expect((await ctx.repo().notAttendingOf(ids.b)).map((m) => [m.member_id, m.reason])).toEqual([[keep, "other"]]);
        expect((await ctx.repo().notAttendingOf(ids.c)).map((m) => m.member_id)).toEqual([]);
        expect(await ctx.repo().moveNotAttending(dup, keep)).toBe(0);
      });

      it("says so when the member is not an attendee of the event", async () => {
        const ids = await ctx.seed([{ key: "e", title: "No guests", startsAt: "2097-03-01T09:00:00Z" }]);
        const ada = await ctx.member({ name: "Ada Example", displayName: null, email: "ada@example.com" });

        expect(await ctx.repo().setAttendeeTicket(ids.e, ada, { source: "comped" })).toBe("not_attendee");
        expect(await ctx.repo().setAttendeeTicket(NONE, ada, { source: "comped" })).toBe("not_attendee");
      });

      it("links Kajabi offers to an event, once each, and unlinks them", async () => {
        const ids = await ctx.seed([
          { key: "a", title: "Retreat A", startsAt: "2097-03-01T09:00:00Z" },
          { key: "b", title: "Retreat B", startsAt: "2097-04-01T09:00:00Z" },
        ]);

        expect(await ctx.repo().offerIdsOf(ids.a)).toEqual([]);
        expect(await ctx.repo().linkOffer(ids.a, "kaj-offer-1", null)).toEqual({ linked: true });
        expect(await ctx.repo().linkOffer(ids.a, "kaj-offer-2", null)).toEqual({ linked: true });
        // Linking it again is a no-op; an offer that sells another event is refused and names that event.
        expect(await ctx.repo().linkOffer(ids.a, "kaj-offer-1", null)).toEqual({ linked: true });
        expect(await ctx.repo().linkOffer(ids.b, "kaj-offer-1", null)).toEqual({ linked: false, eventId: ids.a, reason: "overlap" });

        expect((await ctx.repo().offerIdsOf(ids.a)).sort()).toEqual(["kaj-offer-1", "kaj-offer-2"]);
        expect(await ctx.repo().offerIdsOf(ids.b)).toEqual([]);
        const linked = (await ctx.repo().linkedOffers()).filter((l) => [ids.a, ids.b].includes(l.event_id));
        expect(linked.map((l) => [l.kajabi_offer_id, l.event_id]).sort()).toEqual([["kaj-offer-1", ids.a], ["kaj-offer-2", ids.a]]);

        expect(await ctx.repo().unlinkOffer(ids.b, "kaj-offer-1")).toBe(false);
        expect(await ctx.repo().unlinkOffer(ids.a, "kaj-offer-1")).toBe(true);
        expect(await ctx.repo().offerIdsOf(ids.a)).toEqual(["kaj-offer-2"]);
        // Free again for another event.
        expect(await ctx.repo().linkOffer(ids.b, "kaj-offer-1", null)).toEqual({ linked: true });
      });

      it("links Stripe products to an event, once each, on several events, and unlinks them", async () => {
        const ids = await ctx.seed([
          { key: "a", title: "Retreat A", startsAt: "2097-03-01T09:00:00Z" },
          { key: "b", title: "Retreat B", startsAt: "2097-04-01T09:00:00Z" },
        ]);
        const repo = ctx.repo();

        expect(await repo.stripeProductIdsOf(ids.a)).toEqual([]);
        await repo.linkStripeProduct(ids.a, "prod-contract-1", null);
        await repo.linkStripeProduct(ids.a, "prod-contract-2", null);
        await repo.linkStripeProduct(ids.a, "prod-contract-1", null); // again: a no-op
        await repo.linkStripeProduct(ids.b, "prod-contract-1", null); // a product may sell two events
        expect((await repo.stripeProductIdsOf(ids.a)).sort()).toEqual(["prod-contract-1", "prod-contract-2"]);
        expect(await repo.stripeProductIdsOf(ids.b)).toEqual(["prod-contract-1"]);
        const linked = (await repo.linkedStripeProducts()).filter((l) => [ids.a, ids.b].includes(l.event_id));
        expect(linked.map((l) => [l.stripe_product_id, l.event_id]).sort()).toEqual([["prod-contract-1", ids.a], ["prod-contract-1", ids.b], ["prod-contract-2", ids.a]].sort());

        expect(await repo.unlinkStripeProduct(ids.b, "prod-contract-2")).toBe(false);
        expect(await repo.unlinkStripeProduct(ids.a, "prod-contract-1")).toBe(true);
        expect(await repo.stripeProductIdsOf(ids.a)).toEqual(["prod-contract-2"]);

        await repo.remove(ids.b);
        expect(await repo.stripeProductIdsOf(ids.b)).toEqual([]);
      });

      it("links an offer with a purchase window, edits it, and refuses overlapping links of one offer on two events", async () => {
        const ids = await ctx.seed([
          { key: "a", title: "Retreat A", startsAt: "2097-03-01T09:00:00Z" },
          { key: "b", title: "Retreat B", startsAt: "2097-04-01T09:00:00Z" },
        ]);
        const repo = ctx.repo();

        expect(await repo.linkOffer(ids.a, "kaj-win-1", null, { purchased_from: "2097-01-01", purchased_until: "2097-01-31" })).toEqual({ linked: true });
        expect(await repo.linkOffer(ids.a, "kaj-win-2", null)).toEqual({ linked: true });
        expect(await repo.offersOf(ids.a)).toEqual([
          { kajabi_offer_id: "kaj-win-1", purchased_from: "2097-01-01", purchased_until: "2097-01-31" },
          { kajabi_offer_id: "kaj-win-2", purchased_from: null, purchased_until: null },
        ]);
        const all = (await repo.linkedOffers()).find((l) => l.kajabi_offer_id === "kaj-win-1");
        expect(all).toEqual({ kajabi_offer_id: "kaj-win-1", event_id: ids.a, purchased_from: "2097-01-01", purchased_until: "2097-01-31" });

        // The same offer for the other event on days that overlap (or open-ended) is refused, naming that event.
        expect(await repo.linkOffer(ids.b, "kaj-win-1", null, { purchased_from: "2097-01-31", purchased_until: null })).toEqual({ linked: false, eventId: ids.a, reason: "overlap" });
        expect(await repo.linkOffer(ids.b, "kaj-win-1", null)).toEqual({ linked: false, eventId: ids.a, reason: "overlap" });
        expect(await repo.offerIdsOf(ids.b)).toEqual([]);

        // Days that don't overlap link the same offer to the second event.
        expect(await repo.linkOffer(ids.b, "kaj-win-1", null, { purchased_from: "2097-02-01", purchased_until: null })).toEqual({ linked: true });
        expect(await repo.offerIdsOf(ids.b)).toEqual(["kaj-win-1"]);

        // Editing: change, reset, and refuse a change that would overlap; a link that isn't there is reported.
        expect(await repo.setOfferWindow(ids.a, "kaj-win-1", { purchased_from: null, purchased_until: "2097-01-15" })).toEqual({ updated: true });
        expect((await repo.offersOf(ids.a)).find((o) => o.kajabi_offer_id === "kaj-win-1")).toMatchObject({ purchased_from: null, purchased_until: "2097-01-15" });
        expect(await repo.setOfferWindow(ids.a, "kaj-win-1", { purchased_from: "2097-01-01", purchased_until: "2097-01-31" })).toEqual({ updated: true });
        expect(await repo.setOfferWindow(ids.b, "kaj-win-2", { purchased_from: null, purchased_until: null })).toEqual({ updated: false, reason: "not_linked" });
        // Now that the offer serves both events, a change that would overlap the other one is refused.
        expect(await repo.setOfferWindow(ids.a, "kaj-win-1", { purchased_from: null, purchased_until: "2097-02-15" })).toEqual({ updated: false, reason: "overlap", eventId: ids.b });
      });

      it("deleting an event takes its photos and attendees with it", async () => {
        const ids = await ctx.seed([{ key: "e", title: "Going away", startsAt: "2097-03-01T09:00:00Z" }]);
        const ada = await ctx.member({ name: "Ada Example", displayName: null, email: "ada@example.com" });
        await ctx.attend(ids.e, ada, "2097-01-01T00:00:00Z");
        await ctx.photo(ids.e, { path: "x.jpg", takenAt: null, createdAt: "2097-01-01T00:00:00Z" });
        await ctx.repo().linkOffer(ids.e, "kaj-offer-gone", null);

        await ctx.repo().remove(ids.e);

        expect(await ctx.repo().attendeesOf(ids.e)).toEqual([]);
        expect(await ctx.repo().allPhotosOf(ids.e)).toEqual([]);
        expect(await ctx.repo().offerIdsOf(ids.e)).toEqual([]);
      });

      it("finds the event that follows a calendar event, and whether it is shown or hidden", async () => {
        const shownCal = await ctx.calendarEvent();
        const hiddenCal = await ctx.calendarEvent();
        const noEventCal = await ctx.calendarEvent();
        const ids = await ctx.seed([
          { key: "shown", title: "Shown", startsAt: "2097-03-01T09:00:00Z", calendarEventId: shownCal },
          { key: "hidden", title: "Hidden", startsAt: "2097-04-01T09:00:00Z", calendarEventId: hiddenCal, deletedAt: "2097-01-01T00:00:00Z" },
        ]);


        // More ids than one request carries, so the lookup is chunked.
        const fillers = Array.from({ length: 150 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`);
        const visibility = await ctx.repo().visibilityByCalendarEvent([...fillers, shownCal, hiddenCal, noEventCal]);
        expect(visibility.get(shownCal)).toBe("shown");
        expect(visibility.get(hiddenCal)).toBe("hidden");
        expect(visibility.has(noEventCal)).toBe(false);
        expect((await ctx.repo().visibilityByCalendarEvent([])).size).toBe(0);
      });
    });
  });
}

// --- calendar sync ---

export type SyncSeedEvent = {
  key: string;
  /** Whether it follows a calendar event (default true). */
  calendar?: boolean;
  /** Only the calendar event and its prickle, no events row. */
  eventless?: boolean;
  automatic?: boolean;
  hidden?: boolean;
  photo?: boolean;
};

export type SyncSeedResult = {
  events: Record<string, string>;
  slugs: Record<string, string>;
  calendars: Record<string, string>;
  /** Each key's prickle: with a calendar event unless `calendar` is false; an `eventless` one has a prickle and no event. */
  prickles: Record<string, string>;
};

export type EventSyncContext = {
  repo: () => EventRepository;
  /** Replaces what this context seeded before with these events and the calendar events they follow. */
  seed: (events: SyncSeedEvent[]) => Promise<SyncSeedResult>;
  /** The event row now, or null (so a test can see what a write did). */
  read: (id: string) => Promise<{ focus: string | null; automatic: boolean } | null>;
};

/** Calendar sync behavior of an `EventRepository`; run against the in-memory twin (unit) and Supabase (db). */
export function defineEventSyncContract(name: string, setup: () => EventSyncContext) {
  describe(`${name} (EventRepository calendar sync contract)`, () => {
    let ctx: EventSyncContext;
    beforeEach(() => {
      ctx = setup();
    });

    it("finds the event that follows a calendar event, hidden or not", async () => {
      const s = await ctx.seed([{ key: "shown" }, { key: "hidden", hidden: true, automatic: true }, { key: "free", eventless: true }]);

      expect(await ctx.repo().byCalendarEventId(s.calendars.shown)).toEqual({ id: s.events.shown, slug: s.slugs.shown, hidden: false, automatic: false });
      expect(await ctx.repo().byCalendarEventId(s.calendars.hidden)).toMatchObject({ id: s.events.hidden, hidden: true, automatic: true });
      expect(await ctx.repo().byCalendarEventId(s.calendars.free)).toBeNull();
    });

    it("says which calendar events already have an event, hidden ones included", async () => {
      const s = await ctx.seed([{ key: "a" }, { key: "b", hidden: true }, { key: "c", eventless: true }]);

      const have = await ctx.repo().calendarEventIdsWithEvent([s.calendars.a, s.calendars.b, s.calendars.c]);

      expect([...have].sort()).toEqual([s.calendars.a, s.calendars.b].sort());
      expect((await ctx.repo().calendarEventIdsWithEvent([])).size).toBe(0);
    });

    it("lists the events standing on the prickles of calendar events", async () => {
      const s = await ctx.seed([{ key: "a" }, { key: "b" }, { key: "c", eventless: true }]);

      const linked = await ctx.repo().linkedToCalendarEvents([s.calendars.a, s.calendars.b, s.calendars.c]);

      expect(linked.sort((x, y) => (x.id < y.id ? -1 : 1))).toEqual(
        [
          { id: s.events.a, calendarEventId: s.calendars.a, prickleId: s.prickles.a },
          { id: s.events.b, calendarEventId: s.calendars.b, prickleId: s.prickles.b },
        ].sort((x, y) => (x.id < y.id ? -1 : 1)),
      );
    });

    it("creates an event on a prickle, and reports a taken prickle or slug as a conflict", async () => {
      const s = await ctx.seed([{ key: "taken" }, { key: "free", eventless: true }]);
      const row = (prickleId: string, slug: string) => ({ slug, event_type: "other" as const, prickle_id: prickleId, automatic: true });

      expect(await ctx.repo().createForPrickle(row(s.prickles.taken, `${s.slugs.taken}-x`))).toEqual({ status: "conflict", on: "prickle" });
      expect(await ctx.repo().createForPrickle(row(s.prickles.free, s.slugs.taken))).toEqual({ status: "conflict", on: "slug" });
      const made = await ctx.repo().createForPrickle(row(s.prickles.free, `${s.slugs.taken}-y`));

      expect(made).toMatchObject({ status: "created", event: { slug: `${s.slugs.taken}-y` } });
      expect(await ctx.repo().byCalendarEventId(s.calendars.free)).toMatchObject({ slug: `${s.slugs.taken}-y`, automatic: true });
    });

    it("writes columns to one event and leaves the others alone", async () => {
      const s = await ctx.seed([{ key: "a", automatic: true }, { key: "b", automatic: true }]);

      await ctx.repo().update(s.events.a, { focus: "Refocused", automatic: false });

      expect(await ctx.read(s.events.a)).toEqual({ focus: "Refocused", automatic: false });
      expect(await ctx.read(s.events.b)).toMatchObject({ automatic: true });
    });

    it("lists automatic events by calendar event, and those whose calendar event is gone", async () => {
      const s = await ctx.seed([{ key: "auto", automatic: true }, { key: "hand" }, { key: "orphan", calendar: false, automatic: true }, { key: "plain", calendar: false }]);

      const following = await ctx.repo().automaticFollowing([s.calendars.auto, s.calendars.hand]);
      const orphans = await ctx.repo().automaticWithoutCalendarEvent();

      expect(following).toEqual([{ id: s.events.auto, calendarEventId: s.calendars.auto }]);
      expect(orphans).toContain(s.events.orphan);
      expect(orphans).not.toContain(s.events.plain);
      expect(await ctx.repo().automaticFollowing([])).toEqual([]);
    });

    it("finds the events that have a photo, and deletes events by id", async () => {
      const s = await ctx.seed([{ key: "with", photo: true }, { key: "without" }, { key: "other" }]);

      const worked = await ctx.repo().idsWithPhotosOrAttendees([s.events.with, s.events.without]);
      await ctx.repo().deleteByIds([s.events.with, s.events.without]);

      expect([...worked]).toEqual([s.events.with]);
      expect(await ctx.read(s.events.with)).toBeNull();
      expect(await ctx.read(s.events.without)).toBeNull();
      expect(await ctx.read(s.events.other)).not.toBeNull();
    });
  });
}

// --- member-facing reads ---

/** An in-memory photo row naming only what a test cares about. */
export function photoRow(p: Pick<EventPhotoRow, "id" | "event_id"> & Partial<EventPhotoRow>): EventPhotoRow {
  return { created_at: "2097-01-01T00:00:00Z", google_media_item_id: `gm-${p.id}`, height: null, hidden_at: null, mime_type: null, storage_path: `${p.event_id}/${p.id}`, taken_at: null, width: null, ...p };
}

export type MemberEventSeed = {
  title: string;
  startsAt: string;
  endsAt?: string;
  hidden?: boolean;
  speakers?: string;
  hostName?: string;
  location?: string;
  focus?: string;
  description?: string;
  calendarEventId?: string;
  /** The event kind (default "other"), whether it is announced publicly (default no) and its capacity. */
  eventType?: string;
  announced?: boolean;
  capacity?: number;
};

export type MemberEventContext = {
  repo: () => EventRepository;
  /** Unique to this run, so a search can find only the events this context created. */
  token: string;
  event: (seed: MemberEventSeed) => Promise<string>;
  photo: (eventId: string, seed: { hidden?: boolean; takenAt?: string | null; width?: number; height?: number }) => Promise<string>;
  member: () => Promise<string>;
  attend: (eventId: string, memberId: string) => Promise<void>;
};

/** Member-facing reads of `EventRepository`: lists, lookups, the calendar feed's events and search. */
export function defineMemberEventContract(name: string, setup: () => MemberEventContext) {
  describe(`${name} (EventRepository member reads contract)`, () => {
    let ctx: MemberEventContext;
    beforeEach(() => {
      ctx = setup();
    });

    it("lists events newest first with the first visible photo as the cover, hidden events flagged", async () => {
      const old = await ctx.event({ title: `Old ${ctx.token}`, startsAt: "2097-03-01" });
      const recent = await ctx.event({ title: `Recent ${ctx.token}`, startsAt: "2097-09-01", location: "Lakeside" });
      const hidden = await ctx.event({ title: `Hidden ${ctx.token}`, startsAt: "2097-06-01", hidden: true });
      await ctx.photo(recent, { hidden: true, takenAt: "2097-08-01T10:00:00Z" });
      await ctx.photo(recent, { takenAt: null });
      const first = await ctx.photo(recent, { takenAt: "2097-08-31T10:00:00Z" });

      const ours = (await ctx.repo().listWithCover()).filter((e) => [old, recent, hidden].includes(e.id));

      expect(ours.map((e) => e.id)).toEqual([recent, hidden, old]);
      expect(ours[0]).toMatchObject({ location: "Lakeside", coverPhotoId: first, deleted_at: null });
      expect(ours[1].deleted_at).not.toBeNull();
      expect(ours[2].coverPhotoId).toBeNull();
    });

    it("finds a visible event by slug, with all its columns", async () => {
      const id = await ctx.event({ title: `Retreat ${ctx.token}`, startsAt: "2097-04-01", endsAt: "2097-04-03", speakers: "Ada Example" });
      const hidden = await ctx.event({ title: `Secret ${ctx.token}`, startsAt: "2097-04-01", hidden: true });
      const list = await ctx.repo().listWithCover();
      const slugOf = (eventId: string) => list.find((e) => e.id === eventId)!.slug;

      const found = await ctx.repo().visibleBySlug(slugOf(id));

      expect(found).toMatchObject({ id, title: `Retreat ${ctx.token}`, speakers: "Ada Example", deleted_at: null });
      expect(found!.ends_at.slice(0, 10)).toBe("2097-04-03");
      expect(await ctx.repo().visibleBySlug(slugOf(hidden))).toBeNull();
      expect(await ctx.repo().visibleBySlug(`no-such-${ctx.token}`)).toBeNull();
    });

    it("lists an event's visible photos in the order they were taken, undated last", async () => {
      const id = await ctx.event({ title: `Photos ${ctx.token}`, startsAt: "2097-04-01" });
      const other = await ctx.event({ title: `Other ${ctx.token}`, startsAt: "2097-04-02" });
      const late = await ctx.photo(id, { takenAt: "2097-04-02T10:00:00Z", width: 400, height: 300 });
      const early = await ctx.photo(id, { takenAt: "2097-04-01T10:00:00Z" });
      const undated = await ctx.photo(id, { takenAt: null });
      await ctx.photo(id, { hidden: true, takenAt: "2097-04-01T09:00:00Z" });
      await ctx.photo(other, { takenAt: "2097-04-01T08:00:00Z" });

      const photos = await ctx.repo().visiblePhotos(id);

      expect(photos.map((p) => p.id)).toEqual([early, late, undated]);
      expect(photos[1]).toEqual({ id: late, width: 400, height: 300 });
      expect(await ctx.repo().visiblePhotos("evnt_AAAAAAAAAAA1")).toEqual([]);
    });

    it("says whether a visible event has an id", async () => {
      const id = await ctx.event({ title: `Shown ${ctx.token}`, startsAt: "2097-04-01" });
      const hidden = await ctx.event({ title: `Hidden ${ctx.token}`, startsAt: "2097-04-01", hidden: true });

      expect(await ctx.repo().isVisible(id)).toBe(true);
      expect(await ctx.repo().isVisible(hidden)).toBe(false);
    });

    it("returns the visible events among some ids that have not ended before a date", async () => {
      const ongoing = await ctx.event({ title: `Ongoing ${ctx.token}`, startsAt: "2097-04-01", endsAt: "2097-04-10", hostName: "Ada Example", location: "Lakeside" });
      const over = await ctx.event({ title: `Over ${ctx.token}`, startsAt: "2097-03-01", endsAt: "2097-03-02" });
      const hidden = await ctx.event({ title: `Hidden ${ctx.token}`, startsAt: "2097-04-01", endsAt: "2097-04-10", hidden: true });
      const unasked = await ctx.event({ title: `Unasked ${ctx.token}`, startsAt: "2097-04-01", endsAt: "2097-04-10" });

      const found = await ctx.repo().visibleEndingFrom([ongoing, over, hidden], "2097-04-10");

      expect(found.map((e) => e.id)).toEqual([ongoing]);
      expect(found[0]).toMatchObject({ title: `Ongoing ${ctx.token}`, host_name: "Ada Example", location: "Lakeside", speakers: null });
      expect(found[0].ends_at.slice(0, 10)).toBe("2097-04-10");
      expect(unasked).toBeTruthy();
      expect(await ctx.repo().visibleEndingFrom([], "2097-04-10")).toEqual([]);
    });

    it("lists the shown, publicly announced events that start later, soonest first, narrowed to kinds and cut to a limit", async () => {
      const later = await ctx.event({ title: `Later ${ctx.token}`, startsAt: "2097-08-01", eventType: "workshop", announced: true });
      const retreat = await ctx.event({ title: `Retreat ${ctx.token}`, startsAt: "2097-07-01", endsAt: "2097-07-03", eventType: "in_person_retreat", announced: true, capacity: 12 });
      await ctx.event({ title: `Secret ${ctx.token}`, startsAt: "2097-07-02", announced: false });
      await ctx.event({ title: `Hidden ${ctx.token}`, startsAt: "2097-07-03", announced: true, hidden: true });
      await ctx.event({ title: `Past ${ctx.token}`, startsAt: "2097-05-01", announced: true });
      const ours = (found: { id: string }[]) => found.map((e) => e.id).filter((id) => [later, retreat].includes(id));

      const all = await ctx.repo().upcomingAnnounced({ from: "2097-06-01T00:00:00Z", limit: 1000 });
      expect(ours(all)).toEqual([retreat, later]);
      expect(all.find((e) => e.id === retreat)).toMatchObject({ title: `Retreat ${ctx.token}`, event_type: "in_person_retreat", capacity: 12, starts_at: "2097-07-01", ends_at: "2097-07-03" });
      expect(Object.keys(all[0]).sort()).toEqual(["capacity", "end_time", "ends_at", "event_type", "id", "image_id", "registration", "start_time", "starts_at", "title"]);
      expect(all.find((e) => e.id === retreat)?.image_id).toBeNull(); // no cover unless one was picked
      expect(ours(await ctx.repo().upcomingAnnounced({ from: "2097-06-01T00:00:00Z", limit: 1000, kinds: ["workshop"] }))).toEqual([later]);
      expect((await ctx.repo().upcomingAnnounced({ from: "2097-06-01T00:00:00Z", limit: 1 })).length).toBeLessThanOrEqual(1);
    });

    it("searches by every word across title, speakers, host, location, focus and description", async () => {
      const a = await ctx.event({ title: `Craft ${ctx.token}`, startsAt: "2097-05-01", speakers: "Ada Example", location: "Lakeside" });
      const b = await ctx.event({ title: `Craft ${ctx.token}`, startsAt: "2097-05-02", description: "Revision tips", focus: "Editing" });
      const c = await ctx.event({ title: `Craft ${ctx.token}`, startsAt: "2097-05-03", hostName: "Grace Example" });
      const search = async (words: string[], extra = {}) =>
        (await ctx.repo().search({ words: [ctx.token, ...words], limit: 10, offset: 0, ...extra })).map((e) => e.id);

      expect(await search([])).toEqual([c, b, a]);
      expect(await search(["LAKESIDE", "ada"])).toEqual([a]);
      expect(await search(["revision"])).toEqual([b]);
      expect(await search(["editing"])).toEqual([b]);
      expect(await search(["grace"])).toEqual([c]);
      expect(await search(["lakeside", "grace"])).toEqual([]);
      expect(await search(["50%_off"])).toEqual([]);
      expect(await search([], { limit: 1, offset: 1 })).toEqual([b]);
      expect(await search([], { after: "2097-05-02", before: "2097-05-03" })).toEqual([b]);
      const [hit] = await ctx.repo().search({ words: [ctx.token, "lakeside"], limit: 5, offset: 0 });
      expect(hit).toMatchObject({ id: a, title: `Craft ${ctx.token}`, speakers: "Ada Example", location: "Lakeside", host_name: null, focus: null });
    });

    it("hides hidden events from search unless asked, and narrows to what members attended", async () => {
      const shown = await ctx.event({ title: `Shown ${ctx.token}`, startsAt: "2097-05-01" });
      const hidden = await ctx.event({ title: `Hidden ${ctx.token}`, startsAt: "2097-05-02", hidden: true });
      const ada = await ctx.member();
      const grace = await ctx.member();
      const nobody = await ctx.member();
      await ctx.attend(shown, ada);
      await ctx.attend(hidden, ada);
      await ctx.attend(shown, grace);
      const search = async (extra = {}) => (await ctx.repo().search({ words: [ctx.token], limit: 10, offset: 0, ...extra })).map((e) => e.id);

      expect(await search()).toEqual([shown]);
      expect(await search({ includeHidden: true })).toEqual([hidden, shown]);
      expect(await search({ attendedBy: [ada, grace] })).toEqual([shown]);
      expect(await search({ attendedBy: [ada], includeHidden: true })).toEqual([hidden, shown]);
      expect(await search({ attendedBy: [nobody] })).toEqual([]);
      expect(await search({ attendedBy: [] })).toEqual([]);
    });
  });
}
