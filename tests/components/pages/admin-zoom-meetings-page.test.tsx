// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { ADMIN_USER, expectRedirect, renderServerPage, resetServerPageMocks, signInAs } from "@/tests/helpers/server-page";
import { InMemoryDataset } from "@/lib/data/in-memory";
import { createInMemoryRepos } from "@/lib/data/repos";

vi.mock("next/navigation", () => import("@/tests/helpers/server-page").then((m) => m.nextNavigationModule));
vi.mock("@/lib/auth", () => import("@/tests/helpers/server-page").then((m) => m.authModule));
vi.mock("@/lib/supabase/server", () => import("@/tests/helpers/server-page").then((m) => m.supabaseServerModule));
const adminPage = vi.hoisted(() => ({ allowed: true }));
vi.mock("@/lib/admin-auth", async () => {
  const { redirect } = await import("@/tests/helpers/server-page");
  return {
    requirePermission: vi.fn(async () => {
      if (!adminPage.allowed) redirect("/no-access");
    }),
  };
});
vi.mock("@/lib/timezone", () => ({ getViewerTimeZone: async () => "America/New_York" }));
let data = new InMemoryDataset();
let repos = createInMemoryRepos();
vi.mock("@/lib/data/repos", async () => ({
  ...(await vi.importActual<typeof import("@/lib/data/repos")>("@/lib/data/repos")),
  createRepos: () => repos,
}));
vi.mock("@/app/(admin)/admin/hygiene/zoom-meetings/actions", () => ({ decideZoomMeetings: vi.fn() }));

import ZoomMeetingsPage from "@/app/(admin)/admin/hygiene/zoom-meetings/page";

beforeEach(() => {
  resetServerPageMocks();
  signInAs(ADMIN_USER);
  adminPage.allowed = true;
  data = new InMemoryDataset();
  repos = createInMemoryRepos(data);
});

describe("Zoom meetings review page", () => {
  it("is for admins only", async () => {
    adminPage.allowed = false;

    await expectRedirect(ZoomMeetingsPage, { searchParams: Promise.resolve({}) }, "/no-access");
  });

  it("says there is nothing to review when every account keeps its meetings", async () => {
    await renderServerPage(ZoomMeetingsPage, { searchParams: Promise.resolve({}) });

    expect(screen.getByRole("heading", { name: "Zoom Meetings" })).toBeInTheDocument();
    expect(screen.getByText(/nothing to review/)).toBeInTheDocument();
  });

  it("lists the meetings of an excluded account, with the account's label and none of the primary account's", async () => {
    const second = await repos.zoom.createAccount({ slug: "secondary", label: "Staff personal account", hostEmail: null, defaultPolicy: "exclude", credentialsPrefix: "ZOOM_SECONDARY" });
    const base = { meeting_id: "111", end_time: null, data: {} };
    await repos.zoom.upsertMeeting({ ...base, zoom_account: second.id, meeting_uuid: "uuid-1", topic: "Dentist call", start_time: "2026-10-01T15:00:00Z" });
    await repos.zoom.upsertMeeting({ ...base, meeting_uuid: "uuid-2", topic: "Morning Writing", start_time: "2026-10-01T13:00:00Z" });

    await renderServerPage(ZoomMeetingsPage, { searchParams: Promise.resolve({}) });

    expect(screen.getByText(/Accounts reviewed here: Staff personal account/)).toBeInTheDocument();
    expect(screen.getAllByText("Staff personal account").length).toBeGreaterThan(0);
    expect(screen.getByText("Dentist call")).toBeInTheDocument();
    expect(screen.queryByText("Morning Writing")).not.toBeInTheDocument();
  });

  describe("for one Zoom meeting id", () => {
    const calendarPrickle = (id: string, title: string | null, hour: number) => ({
      id,
      typeId: "ptyp_Sprint0000001",
      hostId: null,
      title,
      startTime: `2026-10-01T${hour}:00:00Z`,
      endTime: `2026-10-01T${hour + 1}:00:00Z`,
      source: "calendar",
      calendarEventId: null,
    });
    const seed = async (state: "kept" | "ignored") => {
      const second = await repos.zoom.createAccount({ slug: "secondary", label: "Staff personal account", hostEmail: null, defaultPolicy: "exclude", credentialsPrefix: "ZOOM_SECONDARY" });
      await repos.zoom.upsertMeeting({ meeting_id: "87100000001", end_time: "2026-10-01T16:00:00Z", data: {}, zoom_account: second.id, meeting_uuid: "uuid-retreat", topic: "Retreat room", start_time: "2026-10-01T14:00:00Z" });
      await repos.zoom.upsertMeeting({ meeting_id: "87100000002", end_time: "2026-10-05T16:00:00Z", data: {}, zoom_account: second.id, meeting_uuid: "uuid-other", topic: "Other room", start_time: "2026-10-05T15:00:00Z" });
      await repos.zoom.setDecision({ zoomAccount: second.id, scope: "instance", zoomKey: "uuid-retreat", decision: state, decidedBy: null });
    };

    it("links a kept meeting to the calendar prickle it is pinned to and to the Pop-Up Prickle made from it", async () => {
      data.prickleTypes = [{ id: "ptyp_Sprint0000001", name: "Writing sprint", normalizedName: "writing-sprint", purpose: "writing", requiresHost: false, soloTaskFriendly: false, listedInEvents: false, announcedPublicly: false, guestsAllowed: false }];
      data.prickles = [
        calendarPrickle("prkl_Pinned0000001", "Retreat day", 14),
        calendarPrickle("prkl_NotPinned0001", "Parallel session", 15),
        { ...calendarPrickle("prkl_PopUp0000001", null, 14), source: "zoom", zoomMeetingUuid: "uuid-retreat" },
      ];
      await seed("kept");
      await repos.zoom.addMeetingPin({ zoomMeetingId: "87100000001", prickleId: "prkl_Pinned0000001", createdBy: null });

      await renderServerPage(ZoomMeetingsPage, { searchParams: Promise.resolve({ meeting: "87100000001" }) });

      expect(screen.getByRole("link", { name: "Retreat day" })).toHaveAttribute("href", "/admin/prickles/prkl_Pinned0000001");
      expect(screen.getByRole("link", { name: "Writing sprint" })).toHaveAttribute("href", "/admin/prickles/prkl_PopUp0000001");
      expect(screen.queryByRole("link", { name: "Parallel session" })).not.toBeInTheDocument();
      expect(screen.queryByText("Other room")).not.toBeInTheDocument();
      expect(screen.getByRole("link", { name: "Show all meetings" })).toHaveAttribute("href", "/admin/hygiene/zoom-meetings");
    });

    it("shows no link for a meeting that is not kept", async () => {
      await seed("ignored");

      await renderServerPage(ZoomMeetingsPage, { searchParams: Promise.resolve({ meeting: "87100000001" }) });

      expect(screen.getByText("Retreat room")).toBeInTheDocument();
      expect(screen.getByText("Not kept")).toBeInTheDocument();
    });

    it("ignores a meeting id that is not digits and lists the undecided meetings as usual", async () => {
      await seed("kept");

      await renderServerPage(ZoomMeetingsPage, { searchParams: Promise.resolve({ meeting: "<script>" }) });

      expect(screen.queryByRole("link", { name: "Show all meetings" })).not.toBeInTheDocument();
      expect(screen.getByText("Other room")).toBeInTheDocument();
      expect(screen.queryByText("Retreat room")).not.toBeInTheDocument();
    });
  });
});
