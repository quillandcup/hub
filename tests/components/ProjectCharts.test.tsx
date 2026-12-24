// @vitest-environment jsdom
import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import ProjectCharts from "@/components/writing/ProjectCharts";
import type { EntryRow } from "@/app/(member)/projects/actions";
import { tooltipText, tooltipTexts } from "@/tests/helpers/tooltip";

vi.mock("recharts", () => ({
  ResponsiveContainer: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  AreaChart: ({ data }: { data: unknown[] }) => <div data-testid="area-chart" data-points={data.length} />,
  BarChart: ({ data }: { data: { start: string; total: number }[] }) => (
    <div data-testid="bar-chart">{data.map((d) => `${d.start}=${d.total}`).join(",")}</div>
  ),
  Area: () => null, Bar: () => null, XAxis: () => null, YAxis: () => null, CartesianGrid: () => null, Tooltip: () => null,
}));

const entry = (over: Partial<EntryRow>): EntryRow => ({
  id: "wpe_AAAAAAAAAAA1",
  projectId: "prj_AAAAAAAAAAA1",
  entryDate: "2026-11-05",
  measure: "words",
  mode: "delta",
  amount: 0,
  note: null,
  tags: [],
  createdAt: "2026-11-05T10:00:00Z",
  prickleId: null,
  prickleLabel: null,
  ...over,
});

describe("ProjectCharts heatmap", () => {
  it("shows what a set total added, not its whole value", () => {
    const { container } = render(
      <ProjectCharts
        entries={[entry({ mode: "set_total", amount: 56000 })]}
        startingBalances={{ words: 55000 }}
      />
    );
    expect(container.textContent).not.toContain("56,000");
    expect(tooltipTexts(container).some((t) => t.text.includes("1,000"))).toBe(true);
  });
});

describe("ProjectCharts views", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-20T17:00:00Z"));
  });
  afterEach(() => vi.useRealTimers());

  it("shows a running total by default, then a zero-filled monthly bar chart for this year", () => {
    render(
      <ProjectCharts entries={[entry({ entryDate: "2026-10-05", mode: "delta", amount: 120, measure: "time_minutes" })]} />
    );
    expect(screen.getByTestId("area-chart")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Chart type"), { target: { value: "month" } });
    fireEvent.change(screen.getByLabelText("Date range"), { target: { value: "year" } });
    const bars = screen.getByTestId("bar-chart").textContent ?? "";
    expect(bars.split(",")).toHaveLength(12);
    expect(bars).toContain("2026-01-01=0");
    expect(bars).toContain("2026-10-01=120");
    expect(bars).toContain("2026-12-01=0");
  });

  it("starts a this-year running total on Jan 1 with the total carried in", () => {
    render(
      <ProjectCharts
        entries={[
          entry({ entryDate: "2025-06-01", amount: 50, measure: "words" }),
          entry({ id: "wpe_AAAAAAAAAAA2", entryDate: "2026-03-01", amount: 10, measure: "words" }),
        ]}
      />
    );
    fireEvent.change(screen.getByLabelText("Date range"), { target: { value: "year" } });
    expect(screen.getByTestId("area-chart").getAttribute("data-points")).toBe("2");
  });
});
