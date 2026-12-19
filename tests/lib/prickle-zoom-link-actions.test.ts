import { beforeEach, describe, expect, it, vi } from "vitest";
import { InMemoryDataset } from "@/lib/data/in-memory";
import { createInMemoryRepos } from "@/lib/data/repos";

const auth = vi.hoisted(() => ({ allowed: true, permissions: [] as string[] }));
vi.mock("@/lib/admin-auth", () => ({
  requireActionPermission: async (permission: string) => {
    auth.permissions.push(permission);
    return auth.allowed ? { ok: true, user: { id: "user-admin", email: "admin@example.test" }, supabase: {} } : { ok: false, error: "Not authorized" };
  },
}));
const data = vi.hoisted(() => ({ current: null as null | unknown }));
vi.mock("@/lib/data/repos", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/data/repos")>()),
  createRepos: () => data.current,
}));
const outcomes = vi.hoisted(() => ({ names: [] as string[] }));
vi.mock("@/lib/analytics/server", () => ({
  withAction: async (name: string, run: () => Promise<unknown>) => {
    outcomes.names.push(name);
    return run();
  },
}));
const trigger = vi.hoisted(() => ({ reprocess: vi.fn(async (_range: { from: Date; to: Date }) => ({ success: true })) }));
vi.mock("@/lib/processing/trigger", () => ({ triggerAttendanceReprocessing: trigger.reprocess }));
const revalidate = vi.hoisted(() => vi.fn());
vi.mock("next/cache", () => ({ revalidatePath: revalidate }));
// The other actions in the file import server-only helpers this test does not use.
vi.mock("@/lib/sudo", () => ({ getEffectiveIdentity: vi.fn() }));
vi.mock("@/lib/supabase/service", () => ({ createServiceRoleClient: vi.fn() }));
vi.mock("@/lib/prickle-checkin-dms", () => ({ sendTestCheckinDM: vi.fn() }));
vi.mock("@/lib/prickle-edits", () => ({ applyPrickleEdits: vi.fn() }));

import { pinZoomLink, unpinZoomLink } from "@/app/(admin)/admin/prickles/[id]/actions";

const CALENDAR = "prkl_AAAAAAAAAAA1";
const POPUP = "prkl_AAAAAAAAAAA2";
const LINK = "87101234567";
const prickle = (id: string, calendarEventId: string | null) => ({
  id,
  typeId: null,
  hostId: null,
  title: "Retreat",
  source: calendarEventId ? "calendar" : "zoom",
  calendarEventId,
  startTime: "2026-10-03T14:00:00Z",
  endTime: "2026-10-03T17:00:00Z",
});

let repos: ReturnType<typeof createInMemoryRepos>;
let dataset: InMemoryDataset;

beforeEach(() => {
  auth.allowed = true;
  auth.permissions = [];
  outcomes.names = [];
  trigger.reprocess.mockClear();
  trigger.reprocess.mockResolvedValue({ success: true });
  revalidate.mockClear();
  vi.spyOn(console, "error").mockImplementation(() => {});
  dataset = new InMemoryDataset({ prickles: [prickle(CALENDAR, "cal-1"), prickle(POPUP, null)] as never });
  repos = createInMemoryRepos(dataset);
  data.current = repos;
});

