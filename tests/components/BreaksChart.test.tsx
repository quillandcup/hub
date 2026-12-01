// @vitest-environment jsdom
import { describe, it, expect, afterEach } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import BreaksChart from "@/app/(admin)/admin/insights/breaks/BreaksChart";

afterEach(cleanup);

describe("BreaksChart", () => {
  it("says there is nothing to chart with no months", () => {
    render(<BreaksChart data={[]} startedLabel="Cancelled" returnedLabel="Came back" />);
    expect(screen.getByText("Nothing to chart yet")).toBeInTheDocument();
  });

  it("draws the chart when there are months", () => {
    const { container } = render(
      <BreaksChart
        data={[
          { month: "2026-10", label: "Oct 2026", started: 2, returned: 1 },
          { month: "2026-11", label: "Nov 2026", started: 0, returned: 3 },
        ]}
        startedLabel="Cancelled"
        returnedLabel="Came back"
      />
    );
    expect(screen.queryByText("Nothing to chart yet")).not.toBeInTheDocument();
    expect(container.querySelector(".recharts-responsive-container")).not.toBeNull();
  });
});
