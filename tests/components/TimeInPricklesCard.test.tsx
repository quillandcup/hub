// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";

vi.mock("recharts", () => ({
  ResponsiveContainer: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  BarChart: ({ data }: { data: { start: string; total: number }[] }) => (
    <div data-testid="bars">{data.map((d) => `${d.start}=${d.total}`).join(",")}</div>
  ),
  Bar: () => null, XAxis: () => null, YAxis: () => null, CartesianGrid: () => null, Tooltip: () => null,
  Cell: () => null, ReferenceLine: () => null,
}));

import { TimeInPricklesCard } from "@/app/(admin)/admin/stats/CommunityStatsCharts";

const minutes = [
  { date: "2026-01-10", writing: 60, all: 90 },
  { date: "2026-03-02", writing: 30, all: 30 },
];

describe("TimeInPricklesCard", () => {
  it("shows one bar per month in the range, quiet months as 0", () => {
    render(<TimeInPricklesCard minutesByDay={minutes} from="2026-01-01" to="2026-04-30" />);
    expect(screen.getByTestId("bars").textContent).toBe(
      "2026-01-01=90,2026-02-01=0,2026-03-01=30,2026-04-01=0"
    );
  });

  it("switches to writing prickles only and to weeks", () => {
    render(<TimeInPricklesCard minutesByDay={minutes} from="2026-01-01" to="2026-01-31" />);
    fireEvent.change(screen.getByLabelText("Which prickles"), { target: { value: "writing" } });
    fireEvent.change(screen.getByLabelText("Group by"), { target: { value: "week" } });
    const bars = screen.getByTestId("bars").textContent ?? "";
    expect(bars).toContain("2026-01-04=60");
    expect(bars.split(",").length).toBeGreaterThanOrEqual(4);
  });

  it("says how many hours the range holds", () => {
    const { container } = render(<TimeInPricklesCard minutesByDay={minutes} from="2026-01-01" to="2026-04-30" />);
    expect(container.textContent).toContain("2 hours (120 minutes) in this range");
  });
});
