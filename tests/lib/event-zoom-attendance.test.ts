import { describe, expect, it } from "vitest";
import { InMemoryDataset } from "@/lib/data/in-memory";
import { createInMemoryRepos } from "@/lib/data/repos";
import { findZoomAttendeesForEvent, MIN_ZOOM_MINUTES } from "@/lib/event-zoom-attendance";
import { eventSeed } from "@/tests/helpers/event-fixtures";

const EVENT = "evt_AAAAAAAAAAA1";
const PRICKLE = "prkl_AAAAAAAAAAA1";
const OFFER = "offer_full";
const [ADA, BO, CY, DI, HOST] = ["mbr_AAAAAAAAAAA1", "mbr_AAAAAAAAAAA2", "mbr_AAAAAAAAAAA3", "mbr_AAAAAAAAAAA4", "mbr_AAAAAAAAAAA5"];

const T0 = Date.parse("2097-01-10T15:00:00Z");
const MIN = 60_000;
const stay = (id: string, memberId: string, fromMin: number, toMin: number, prickleId = PRICKLE) => ({
  id,
  memberId,
  prickleId,
  joinTime: new Date(T0 + fromMin * MIN).toISOString(),
  leaveTime: new Date(T0 + toMin * MIN).toISOString(),
});

const purchase = (over: Record<string, unknown> = {}) => ({
  kajabi_purchase_id: "p1",
  kajabi_customer_id: "c1",
  kajabi_offer_id: OFFER,
  amount_in_cents: 5000,
  created_at_kajabi: "2097-01-01T12:00:00Z",
  deactivated_at: null,
  ...over,
});

function repos(over: Record<string, unknown> = {}, host: string | null = null) {
  return createInMemoryRepos(
    new InMemoryDataset({
      ...eventSeed([{ id: EVENT, title: "Virtual Retreat", slug: "virtual-retreat", prickleId: PRICKLE, hostId: host }]),
      members: [
        { id: ADA, name: "Ada Example", displayName: "Ada E", email: "ada@example.com", status: "active" },
        { id: BO, name: "Bo Example", email: "bo@example.com", status: "active" },
        { id: CY, name: "Cy Example", email: "cy@example.com", status: "active" },
        { id: DI, name: "Di Example", email: "di@example.com", status: "active" },
        { id: HOST, name: "Hana Example", email: "hana@example.com", status: "active" },
      ],
      kajabiOffers: [{ kajabi_offer_id: OFFER, name: "Virtual Retreat" }],
      kajabiCustomers: [{ kajabi_customer_id: "c1", email: "ada@example.com" }],
      eventOffers: [{ event_id: EVENT, kajabi_offer_id: OFFER }],
      kajabiPurchases: [purchase()],
      attendance: [stay("a1", ADA, 0, 60), stay("a2", BO, 0, 90)],
      ...over,
    } as never),
  );
}

describe("findZoomAttendeesForEvent", () => {
  it("hides the section when nobody was recorded in the Zoom room", async () => {
    expect(await findZoomAttendeesForEvent(repos({ attendance: [] }), EVENT)).toEqual({ hasZoomAttendance: false, minMinutes: MIN_ZOOM_MINUTES, attendees: [], briefly: 0 });
  });

  it("marks a buyer as having bought a ticket and the others as not recorded", async () => {
    const result = await findZoomAttendeesForEvent(repos(), EVENT);

    expect(result.hasZoomAttendance).toBe(true);
    expect(result.attendees.map((a) => [a.member_name, a.member_real_name, a.bought_ticket, a.minutes, a.is_host])).toEqual([
      ["Ada E", "Ada Example", true, 60, false],
      ["Bo Example", null, false, 90, false],
    ]);
  });

  it("counts a member with two attendance rows once, adding up their time", async () => {
    const result = await findZoomAttendeesForEvent(repos({ attendance: [stay("a1", BO, 0, 20), stay("a2", BO, 30, 55)] }), EVENT);

    expect(result.attendees).toHaveLength(1);
    expect(result.attendees[0]).toMatchObject({ member_id: BO, minutes: 45 });
  });

  it("leaves out members already on the roster, but still says the event has Zoom attendance", async () => {
    const result = await findZoomAttendeesForEvent(repos({ eventAttendees: [{ event_id: EVENT, member_id: ADA }, { event_id: EVENT, member_id: BO }] }), EVENT);

    expect(result).toMatchObject({ hasZoomAttendance: true, attendees: [] });
  });

  it("skips those in the room for less than the minimum and says how many", async () => {
    const result = await findZoomAttendeesForEvent(repos({ attendance: [stay("a1", ADA, 0, MIN_ZOOM_MINUTES - 1), stay("a2", BO, 0, MIN_ZOOM_MINUTES), stay("a3", CY, 0, 0)] }), EVENT);

    expect(result.attendees.map((a) => a.member_id)).toEqual([BO]);
    expect(result.briefly).toBe(2);
  });

  it("ignores attendance at other prickles", async () => {
    const result = await findZoomAttendeesForEvent(repos({ attendance: [stay("a1", DI, 0, 60, "prkl_AAAAAAAAAAA9")] }), EVENT);

    expect(result.hasZoomAttendance).toBe(false);
  });

  it("flags the prickle's host", async () => {
    const result = await findZoomAttendeesForEvent(repos({ attendance: [stay("a1", HOST, 0, 120), stay("a2", BO, 0, 60)] }, HOST), EVENT);

    expect(result.attendees.map((a) => [a.member_id, a.is_host])).toEqual([[BO, false], [HOST, true]]);
  });

  it("is not a buyer when the purchase was deactivated", async () => {
    const result = await findZoomAttendeesForEvent(repos({ kajabiPurchases: [purchase({ deactivated_at: "2097-01-02T12:00:00Z" })] }), EVENT);

    expect(result.attendees.find((a) => a.member_id === ADA)?.bought_ticket).toBe(false);
  });

  it("says nothing for an unknown event", async () => {
    expect((await findZoomAttendeesForEvent(repos(), "evt_AAAAAAAAAAA9")).hasZoomAttendance).toBe(false);
  });
});
