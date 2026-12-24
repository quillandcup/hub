// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render } from "@testing-library/react";
import AttendanceListTable from "@/components/AttendanceListTable";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
const { scrollIntoView } = vi.hoisted(() => ({ scrollIntoView: vi.fn() }));
vi.mock("@/lib/scroll-to-element", () => ({ scrollToElement: scrollIntoView }));

const row = (id: string, join: string) => ({
  id,
  join_time: join,
  leave_time: new Date(new Date(join).getTime() + 3600000).toISOString(),
  prickles: { id: `p-${id}`, host: null, prickle_types: { name: "Pop-Up Prickle" } },
});
const ATTENDANCE = [row("a1", "2026-10-05T15:00:00Z"), row("a2", "2026-11-02T15:00:00Z")];

const table = (activeListDateKey: string | undefined) => (
  <AttendanceListTable attendance={ATTENDANCE} timezone="UTC" activeListDateKey={activeListDateKey} memberId="m1" />
);

describe("AttendanceListTable scrolling", () => {
  beforeEach(() => scrollIntoView.mockClear());

  it("does not scroll the page when it first loads", () => {
    render(table("11/02/2026"));
    expect(scrollIntoView).not.toHaveBeenCalled();
  });

  it("scrolls to a date section when the active date changes afterwards", () => {
    const { rerender } = render(table("11/02/2026"));
    rerender(table("10/05/2026"));
    expect(scrollIntoView).toHaveBeenCalledTimes(1);
    expect(scrollIntoView).toHaveBeenCalledWith(expect.any(HTMLElement), { block: "start", smooth: true });
  });
});
