import { describe, it, expect } from "vitest";
import { buildZoomPinIndex, formatZoomMeetingId, normalizeZoomMeetingId, pricklesForMeeting } from "@/lib/zoom-pins";

describe("normalizeZoomMeetingId", () => {
  it("takes the meeting id from a Zoom link, whatever the host, path or password", () => {
    expect(normalizeZoomMeetingId("https://us06web.zoom.us/j/87101234567?pwd=abc123")).toBe("87101234567");
    expect(normalizeZoomMeetingId("https://example.zoom.us/j/87101234567")).toBe("87101234567");
    expect(normalizeZoomMeetingId("  https://zoom.us/wc/join/87101234567#success ")).toBe("87101234567");
    expect(normalizeZoomMeetingId("https://zoom.us/wc/87101234567/join")).toBe("87101234567");
    expect(normalizeZoomMeetingId("https://zoom.us/s/87101234567?zak=x")).toBe("87101234567");
  });

  it("reads the id as Zoom shows it, or as a number", () => {
    expect(normalizeZoomMeetingId("871 0123 4567")).toBe("87101234567");
    expect(normalizeZoomMeetingId("871-0123-4567")).toBe("87101234567");
    expect(normalizeZoomMeetingId("87101234567")).toBe("87101234567");
    expect(normalizeZoomMeetingId(87101234567)).toBe("87101234567");
  });

  it("returns null for what holds no meeting id, and never keeps a password", () => {
    expect(normalizeZoomMeetingId(null)).toBeNull();
    expect(normalizeZoomMeetingId(undefined)).toBeNull();
    expect(normalizeZoomMeetingId("")).toBeNull();
    expect(normalizeZoomMeetingId("   ")).toBeNull();
    expect(normalizeZoomMeetingId("https://zoom.us/my/some.name")).toBeNull();
    expect(normalizeZoomMeetingId("Writing room")).toBeNull();
    expect(normalizeZoomMeetingId("12345")).toBeNull();
    expect(normalizeZoomMeetingId("1234567890123456")).toBeNull();
    expect(normalizeZoomMeetingId("871 0123 45x7")).toBeNull();
    expect(normalizeZoomMeetingId("https://us06web.zoom.us/j/87101234567?pwd=abc123")).not.toContain("abc");
  });
});

describe("formatZoomMeetingId", () => {
  it("groups the digits the way Zoom shows them", () => {
    expect(formatZoomMeetingId("87101234567")).toBe("871 0123 4567");
    expect(formatZoomMeetingId("871012345")).toBe("871 01 2345");
    expect(formatZoomMeetingId("12345")).toBe("12345");
  });
});

describe("pricklesForMeeting", () => {
  const retreat = { id: "prkl_AAAAAAAAAAA1" };
  const noon = { id: "prkl_AAAAAAAAAAA2" };
  const evening = { id: "prkl_AAAAAAAAAAA3" };
  const overlapping = [retreat, noon, evening];
  const RETREAT_LINK = "87100000001";
  const MAIN_ROOM = "87100000002";

  it("leaves everything as it is when nothing is pinned", () => {
    const index = buildZoomPinIndex([]);
    expect(pricklesForMeeting(MAIN_ROOM, overlapping, index)).toEqual(overlapping);
    expect(pricklesForMeeting(null, overlapping, index)).toEqual(overlapping);
  });

  it("attaches a pinned meeting only to the prickles it is pinned to", () => {
    const index = buildZoomPinIndex([{ zoomMeetingId: RETREAT_LINK, prickleId: retreat.id }]);
    expect(pricklesForMeeting(RETREAT_LINK, overlapping, index)).toEqual([retreat]);
  });

  it("keeps a pinned meeting away from every prickle when none of its prickles overlaps", () => {
    const index = buildZoomPinIndex([{ zoomMeetingId: RETREAT_LINK, prickleId: "prkl_AAAAAAAAAAA9" }]);
    expect(pricklesForMeeting(RETREAT_LINK, overlapping, index)).toEqual([]);
  });

  it("keeps an unpinned meeting off a prickle that is pinned to another link, and on the rest", () => {
    const index = buildZoomPinIndex([{ zoomMeetingId: RETREAT_LINK, prickleId: retreat.id }]);
    expect(pricklesForMeeting(MAIN_ROOM, overlapping, index)).toEqual([noon, evening]);
  });

  it("lets a link pinned to two prickles attach to both, and a prickle with two links take either", () => {
    const index = buildZoomPinIndex([
      { zoomMeetingId: RETREAT_LINK, prickleId: retreat.id },
      { zoomMeetingId: RETREAT_LINK, prickleId: noon.id },
      { zoomMeetingId: MAIN_ROOM, prickleId: retreat.id },
    ]);
    expect(pricklesForMeeting(RETREAT_LINK, overlapping, index)).toEqual([retreat, noon]);
    expect(pricklesForMeeting(MAIN_ROOM, overlapping, index)).toEqual([retreat]);
  });

  it("compares meeting ids as digits, however the meeting id is written", () => {
    const index = buildZoomPinIndex([{ zoomMeetingId: "871 0000 0001", prickleId: retreat.id }]);
    expect(pricklesForMeeting(RETREAT_LINK, overlapping, index)).toEqual([retreat]);
    expect(pricklesForMeeting(Number(RETREAT_LINK), overlapping, index)).toEqual([retreat]);
  });

  it("ignores a pin whose meeting id is not a meeting id", () => {
    const index = buildZoomPinIndex([{ zoomMeetingId: "not-an-id", prickleId: retreat.id }]);
    expect(pricklesForMeeting(MAIN_ROOM, overlapping, index)).toEqual(overlapping);
  });
});