describe("pinZoomLink", () => {
  it("pins the link from a pasted Zoom link as the admin, then rebuilds attendance for the prickle's time", async () => {
    const result = await pinZoomLink(CALENDAR, `https://us06web.zoom.us/j/${LINK}?pwd=secret`);

    expect(result).toEqual({ success: true, changed: true });
    expect(auth.permissions).toEqual(["prickle.zoom_link"]);
    expect(outcomes.names).toEqual(["zoom_link_pinned"]);
    expect(await repos.zoom.meetingPins()).toEqual([expect.objectContaining({ zoomMeetingId: LINK, prickleId: CALENDAR })]);
    expect(dataset.zoomMeetingPins[0].created_by).toBe("user-admin");
    // The password in the link is not kept anywhere.
    expect(JSON.stringify(dataset.zoomMeetingPins)).not.toContain("secret");
    expect(trigger.reprocess).toHaveBeenCalledOnce();
    expect(trigger.reprocess.mock.calls[0][0]).toEqual({ from: new Date("2026-10-03T14:00:00Z"), to: new Date("2026-10-03T17:00:00Z") });
    expect(revalidate).toHaveBeenCalledWith(`/admin/prickles/${CALENDAR}`);
  });

  it("widens the rebuild over every imported occurrence of the link, since a pin is keyed by the link", async () => {
    await repos.zoom.upsertMeeting({ meeting_uuid: "uuid-1", meeting_id: LINK, topic: "Room", start_time: "2026-10-01T09:00:00Z", end_time: "2026-10-01T10:00:00Z", data: {} });
    await repos.zoom.upsertMeeting({ meeting_uuid: "uuid-2", meeting_id: LINK, topic: "Room", start_time: "2026-10-05T20:00:00Z", end_time: "2026-10-05T21:00:00Z", data: {} });

    await pinZoomLink(CALENDAR, LINK);

    expect(trigger.reprocess.mock.calls[0][0]).toEqual({ from: new Date("2026-10-01T09:00:00Z"), to: new Date("2026-10-05T21:00:00Z") });
  });

  it("accepts the meeting id as Zoom shows it, and changes nothing when it is already pinned", async () => {
    expect(await pinZoomLink(CALENDAR, "871 0123 4567")).toEqual({ success: true, changed: true });
    trigger.reprocess.mockClear();

    expect(await pinZoomLink(CALENDAR, LINK)).toEqual({ success: true, changed: false });
    expect(await repos.zoom.meetingPins()).toHaveLength(1);
    expect(trigger.reprocess).not.toHaveBeenCalled();
  });

  it("refuses without the permission, and writes and rebuilds nothing", async () => {
    auth.allowed = false;

    expect(await pinZoomLink(CALENDAR, LINK)).toEqual({ error: "Not authorized" });
    expect(await repos.zoom.meetingPins()).toEqual([]);
    expect(trigger.reprocess).not.toHaveBeenCalled();
  });

  it("refuses what holds no meeting id, an id that is not a prickle's, an unknown prickle and a prickle that is not from the calendar", async () => {
    expect(await pinZoomLink(CALENDAR, "https://zoom.us/my/some.name")).toMatchObject({ error: expect.stringContaining("doesn't look like a Zoom link") });
    expect(await pinZoomLink("not-a-prickle", LINK)).toEqual({ error: "Prickle not found" });
    expect(await pinZoomLink("prkl_AAAAAAAAAAA9", LINK)).toEqual({ error: "Prickle not found" });
    expect(await pinZoomLink(POPUP, LINK)).toMatchObject({ error: expect.stringContaining("from the calendar") });
    expect(await repos.zoom.meetingPins()).toEqual([]);
    expect(trigger.reprocess).not.toHaveBeenCalled();
  });

  it("keeps the pin and says so when the rebuild fails", async () => {
    trigger.reprocess.mockRejectedValueOnce(new Error("processing timed out"));

    expect(await pinZoomLink(CALENDAR, LINK)).toEqual({ success: true, changed: true, reprocessError: "processing timed out" });
    expect(await repos.zoom.meetingPins()).toHaveLength(1);
  });

  it("reports a failed write without rebuilding", async () => {
    vi.spyOn(repos.zoom, "addMeetingPin").mockRejectedValueOnce(new Error("boom"));

    expect(await pinZoomLink(CALENDAR, LINK)).toEqual({ error: "Couldn't save the Zoom link. Try again." });
    expect(trigger.reprocess).not.toHaveBeenCalled();
  });
});

describe("unpinZoomLink", () => {
  beforeEach(async () => {
    await repos.zoom.addMeetingPin({ zoomMeetingId: LINK, prickleId: CALENDAR, createdBy: null });
  });

  it("takes the pin back and rebuilds attendance for the prickle's time", async () => {
    const result = await unpinZoomLink(CALENDAR, LINK);

    expect(result).toEqual({ success: true, changed: true });
    expect(auth.permissions).toEqual(["prickle.zoom_link"]);
    expect(outcomes.names).toEqual(["zoom_link_unpinned"]);
    expect(await repos.zoom.meetingPins()).toEqual([]);
    expect(trigger.reprocess).toHaveBeenCalledOnce();
    expect(revalidate).toHaveBeenCalledWith(`/admin/prickles/${CALENDAR}`);
  });

  it("changes nothing for a pin that is not there", async () => {
    expect(await unpinZoomLink(CALENDAR, "87100000009")).toEqual({ success: true, changed: false });
    expect(await repos.zoom.meetingPins()).toHaveLength(1);
    expect(trigger.reprocess).not.toHaveBeenCalled();
  });

  it("refuses without the permission and leaves the pin", async () => {
    auth.allowed = false;

    expect(await unpinZoomLink(CALENDAR, LINK)).toEqual({ error: "Not authorized" });
    expect(await repos.zoom.meetingPins()).toHaveLength(1);
    expect(trigger.reprocess).not.toHaveBeenCalled();
  });

  it("refuses a bad prickle id, a bad meeting id and an unknown prickle", async () => {
    expect(await unpinZoomLink("nope", LINK)).toEqual({ error: "Prickle not found" });
    expect(await unpinZoomLink(CALENDAR, "nope")).toEqual({ error: "That doesn't look like a Zoom meeting ID" });
    expect(await unpinZoomLink("prkl_AAAAAAAAAAA9", LINK)).toEqual({ error: "Prickle not found" });
    expect(await repos.zoom.meetingPins()).toHaveLength(1);
  });

  it("keeps the change and says so when the rebuild fails, and reports a failed write", async () => {
    trigger.reprocess.mockRejectedValueOnce(new Error("processing timed out"));
    expect(await unpinZoomLink(CALENDAR, LINK)).toEqual({ success: true, changed: true, reprocessError: "processing timed out" });
    expect(await repos.zoom.meetingPins()).toEqual([]);

    vi.spyOn(repos.zoom, "removeMeetingPin").mockRejectedValueOnce(new Error("boom"));
    expect(await unpinZoomLink(CALENDAR, LINK)).toEqual({ error: "Couldn't remove the Zoom link. Try again." });
  });
});
