import { describe, it, expect, beforeEach, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/lib/supabase/api-auth", () => ({ requireApiPermission: vi.fn() }));
vi.mock("@/lib/data/server", () => ({ getServiceRepos: vi.fn() }));
vi.mock("@/lib/event-zoom-attendance", () => ({ findZoomAttendeesForEvent: vi.fn() }));

import { GET } from "@/app/api/admin/events/[id]/zoom-attendees/route";
import { requireApiPermission } from "@/lib/supabase/api-auth";
import { getServiceRepos } from "@/lib/data/server";
import { findZoomAttendeesForEvent } from "@/lib/event-zoom-attendance";

const params = { params: Promise.resolve({ id: "evt_AAAAAAAAAAA1" }) };
const request = () => new NextRequest("http://localhost/api/admin/events/x/zoom-attendees");

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireApiPermission).mockResolvedValue({ user: { id: "u" }, forbidden: false, supabase: {} } as never);
  vi.mocked(getServiceRepos).mockReturnValue({ events: { byId: vi.fn().mockResolvedValue({ id: "evt_AAAAAAAAAAA1" }) } } as never);
  vi.mocked(findZoomAttendeesForEvent).mockResolvedValue({ hasZoomAttendance: true, minMinutes: 5, attendees: [], briefly: 0 });
});

describe("GET /api/admin/events/[id]/zoom-attendees", () => {
  it("needs events.manage, answers 401 signed out and 403 without it, and reads nothing", async () => {
    vi.mocked(requireApiPermission).mockResolvedValueOnce({ user: null } as never);
    expect((await GET(request(), params)).status).toBe(401);
    vi.mocked(requireApiPermission).mockResolvedValueOnce({ user: { id: "u" }, forbidden: true } as never);
    expect((await GET(request(), params)).status).toBe(403);

    expect(requireApiPermission).toHaveBeenCalledWith(expect.anything(), "events.manage");
    expect(getServiceRepos).not.toHaveBeenCalled();
  });

  it("returns the Zoom attendees read with the service role", async () => {
    const serviceRepos = { events: { byId: vi.fn().mockResolvedValue({ id: "evt_AAAAAAAAAAA1" }) } };
    vi.mocked(getServiceRepos).mockReturnValue(serviceRepos as never);

    const res = await GET(request(), params);

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ hasZoomAttendance: true, minMinutes: 5, attendees: [], briefly: 0 });
    expect(findZoomAttendeesForEvent).toHaveBeenCalledWith(serviceRepos, "evt_AAAAAAAAAAA1");
  });

  it("answers 404 for an unknown event", async () => {
    vi.mocked(getServiceRepos).mockReturnValue({ events: { byId: vi.fn().mockResolvedValue(null) } } as never);
    expect((await GET(request(), params)).status).toBe(404);
  });

  it("answers 500 when the read fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(findZoomAttendeesForEvent).mockRejectedValue(new Error("boom"));
    expect((await GET(request(), params)).status).toBe(500);
  });
});
