import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { InMemoryDataset } from "@/lib/data/in-memory";
import { createInMemoryRepos } from "@/lib/data/repos";
import type { Prickle } from "@/lib/data/prickles";
import { matchOrphans } from "@/lib/calendar-orphans";

// A calendar item deleted and made again: the old prickle (with its event) has no calendar event, the new item has
// a new Bronze row. Processing links the orphan to it instead of making a second prickle.

let dataset = new InMemoryDataset();
vi.mock("@/lib/data/repos", async () => ({
  ...(await vi.importActual<typeof import("@/lib/data/repos")>("@/lib/data/repos")),
  createRepos: () => createInMemoryRepos(dataset),
}));

// The atomic rebuild as the SQL function does it: upsert on calendar_event_id, keep prickles an event stands on.
const rpc = vi.fn(async (_name: string, args: Record<string, unknown>) => {
  const rows = args.new_data as { calendar_event_id: string; type_id: string; title: string | null; start_time: string; end_time: string }[];
  const keep = new Set(rows.map((r) => r.calendar_event_id));
  const hasEvent = new Set(dataset.events.map((e) => e.prickle_id));
  dataset.prickles = dataset.prickles.filter((p) => p.source !== "calendar" || hasEvent.has(p.id) || (p.calendarEventId && keep.has(p.calendarEventId)));
  for (const r of rows) {
    const existing = dataset.prickles.find((p) => p.calendarEventId === r.calendar_event_id);
    if (existing) Object.assign(existing, { typeId: r.type_id, title: r.title, startTime: r.start_time, endTime: r.end_time });
    else dataset.prickles.push({ id: `prkl_new_${r.calendar_event_id}`, typeId: r.type_id, hostId: null, title: r.title, startTime: r.start_time, endTime: r.end_time, source: "calendar", calendarEventId: r.calendar_event_id });
  }
  return { error: null };
});
vi.mock("@/lib/supabase/api-auth", () => ({
  requireApiPermission: async () => ({ user: { id: "admin" }, forbidden: false, supabase: { rpc } }),
}));
vi.mock("@/lib/calendar-events", async () => ({
  ...(await vi.importActual<typeof import("@/lib/calendar-events")>("@/lib/calendar-events")),
  ensureCalendarEvents: async () => 0,
  reconcileAutomaticEvents: async () => 0,
}));

import { POST } from "@/app/api/process/calendar/route";

const EVENT = { id: "prty_EVENTONLY001", name: "Event", normalizedName: "event", purpose: "social" as const, requiresHost: false, soloTaskFriendly: false, listedInEvents: true, announcedPublicly: false, guestsAllowed: false };
const START = "2097-03-03T15:00:00Z";
const item = (id: string, summary: string, start = START, end = "2097-03-03T16:00:00Z") => ({
  id, google_event_id: `g-${id}`, summary, description: "<p>#event</p>", location: null, raw_data: {},
  start_time: start, end_time: end, creator_email: null, creator_name: null, organizer_email: null, organizer_name: null, imported_at: null,
});
const orphan = (id: string, title: string, start = START): Prickle => ({
  id, typeId: EVENT.id, hostId: null, title, startTime: start, endTime: "2097-03-03T16:00:00Z", source: "calendar", calendarEventId: null,
});
const run = () => POST(new NextRequest("http://localhost/api/process/calendar", { method: "POST", body: JSON.stringify({ fromDate: "2097-03-01", toDate: "2097-03-31" }) }));
const calendarPrickles = () => dataset.prickles.filter((p) => p.source === "calendar");

beforeEach(() => {
  rpc.mockClear();
  vi.spyOn(console, "warn").mockImplementation(() => {});
  dataset = new InMemoryDataset({ prickleTypes: [EVENT] });
});

