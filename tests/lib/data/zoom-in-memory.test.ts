import { InMemoryDataset } from "@/lib/data/in-memory";
import { InMemoryZoomRepository } from "@/lib/data/zoom";
import { primaryZoomAccountRow } from "@/lib/zoom-accounts";
import { defineZoomContract } from "@/tests/helpers/zoom-contract";

defineZoomContract("InMemoryZoomRepository", () => {
  const data = new InMemoryDataset();
  let n = 0;
  return {
    repo: () => new InMemoryZoomRepository(data),
    unique: (label) => `zoom-${label}-${++n}`,
    members: ["mbr_AAAAAAAAAAA1", "mbr_AAAAAAAAAAA2"],
    prickles: ["prkl_AAAAAAAAAAA1", "prkl_AAAAAAAAAAA2"],
    prickleWindows: [
      { start: "2097-09-01T09:00:00.000Z", end: "2097-09-01T10:00:00.000Z" },
      { start: "2097-09-01T10:00:00.000Z", end: "2097-09-01T11:00:00.000Z" },
    ],
    typeName: "Zoom Contract",
    makePopUp: async (meetingUuid) => {
      const id = `prkl_POPUP${++n}`;
      data.prickles.push({ id, typeId: "ptyp_ZoomContract", hostId: null, title: null, startTime: "2097-07-02T09:00:00.000Z", endTime: "2097-07-02T10:00:00.000Z", source: "zoom", calendarEventId: null, zoomMeetingUuid: meetingUuid });
      return id;
    },
    clear: async () => {
      data.prickleTypes = [
        { id: "ptyp_ZoomContract", name: "Zoom Contract", normalizedName: "zoom-contract", purpose: "writing", requiresHost: false, soloTaskFriendly: false, listedInEvents: false, announcedPublicly: false, guestsAllowed: false },
      ];
      data.prickles = ["prkl_AAAAAAAAAAA1", "prkl_AAAAAAAAAAA2"].map((id, i) => ({
        id,
        typeId: "ptyp_ZoomContract",
        hostId: null,
        title: null,
        startTime: `2097-09-01T${String(9 + i).padStart(2, "0")}:00:00.000Z`,
        endTime: `2097-09-01T${String(10 + i).padStart(2, "0")}:00:00.000Z`,
        source: "calendar",
        calendarEventId: null,
      }));
      data.zoomAttendees = [];
      data.zoomMeetings = [];
      data.ignoredZoomNames = [];
      data.ignoredZoomAppearances = [];
      data.ambiguousZoomNames = [];
      data.zoomParticipantEvents = [];
      data.zoomChatMessages = [];
      data.zoomDecisions = [];
      data.zoomMeetingPins = [];
      data.zoomAccounts = [primaryZoomAccountRow()];
      data.joinSettings = [];
    },
    seedAmbiguousName: async ({ zoomName, zoomEmail, candidates, status = "unresolved", resolvedMemberId }) => {
      data.ambiguousZoomNames.push({
        id: crypto.randomUUID(),
        zoom_name: zoomName,
        zoom_email: zoomEmail,
        candidate_member_ids: candidates,
        status,
        resolved_member_id: resolvedMemberId ?? null,
        first_seen_at: null,
        last_seen_at: null,
        occurrence_count: 1,
        notes: null,
        created_at: null,
        updated_at: null,
      });
    },
    ambiguousNamed: async (zoomName) =>
      data.ambiguousZoomNames
        .filter((r) => r.zoom_name === zoomName)
        .map(({ zoom_email, status, resolved_member_id, candidate_member_ids }) => ({ zoom_email, status, resolved_member_id, candidate_member_ids })),
  };
});
