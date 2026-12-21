// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";

vi.mock("recharts", () => ({
  ResponsiveContainer: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  BarChart: ({ data }: { data: { start: string; total: number }[] }) => (
    <div data-testid="bars">{data.map((d) => `${d.start}=${d.total}`).join(",")}</div>
  ),
  Bar: () => null, XAxis: () => null, YAxis: () => null, CartesianGrid: () => null, Tooltip: () => null,
}));

import MyPrickleTime from "@/components/MyPrickleTime";

const minutes = [
  { date: "2025-11-10", writing: 45, all: 45 },
  { date: "2026-02-03", writing: 60, all: 80 },
];

describe("MyPrickleTime", () => {
  it("says what shows up here when there is no attendance yet", () => {
    render(<MyPrickleTime minutesByDay={[]} today="2026-12-20" />);
    expect(screen.getByText(/after your first prickle/)).toBeTruthy();
    expect(screen.queryByTestId("bars")).toBeNull();
  });

  it("starts on this year, by month, up to today, with empty months as 0", () => {
    render(<MyPrickleTime minutesByDay={minutes} today="2026-04-15" />);
    expect(screen.getByTestId("bars").textContent).toBe("2026-01-01=0,2026-02-01=80,2026-03-01=0,2026-04-01=0");
  });

  it("can show all time from the first prickle, and writing only", () => {
    render(<MyPrickleTime minutesByDay={minutes} today="2026-02-20" />);
    fireEvent.change(screen.getByLabelText("Date range"), { target: { value: "all" } });
    fireEvent.change(screen.getByLabelText("Which prickles"), { target: { value: "writing" } });
    expect(screen.getByTestId("bars").textContent).toBe("2025-11-01=45,2025-12-01=0,2026-01-01=0,2026-02-01=60");
  });
});
