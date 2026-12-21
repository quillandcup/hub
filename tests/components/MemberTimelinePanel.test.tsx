// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen } from "@testing-library/react";
import MemberTimelinePanel from "@/app/(admin)/admin/members/[id]/MemberTimelinePanel";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => {}, refresh: () => {} }),
}));

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-09-06T00:00:00Z"));
});

afterEach(() => {
  vi.useRealTimers();
});

describe("MemberTimelinePanel", () => {
  it("shows 'upcoming' instead of a negative duration for a segment queued behind a future-dated hiatus return", () => {
    render(
      <MemberTimelinePanel
        memberId="m1"
        hiatusHistory={[
          { id: "h1", start_date: "2026-07-20", end_date: "2026-10-18", reason: "travel", notes: null },
        ]}
        membershipHistory={[{ created_at_kajabi: "2024-01-01T00:00:00Z", derived_end_at: null, status: "active" }]}
      />
    );

    expect(screen.getByText("upcoming")).toBeInTheDocument();
    expect(screen.queryByText(/^-\d+ days?/)).not.toBeInTheDocument();
  });

  it("displays a hiatus's stored calendar date, not a day shifted by the viewer's timezone", () => {
    // member_hiatus_history.start_date/end_date are DATE columns (no
    // time-of-day) — `new Date("2026-07-21")` parses as UTC midnight, which
    // renders as the *previous* day in any timezone behind UTC (reproduced
    // live: a hiatus stored as 2026-07-21 showed as "Jul 20, 2026"). The
    // expected strings are built the same way parseDateOnly does (local
    // Y/M/D), so this assertion holds regardless of the machine's timezone.
    render(
      <MemberTimelinePanel
        memberId="m1"
        hiatusHistory={[
          { id: "h1", start_date: "2026-07-21", end_date: "2026-10-19", reason: null, notes: null },
        ]}
        membershipHistory={[]}
      />
    );

    const expectedStart = new Date(2026, 6, 21).toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
    });
    const expectedEnd = new Date(2026, 9, 19).toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
    });

    expect(screen.getByText(`${expectedStart} → ${expectedEnd}`)).toBeInTheDocument();
  });

  it("shows a membership's start as the Eastern day, whatever zone the server or browser runs in", () => {
    // 02:30 UTC on 10 March is 22:30 on 9 March in Eastern. The server (UTC) and an Eastern browser used to
    // print different days for it, which React reports as a hydration mismatch (#418) on the member page.
    render(
      <MemberTimelinePanel
        memberId="m1"
        hiatusHistory={[]}
        membershipHistory={[{ created_at_kajabi: "2026-03-10T02:30:00Z", derived_end_at: "2026-06-10T02:30:00Z", status: "active" }]}
      />
    );

    expect(screen.getByText("Mar 9, 2026 → Jun 9, 2026")).toBeInTheDocument();
  });

  it("renders a muted gap row for a stretch with no membership, hiatus, or program coverage", () => {
    render(
      <MemberTimelinePanel
        memberId="m1"
        hiatusHistory={[]}
        membershipHistory={[
          { created_at_kajabi: "2022-09-29T00:00:00Z", derived_end_at: "2023-01-29T00:00:00Z", status: "cancelled" },
          { created_at_kajabi: "2023-06-15T00:00:00Z", derived_end_at: "2024-01-17T00:00:00Z", status: "cancelled" },
        ]}
      />
    );

    expect(screen.getByText(/not a member/)).toBeInTheDocument();
    expect(screen.getAllByText("Membership")).toHaveLength(2);
  });

  it("shows the program name alongside Membership when a program enrollment overlaps a real subscription", () => {
    render(
      <MemberTimelinePanel
        memberId="m1"
        hiatusHistory={[]}
        membershipHistory={[{ created_at_kajabi: "2023-05-06T00:00:00Z", derived_end_at: null, status: "active" }]}
        programOverrides={[{ id: "p1", starts_at: "2026-01-01", expires_at: "2026-07-01", reason: "180 Program" }]}
      />
    );

    expect(screen.getByText(/Membership \+ 180 Program/)).toBeInTheDocument();
    // Three segments (before/during/after the program) — all still "active",
    // since the membership must never look like it ended just because a
    // concurrent program did.
    expect(screen.getAllByText("active")).toHaveLength(3);
  });

  it("shows Edit and Delete on a hiatus, and none of the controls when read-only", () => {
    const props = {
      memberId: "m1",
      hiatusHistory: [{ id: "h1", start_date: "2026-07-21", end_date: "2026-10-19", reason: null, notes: null }],
      membershipHistory: [],
    };
    const { unmount } = render(<MemberTimelinePanel {...props} />);
    expect(screen.getByRole("button", { name: "Edit" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Delete" })).toBeInTheDocument();
    unmount();

    render(<MemberTimelinePanel {...props} readOnly />);
    expect(screen.queryByRole("button", { name: "Edit" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Delete" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Start Hiatus" })).not.toBeInTheDocument();
  });
});
