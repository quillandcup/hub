import { describe, it, expect } from "vitest";
import { bucketTotals } from "@/lib/writing-projects";

const deltas = [
  { entryDate: "2026-01-15", amount: 10 },
  { entryDate: "2026-01-31", amount: 5 },
  { entryDate: "2026-03-02", amount: 7 },
  { entryDate: "2025-12-31", amount: 99 },
];

describe("bucketTotals", () => {
  it("sums per month and fills empty months with 0", () => {
    const out = bucketTotals(deltas, "month", "2026-01-01", "2026-12-31");
    expect(out).toHaveLength(12);
    expect(out[0]).toEqual({ start: "2026-01-01", total: 15 });
    expect(out[1]).toEqual({ start: "2026-02-01", total: 0 });
    expect(out[2]).toEqual({ start: "2026-03-01", total: 7 });
    expect(out[11]).toEqual({ start: "2026-12-01", total: 0 });
  });

  it("ignores entries outside the range", () => {
    const out = bucketTotals(deltas, "month", "2026-01-01", "2026-12-31");
    expect(out.reduce((s, b) => s + b.total, 0)).toBe(22);
  });

  it("groups weeks from Sunday, including a range starting mid-week", () => {
    // 2026-01-15 is a Thursday: its week starts Sunday 2026-01-11.
    const out = bucketTotals(deltas, "week", "2026-01-14", "2026-01-31");
    expect(out.map((b) => b.start)).toEqual(["2026-01-11", "2026-01-18", "2026-01-25"]);
    expect(out.map((b) => b.total)).toEqual([10, 0, 5]);
  });

  it("returns one bucket per day, zeros included", () => {
    const out = bucketTotals(deltas, "day", "2026-01-30", "2026-02-01");
    expect(out).toEqual([
      { start: "2026-01-30", total: 0 },
      { start: "2026-01-31", total: 5 },
      { start: "2026-02-01", total: 0 },
    ]);
  });

  it("crosses a year boundary and daylight saving changes without drifting", () => {
    const out = bucketTotals([], "day", "2026-03-07", "2026-03-10");
    expect(out.map((b) => b.start)).toEqual(["2026-03-07", "2026-03-08", "2026-03-09", "2026-03-10"]);
    expect(bucketTotals([], "month", "2025-11-15", "2026-02-01").map((b) => b.start)).toEqual([
      "2025-11-01", "2025-12-01", "2026-01-01", "2026-02-01",
    ]);
  });
});
