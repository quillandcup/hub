import { describe, it, expect, vi, beforeEach } from "vitest";

// getUnloggedRecentPrickles / dismissUnloggedPrickle scope every read and write to
// effectiveIdentity.memberId; RLS enforcement is covered by
// supabase/tests/database/prickle_checkout_dismissals.test.sql.

vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/auth", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/sudo", () => ({ getEffectiveIdentity: vi.fn() }));
vi.mock("@/lib/timezone", () => ({ getUserTimezonePreference: vi.fn().mockResolvedValue("UTC") }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/prickle-checkin-dm-close", () => ({ closeCheckinDmsAfterResponse: vi.fn() }));
// Attendance comes from its repository; the other tables are still faked below.
let repos = createInMemoryRepos();
vi.mock("@/lib/data/repos", async () => ({
  ...(await vi.importActual<typeof import("@/lib/data/repos")>("@/lib/data/repos")),
  createRepos: () => repos,
}));
// Live presence is read with the service role (the participant events table is service role only); unless a test gives
// the service role its own data, it is the same twin.
let serviceRepos: ReturnType<typeof createInMemoryRepos> | null = null;
vi.mock("@/lib/data/server", () => ({ getServiceRepos: () => serviceRepos ?? repos }));

import { InMemoryDataset } from "@/lib/data/in-memory";
import { createInMemoryRepos } from "@/lib/data/repos";
import type { Prickle } from "@/lib/data/prickles";
import type { WritingEntryRow } from "@/lib/data/writing";
import { dismissUnloggedPrickle, getMyEntriesForPrickle, getUnloggedRecentPrickles } from "@/app/(member)/projects/actions";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/auth";
import { getEffectiveIdentity } from "@/lib/sudo";
import { revalidatePath } from "next/cache";
import { closeCheckinDmsAfterResponse } from "@/lib/prickle-checkin-dm-close";
import { EMPTY_CHECKIN } from "@/lib/prickle-checkins";
import { aPrickle } from "../helpers/prickle-fixture";

const IDENTITY = { memberId: "member-1", memberName: "Member One", memberEmail: "m1@example.com", isSudo: false };

/** The repositories answer everything; the client is only passed through. */
function useClient() {
  vi.mocked(createClient).mockResolvedValue({} as never);
}

const SPRINT = { id: "ptyp-sprint", name: "Sprint", normalizedName: "sprint", purpose: "writing", requiresHost: false, soloTaskFriendly: false, listedInEvents: false, announcedPublicly: false, guestsAllowed: false };
const social = { ...SPRINT, id: "ptyp-social", name: "Social Hour", normalizedName: "social-hour", purpose: "social" };

/** A prickle of `type` the member (member-1) attended, starting at `start`. */
function attended(id: string, start: string, type = SPRINT) {
  const prickle: Prickle = { id, typeId: type.id, hostId: null, title: null, startTime: start, endTime: start, source: "calendar", calendarEventId: null };
  return { prickle, attendance: { id: `att-${id}`, memberId: "member-1", prickleId: id, joinTime: start, leaveTime: start } };
}

/** A progress entry the member logged `hoursAgo` hours ago against `prickleId`. */
function loggedEntry(id: string, prickleId: string, hoursAgo: number): WritingEntryRow {
  return {
    id,
    member_id: "member-1",
    project_id: "wprj_AAAAAAAAAAA1",
    prickle_id: prickleId,
    entry_date: "2026-10-20",
    measure: "words",
    mode: "delta",
    amount: 100,
    note: null,
    tags: [],
    external_id: null,
    created_at: new Date(Date.now() - hoursAgo * 3600_000).toISOString(),
  };
}

function attendedDataset(rows: ReturnType<typeof attended>[], writingEntries: WritingEntryRow[] = [], more: ConstructorParameters<typeof InMemoryDataset>[0] = {}) {
  return createInMemoryRepos(
    new InMemoryDataset({
      prickleTypes: [SPRINT, social],
      prickles: rows.map((r) => r.prickle),
      attendance: rows.map((r) => r.attendance),
      writingEntries,
      ...more,
    }),
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getCurrentUser).mockResolvedValue({ id: "user-1", email: "m1@example.com" } as never);
  vi.mocked(getEffectiveIdentity).mockResolvedValue(IDENTITY as never);
});

describe("getUnloggedRecentPrickles", () => {
  it("leaves out prickles the member logged, dismissed or checked out of", async () => {
    const recent = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();
    repos = attendedDataset([
      attended("p-open", recent(5)),
      attended("p-logged", recent(4)),
      attended("p-dismissed", recent(3)),
      attended("p-checked-out", recent(2)),
      attended("p-checked-in", recent(1)),
      attended("p-social", recent(1), social), // not a writing prickle: never asked about
      attended("p-long-ago", recent(24 * 60)), // older than the lookback
    ], [loggedEntry("wpe_AAAAAAAAAAA1", "p-logged", 4)], {
      checkoutDismissals: [
        { memberId: "member-1", prickleId: "p-dismissed", dismissedAt: recent(1) },
        // Another member's dismissal is theirs.
        { memberId: "member-2", prickleId: "p-open", dismissedAt: recent(1) },
      ],
      // A check-in dismissal is a different offer: it doesn't hide the check-out prompt.
      checkinDismissals: [{ memberId: "member-1", prickleId: "p-open", dismissedAt: recent(1) }],
      prickleCheckins: [
        { memberId: "member-1", prickleId: "p-checked-out", checkin: { ...EMPTY_CHECKIN, intentionMet: 4, pleasantAfter: 4, energyAfter: 3 } },
        // Only the check-in half answered: still owed a check-out.
        { memberId: "member-1", prickleId: "p-checked-in", checkin: { ...EMPTY_CHECKIN, pleasantBefore: 3, energyBefore: 3, need: "company" } },
      ],
    });
    useClient();

    const result = await getUnloggedRecentPrickles();

    expect(result.map((p) => p.id).sort()).toEqual(["p-checked-in", "p-open"]);
  });

  it("leaves out a Pop-Up Prickle the member attended: check-outs are paused for them", async () => {
    const recent = new Date(Date.now() - 2 * 3600_000).toISOString();
    const calendar = attended("p-calendar", recent);
    const popUp = attended("p-pup", recent);
    repos = attendedDataset([calendar, { ...popUp, prickle: { ...popUp.prickle, source: "zoom" } }]);
    useClient();

    expect((await getUnloggedRecentPrickles()).map((p) => p.id)).toEqual(["p-calendar"]);
  });
});

describe("getUnloggedRecentPrickles from live presence", () => {
  const at = (hoursAgo: number) => new Date(Date.now() - hoursAgo * 3600_000).toISOString();
  const sprint = (id: string, startHoursAgo: number, endHoursAgo: number, type = SPRINT) => {
    const prickle: Prickle = { id, typeId: type.id, hostId: null, title: null, startTime: at(startHoursAgo), endTime: at(endHoursAgo), source: "calendar", calendarEventId: null };
    return prickle;
  };
  const event = (id: string, event: "joined" | "left", hoursAgo: number, name = "Ada Writer") => ({
    id,
    meeting_uuid: "mtg-1",
    meeting_id: null,
    host_id: "host-1",
    participant_key: `dev-${name}`,
    participant_name: name,
    participant_email: null,
    event,
    event_time: at(hoursAgo),
    leave_reason: null,
    raw_payload: {},
    received_at: at(hoursAgo),
  });
  const meeting = {
    id: "z1",
    meeting_id: "z1",
    meeting_uuid: "mtg-1",
    topic: "Prickle",
    start_time: at(4),
    end_time: null,
    duration_minutes: null,
    host_email: null,
    host_name: null,
    participant_count: null,
    imported_at: null,
    updated_at: null,
    data: { host_id: "host-1" },
  };
  const world = (prickles: Prickle[], events: ReturnType<typeof event>[], more: ConstructorParameters<typeof InMemoryDataset>[0] = {}) =>
    createInMemoryRepos(
      new InMemoryDataset({
        prickleTypes: [SPRINT, social],
        prickles,
        zoomParticipantEvents: events,
        zoomMeetings: [meeting],
        members: [{ id: "member-1", name: "Ada Writer", email: "ada@example.test" }],
        ...more,
      }),
    );

  it("lists a prickle that just ended and the member was in the room for, before any attendance exists", async () => {
    repos = world([sprint("p-here", 3, 2)], [event("1", "joined", 2.9), event("2", "left", 2.1)]);
    useClient();

    expect((await getUnloggedRecentPrickles()).map((p) => p.id)).toEqual(["p-here"]);
  });

  it("leaves out a Pop-Up Prickle the member was in the room for", async () => {
    const popUp = { ...sprint("p-pup", 3, 2), source: "zoom" };
    repos = world([popUp, sprint("p-calendar", 3, 2)], [event("1", "joined", 2.9), event("2", "left", 2.1)]);
    useClient();

    expect((await getUnloggedRecentPrickles()).map((p) => p.id)).toEqual(["p-calendar"]);
  });

  it("reads presence with the service role, since the member's own access can't see the participant events", async () => {
    repos = world([sprint("p-here", 3, 2)], []);
    serviceRepos = world([sprint("p-here", 3, 2)], [event("1", "joined", 2.9), event("2", "left", 2.1)]);
    useClient();

    try {
      expect((await getUnloggedRecentPrickles()).map((p) => p.id)).toEqual(["p-here"]);
    } finally {
      serviceRepos = null;
    }
  });

  it("leaves out social prickles, ones still running and ones the member left before", async () => {
    repos = world(
      [sprint("p-in", 3.2, 2.8), sprint("p-social", 3.2, 2.8, social), sprint("p-running", 3, -1), sprint("p-after", 2, 1.5)],
      [event("1", "joined", 3.5), event("2", "left", 2.5)],
    );
    useClient();

    expect((await getUnloggedRecentPrickles()).map((p) => p.id)).toEqual(["p-in"]);
  });

  it("leaves out a prickle the member only lingered into from the one before it", async () => {
    // p-before ran 3.0 to 2.0 hours ago, p-after 2.0 to 1.0: in the room from 2.9 to 1.95 (about 3 minutes into p-after).
    repos = world([sprint("p-before", 3, 2), sprint("p-after", 2, 1)], [event("1", "joined", 2.9), event("2", "left", 1.95)]);
    useClient();

    expect((await getUnloggedRecentPrickles()).map((p) => p.id)).toEqual(["p-before"]);
  });

  it("leaves out a prickle the member only lingered into, even when the prickle before it started before the 6-hour window", async () => {
    // p-before ran 6.9 to 5.9 hours ago (it started before the window), p-after 5.9 to 4.9: in the room from 6.8 to 5.88 hours ago,
    // about a minute into p-after. Without p-before as a neighbour the lingering stay would count.
    repos = world([sprint("p-before", 6.9, 5.9), sprint("p-after", 5.9, 4.9)], [event("1", "joined", 6.8), event("2", "left", 5.88)]);
    useClient();

    expect((await getUnloggedRecentPrickles()).map((p) => p.id)).toEqual([]);
  });

  it("lists it once when the attendance has also arrived, and hides a finished check-out", async () => {
    const both = attended("p-both", at(4));
    const done = sprint("p-done", 3, 2);
    repos = world([both.prickle, done], [event("1", "joined", 4.5), event("2", "left", 1.5)], {
      attendance: [both.attendance],
      prickleCheckins: [{ memberId: "member-1", prickleId: "p-done", checkin: { ...EMPTY_CHECKIN, intentionMet: 4, pleasantAfter: 4, energyAfter: 3 } }],
    });
    useClient();

    expect((await getUnloggedRecentPrickles()).map((p) => p.id)).toEqual(["p-both"]);
  });

  it("still answers from attendance when presence cannot be read", async () => {
    const recent = attended("p-att", at(5));
    repos = attendedDataset([recent]);
    vi.spyOn(repos.zoom, "participantEventsSince").mockRejectedValueOnce(new Error("database is down"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    useClient();

    expect((await getUnloggedRecentPrickles()).map((p) => p.id)).toEqual(["p-att"]);
  });
});

describe("dismissUnloggedPrickle", () => {
  it("records the dismissal for the acting member", async () => {
    repos = createInMemoryRepos(new InMemoryDataset({ prickles: [aPrickle("p1")] }));
    useClient();
    expect(await dismissUnloggedPrickle("p1")).toEqual({ success: true });
    expect(await repos.prickleActivity.dismissedAmong("checkout", "member-1", ["p1"])).toEqual(new Set(["p1"]));
    expect(await repos.prickleActivity.dismissedAmong("checkin", "member-1", ["p1"])).toEqual(new Set());
    expect(revalidatePath).toHaveBeenCalledWith("/dashboard");
    // The check-out's Slack DM closes too.
    expect(closeCheckinDmsAfterResponse).toHaveBeenCalledWith({ memberId: "member-1", prickleId: "p1", halves: ["checkout"] });
  });

  it("reports a database error", async () => {
    repos = createInMemoryRepos();
    vi.spyOn(repos.prickleActivity, "dismiss").mockRejectedValue(new Error("boom"));
    useClient();
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await dismissUnloggedPrickle("p1")).toEqual({ error: "Couldn't dismiss that prickle — please try again." });
    expect(closeCheckinDmsAfterResponse).not.toHaveBeenCalled();
  });

  it("rejects a missing prickle id", async () => {
    useClient();
    expect(await dismissUnloggedPrickle("")).toEqual({ error: "Invalid prickle" });
  });
});

describe("prickle labels name the host by display name", () => {
  it("on the dashboard's unlogged prickles", async () => {
    const start = new Date(Date.now() - 3 * 3600_000).toISOString();
    const row = attended("p-open", start);
    repos = createInMemoryRepos(
      new InMemoryDataset({
        members: [{ id: "mbr_AAAAAAAAAAA2", name: "Rosa May Fenwick", displayName: "Booker" }],
        prickleTypes: [SPRINT],
        prickles: [{ ...row.prickle, hostId: "mbr_AAAAAAAAAAA2" }],
        attendance: [row.attendance],
      }),
    );
    useClient();

    const [option] = await getUnloggedRecentPrickles();

    expect(option.label).toMatch(/Sprint with Booker$/);
  });

  it("on a prickle's progress entries (display name, else the legal name, else none)", async () => {
    const cases: [string | null, string | null, string][] = [
      ["Rosa May Fenwick", "Booker", "Tue, Oct 20 · 3:00 PM · Sprint with Booker"],
      ["Ann Example", null, "Tue, Oct 20 · 3:00 PM · Sprint with Ann"],
      [null, null, "Tue, Oct 20 · 3:00 PM · Sprint"],
    ];
    const labels: (string | null)[] = [];
    for (const [i, [name, displayName]] of cases.entries()) {
      const prickleId = `prkl_AAAAAAAAAAA${i + 1}`;
      repos = createInMemoryRepos(
        new InMemoryDataset({
          members: name ? [{ id: "mbr_AAAAAAAAAAA2", name, displayName }] : [],
          prickleTypes: [SPRINT],
          prickles: [
            { id: prickleId, typeId: SPRINT.id, hostId: name ? "mbr_AAAAAAAAAAA2" : null, title: null, startTime: "2026-10-20T15:00:00Z", endTime: "2026-10-20T16:00:00Z", source: "calendar", calendarEventId: null },
          ],
          writingProjects: [{ id: "wprj_AAAAAAAAAAA1", member_id: "member-1", title: "Novel", description: null, cover_asset_id: null, cover_url: null, external_id: null, phase: "drafting", show_on_profile: false, created_at: "2026-01-01T00:00:00Z" }],
          writingEntries: [loggedEntry("wpe_AAAAAAAAAAA1", prickleId, 1)],
        }),
      );
      const rows = await getMyEntriesForPrickle(prickleId);
      expect(rows[0].projectTitle).toBe("Novel");
      labels.push(rows[0].prickleLabel);
    }

    expect(labels).toEqual(cases.map((c) => c[2]));
  });

  it("has no entries for a prickle nothing was logged against", async () => {
    repos = createInMemoryRepos(new InMemoryDataset());
    expect(await getMyEntriesForPrickle("prkl_AAAAAAAAAAA9")).toEqual([]);
  });
});
