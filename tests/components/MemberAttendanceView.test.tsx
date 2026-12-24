// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import MemberAttendanceView from "@/components/MemberAttendanceView";
import { tooltipTexts } from "@/tests/helpers/tooltip";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));

const record = (id: string, host: { id: string; name: string; display_name: string | null }) => ({
  id,
  join_time: "2026-10-05T15:00:00Z",
  leave_time: "2026-10-05T16:00:00Z",
  prickles: { id: `p-${id}`, host, start_time: "2026-10-05T15:00:00Z", end_time: "2026-10-05T16:00:00Z", prickle_types: { name: "Midnight Crew" } },
});

describe("MemberAttendanceView (admin member page)", () => {
  it("names each prickle's host by display name, falling back to the legal name", async () => {
    render(
      <MemberAttendanceView
        member={{ id: "mbr_AAAAAAAAAAA1" }}
        attendanceRecords={[
          record("a1", { id: "mbr_AAAAAAAAAAA2", name: "Rosa May Fenwick", display_name: "Booker" }),
          record("a2", { id: "mbr_AAAAAAAAAAA3", name: "Ann Example", display_name: null }),
        ]}
        userTimezonePreference="America/New_York"
        memberBasePath="/admin/members"
      />
    );

    await userEvent.click(screen.getByRole("button", { name: "List" }));

    expect(screen.getAllByRole("link", { name: "Booker" }).length).toBeGreaterThan(0);
    expect(screen.getAllByRole("link", { name: "Ann Example" }).length).toBeGreaterThan(0);
    expect(screen.queryByText("Rosa May Fenwick")).not.toBeInTheDocument();
  });

  it("sorts the list by the host's display name", async () => {
    render(
      <MemberAttendanceView
        member={{ id: "mbr_AAAAAAAAAAA1" }}
        attendanceRecords={[
          record("a1", { id: "mbr_AAAAAAAAAAA2", name: "Aaa Example", display_name: "Zed E" }),
          record("a2", { id: "mbr_AAAAAAAAAAA3", name: "Zzz Example", display_name: "Abe E" }),
        ]}
        userTimezonePreference="America/New_York"
        memberBasePath="/admin/members"
      />
    );

    await userEvent.click(screen.getByRole("button", { name: "List" }));
    await userEvent.click(screen.getByText("Host"));

    const hosts = screen.getAllByRole("link").map((l) => l.textContent).filter((t) => t === "Abe E" || t === "Zed E");
    expect(hosts).toEqual(["Abe E", "Zed E"]);
  });
});

describe("MemberAttendanceView calendar", () => {
  it("shows a prickle's type in its day, with the full name as a tooltip", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-10-15T16:00:00Z"));
    try {
      render(
        <MemberAttendanceView
          member={{ id: "mbr_AAAAAAAAAAA1" }}
          attendanceRecords={[record("a1", { id: "mbr_AAAAAAAAAAA2", name: "Ann Example", display_name: null })]}
          userTimezonePreference="America/New_York"
          memberBasePath="/admin/members"
        />
      );
      expect(screen.getAllByText("Midnight Crew").length).toBeGreaterThan(0);
      expect(tooltipTexts().map((t) => t.text)).toContain("Midnight Crew");
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("MemberAttendanceView timezone selector", () => {
  it("shows the member's own zone when it isn't a preset", () => {
    render(
      <MemberAttendanceView
        member={{ id: "mbr_AAAAAAAAAAA1" }}
        attendanceRecords={[]}
        userTimezonePreference="America/Costa_Rica"
        memberBasePath="/admin/members"
      />
    );
    expect(screen.getByRole("combobox")).toHaveValue("America/Costa_Rica");
    expect(screen.getByRole("option", { name: "Costa Rica" })).toBeInTheDocument();
  });
});
