import { describe, expect, it } from "vitest";
import { PENNED_BAR_UNTIL } from "@/lib/config";
import { pennedBarYear } from "@/lib/penned";

const base = { until: PENNED_BAR_UNTIL, hasFeature: true, isSudo: false };

describe("pennedBarYear", () => {
  it("links to the default Penned year while the bar runs", () => {
    expect(pennedBarYear({ ...base, now: new Date("2026-12-28T15:00:00Z") })).toBe(2026);
    expect(pennedBarYear({ ...base, now: new Date("2027-01-15T15:00:00Z") })).toBe(2026);
  });

  it("is on up to the configured instant and gone just after it", () => {
    const end = Date.parse(PENNED_BAR_UNTIL as string);
    expect(pennedBarYear({ ...base, now: new Date(end) })).toBe(2026);
    expect(pennedBarYear({ ...base, now: new Date(end + 1) })).toBeNull();
  });

  it("is an Eastern end of January: still on at 23:30 Eastern, off at 00:30 Eastern", () => {
    expect(pennedBarYear({ ...base, until: "2027-01-31T23:59:59-05:00", now: new Date("2027-02-01T04:30:00Z") })).toBe(2026);
    expect(pennedBarYear({ ...base, until: "2027-01-31T23:59:59-05:00", now: new Date("2027-02-01T05:30:00Z") })).toBeNull();
  });

  it("is off without the flag, in sudo, with no date, or with a date that does not parse", () => {
    const now = new Date("2026-12-28T15:00:00Z");
    expect(pennedBarYear({ ...base, now, hasFeature: false })).toBeNull();
    expect(pennedBarYear({ ...base, now, isSudo: true })).toBeNull();
    expect(pennedBarYear({ ...base, now, until: null })).toBeNull();
    expect(pennedBarYear({ ...base, now, until: "not a date" })).toBeNull();
  });
});
