import { describe, expect, it } from "vitest";
import { YEAR_PROGRESS_PREFIX, yearProgressEntries } from "@/tests/demo/year-progress";

describe("yearProgressEntries", () => {
  it("makes four entries for every month before today, none on or after it", () => {
    const entries = yearProgressEntries(2026, "2026-12-20");
    const months = new Set(entries.map((e) => e.entry_date.slice(0, 7)));
    expect(months.size).toBe(12);
    expect(entries.every((e) => e.entry_date < "2026-12-20")).toBe(true);
    expect(entries.filter((e) => e.entry_date.startsWith("2026-12"))).toHaveLength(2);
    expect(entries.filter((e) => e.entry_date.startsWith("2026-01"))).toHaveLength(4);
  });

  it("leaves out the months that have not happened yet", () => {
    expect(yearProgressEntries(2026, "2026-03-01").map((e) => e.entry_date.slice(0, 7))).toEqual(
      expect.not.arrayContaining(["2026-04"]),
    );
    expect(yearProgressEntries(2026, "2026-01-01")).toEqual([]);
  });

  it("varies by month and gives each entry a unique, prefixed id", () => {
    const entries = yearProgressEntries(2026, "2027-01-01");
    const byMonth = new Map<string, number>();
    for (const e of entries) byMonth.set(e.entry_date.slice(0, 7), (byMonth.get(e.entry_date.slice(0, 7)) ?? 0) + e.amount);
    expect(new Set(byMonth.values()).size).toBeGreaterThan(6);
    expect(new Set(entries.map((e) => e.external_id)).size).toBe(entries.length);
    expect(entries.every((e) => e.external_id.startsWith(YEAR_PROGRESS_PREFIX))).toBe(true);
  });
});
