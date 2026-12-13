import { describe, it, expect } from "vitest";
import { InMemoryDataset } from "@/lib/data/in-memory";
import { createInMemoryRepos } from "@/lib/data/repos";
import { loadCalendarFeedEvents } from "@/lib/calendar-feed";

// A commitment expects a session every week. A member who committed to a monthly series (the picker
// used to offer them) got a tentative placeholder in every empty week of her calendar feed.

const ET = "America/New_York";
const MEMBER = "m1";
const type = (id: string, name: string) => ({ id, name, normalizedName: id, purpose: "mixed", requiresHost: false, soloTaskFriendly: false, listedInEvents: false, announcedPublicly: false, guestsAllowed: false });
const prickle = (id: string, typeId: string, start: string) => ({
  id, typeId, hostId: null, title: null, startTime: start, endTime: new Date(new Date(start).getTime() + 3600_000).toISOString(), source: "calendar", calendarEventId: null,
});

// Monday 2026-12-07, 10:00 ET. The commitment runs Mondays 8:00 PM ET, Nov 20 to Dec 17 (Nov 23, 30, Dec 7, 14).
const NOW = new Date("2026-12-07T15:00:00.000Z");
const commitment = (typeId: string) => ({
  id: "pcmt_AAAAAAAAAAA1", memberId: MEMBER, startDate: "2026-11-20", weeks: 4,
  slots: [{ typeId, dayOfWeek: 1, startTimeLocal: "20:00", timezone: ET }],
});

async function feedFor(typeId: string, prickles: ReturnType<typeof prickle>[]) {
  const dataset = new InMemoryDataset({
    members: [{ id: MEMBER, name: "Member One Example" }],
    prickleTypes: [type("t-monthly", "Monthly Goal Review"), type("t-weekly", "Progress Prickle")],
    prickles,
    prickleCommitments: [commitment(typeId)],
  });
  return loadCalendarFeedEvents(createInMemoryRepos(dataset), MEMBER, "https://hub.example.com", NOW);
}

describe("calendar feed: commitments to a series that is not weekly", () => {
  // First Mondays at 8 PM ET: Oct 5 (EDT), Nov 2 and Nov 30 (EST).
  const monthly = [
    prickle("g1", "t-monthly", "2026-10-06T00:00:00.000Z"),
    prickle("g2", "t-monthly", "2026-11-03T01:00:00.000Z"),
    prickle("g3", "t-monthly", "2026-12-01T01:00:00.000Z"),
  ];

  it("shows the monthly session that ran, with no placeholder for the empty weeks", async () => {
    const events = await feedFor("t-monthly", monthly);
    expect(events.map((e) => e.start.toISOString())).toEqual(["2026-12-01T01:00:00.000Z"]);
    expect(events.some((e) => e.status === "TENTATIVE")).toBe(false);
  });

  it("still shows a placeholder for a weekly series whose session is not on the schedule yet", async () => {
    const weekly = ["2026-11-24", "2026-12-01", "2026-12-08"].map((day, i) => prickle(`w${i}`, "t-weekly", `${day}T01:00:00.000Z`));
    const events = await feedFor("t-weekly", weekly);
    const tentative = events.filter((e) => e.status === "TENTATIVE");
    expect(tentative.map((e) => e.start.toISOString())).toEqual(["2026-12-15T01:00:00.000Z"]);
  });
});