describe("POST /api/process/calendar and re-created calendar items", () => {
  it("links the orphaned prickle to the re-created item, so its event stays and no second prickle appears (bug: two prickles for one session)", async () => {
    dataset.prickles = [orphan("prkl_old", "Spring Retreat")];
    dataset.events = [{ id: "evnt_old", slug: "spring-retreat-2097-03-03", prickle_id: "prkl_old", automatic: false }];
    dataset.calendarEvents = [item("c_new", "Quill & Cup [Retreat] Prickle: Spring Retreat", START, "2097-03-03T17:00:00Z")];

    const res = await run();

    expect(await res.json()).toMatchObject({ orphansAdopted: 1, orphansNeedingReview: 0 });
    expect(calendarPrickles()).toHaveLength(1);
    expect(calendarPrickles()[0]).toMatchObject({ id: "prkl_old", calendarEventId: "c_new", endTime: "2097-03-03T17:00:00Z" });
    expect(dataset.events).toEqual([expect.objectContaining({ id: "evnt_old", prickle_id: "prkl_old", automatic: false })]);
  });

  it("is idempotent: a second run changes nothing", async () => {
    dataset.prickles = [orphan("prkl_old", "Spring Retreat")];
    dataset.events = [{ id: "evnt_old", slug: "s", prickle_id: "prkl_old", automatic: false }];
    dataset.calendarEvents = [item("c_new", "Spring Retreat")];

    await run();
    const second = await (await run()).json();

    expect(second).toMatchObject({ orphansAdopted: 0, orphansNeedingReview: 0 });
    expect(calendarPrickles().map((p) => [p.id, p.calendarEventId])).toEqual([["prkl_old", "c_new"]]);
  });

  it("makes a new prickle as before when no orphan matches", async () => {
    dataset.prickles = [orphan("prkl_other", "Something Else")];
    dataset.events = [{ id: "evnt_other", slug: "s", prickle_id: "prkl_other", automatic: false }];
    dataset.calendarEvents = [item("c_new", "Spring Retreat")];

    const res = await run();

    expect(await res.json()).toMatchObject({ orphansAdopted: 0, orphansNeedingReview: 0 });
    expect(calendarPrickles().map((p) => p.calendarEventId)).toEqual([null, "c_new"]);
  });

  it("links nothing when two orphans match, and reports them", async () => {
    dataset.prickles = [orphan("prkl_a", "Spring Retreat"), orphan("prkl_b", "Spring Retreat")];
    dataset.events = [{ id: "e_a", slug: "a", prickle_id: "prkl_a", automatic: false }, { id: "e_b", slug: "b", prickle_id: "prkl_b", automatic: false }];
    dataset.calendarEvents = [item("c_new", "Spring Retreat")];

    const res = await run();

    expect(await res.json()).toMatchObject({ orphansAdopted: 0, orphansNeedingReview: 1 });
    expect(dataset.prickles.filter((p) => p.id.startsWith("prkl_") && !p.id.startsWith("prkl_new_")).every((p) => p.calendarEventId === null)).toBe(true);
    expect(console.warn).toHaveBeenCalled();
  });

  it("leaves a prickle that has moved within its day alone, and reports it", async () => {
    dataset.prickles = [orphan("prkl_old", "Spring Retreat", "2097-03-03T14:00:00Z")];
    dataset.events = [{ id: "evnt_old", slug: "s", prickle_id: "prkl_old", automatic: false }];
    dataset.calendarEvents = [item("c_new", "Spring Retreat")];

    const res = await run();

    expect(await res.json()).toMatchObject({ orphansAdopted: 0, orphansNeedingReview: 1 });
    expect(dataset.prickles.find((p) => p.id === "prkl_old")?.calendarEventId).toBeNull();
  });

  it("does not take an orphan for a calendar item that already has its prickle", async () => {
    dataset.prickles = [orphan("prkl_old", "Spring Retreat"), { ...orphan("prkl_cur", "Spring Retreat"), calendarEventId: "c_cur" }];
    dataset.events = [{ id: "evnt_old", slug: "s", prickle_id: "prkl_old", automatic: false }];
    dataset.calendarEvents = [item("c_cur", "Spring Retreat")];

    const res = await run();

    expect(await res.json()).toMatchObject({ orphansAdopted: 0, orphansNeedingReview: 0 });
    expect(dataset.prickles.find((p) => p.id === "prkl_old")?.calendarEventId).toBeNull();
  });
});

describe("matchOrphans", () => {
  const cand = (id: string, title: string | null, start = START) => ({ calendar_event_id: id, title, start_time: start });
  const orph = (id: string, title: string | null, startTime = START) => ({ id, title, startTime });

  it("matches on a normalized title and the same instant", () => {
    expect(matchOrphans([cand("c1", "Spring  Retreat!")], [orph("p1", "spring retreat")]).adopt).toEqual([{ prickleId: "p1", calendarEventId: "c1" }]);
  });

  it("reports two calendar items for one orphan as ambiguous", () => {
    const result = matchOrphans([cand("c1", "A"), cand("c2", "A")], [orph("p1", "A")]);
    expect(result.adopt).toEqual([]);
    expect(result.ambiguous).toEqual([{ prickleIds: ["p1"], calendarEventIds: ["c1", "c2"] }]);
  });

  it("judges the same day by the Eastern day, not UTC", () => {
    // 23:30 and 00:30 Eastern on 2097-03-03/04 (EST, UTC-5) are the 4th and 5th in UTC but the 3rd and 4th here.
    const late = matchOrphans([cand("c1", "A", "2097-03-04T04:30:00Z")], [orph("p1", "A", "2097-03-04T05:30:00Z")]);
    expect(late.moved).toEqual([]);
    const sameDay = matchOrphans([cand("c1", "A", "2097-03-04T04:30:00Z")], [orph("p1", "A", "2097-03-03T15:00:00Z")]);
    expect(sameDay.moved).toEqual([{ prickleId: "p1", calendarEventIds: ["c1"] }]);
  });
});
