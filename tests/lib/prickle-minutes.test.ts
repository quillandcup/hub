import { describe, it, expect } from "vitest";
import { minutesByDay, staysFromAttended } from "@/lib/prickle-minutes";
import type { AttendedPrickle } from "@/lib/data/attendance";

const stay = (joinTime: string, minutes: number, writing = true) => ({
  joinTime,
  leaveTime: new Date(new Date(joinTime).getTime() + minutes * 60000).toISOString(),
  writing,
});

describe("minutesByDay", () => {
  it("sums per day and splits writing from all", () => {
    const out = minutesByDay([stay("2026-03-02T15:00:00Z", 60), stay("2026-03-02T20:00:00Z", 30, false)], "America/New_York");
    expect(out).toEqual([{ date: "2026-03-02", writing: 60, all: 90 }]);
  });

  it("counts a stay on the day it began in the given zone, not UTC or Eastern", () => {
    // 2026-03-02 03:30Z is still Mar 1 evening in Los Angeles (UTC-8), already Mar 2 in UTC.
    const join = "2026-03-02T03:30:00Z";
    expect(minutesByDay([stay(join, 20)], "America/Los_Angeles")[0].date).toBe("2026-03-01");
    expect(minutesByDay([stay(join, 20)], "UTC")[0].date).toBe("2026-03-02");
  });

  it("handles a daylight saving change day without drifting", () => {
    // US clocks spring forward on 2026-03-08: 06:30Z is 01:30 EST that day, 07:30Z is 03:30 EDT.
    const out = minutesByDay([stay("2026-03-08T06:30:00Z", 10), stay("2026-03-09T03:59:00Z", 5)], "America/New_York");
    expect(out.map((d) => d.date)).toEqual(["2026-03-08"]);
    expect(out[0].all).toBe(15);
  });

  it("ignores reversed, unreadable or empty stays, and sorts oldest first", () => {
    const bad = { joinTime: "2026-03-02T10:00:00Z", leaveTime: "2026-03-02T09:00:00Z", writing: true };
    const junk = { joinTime: "nope", leaveTime: "nope", writing: true };
    expect(minutesByDay([bad, junk], "UTC")).toEqual([]);
    const out = minutesByDay([stay("2026-04-01T10:00:00Z", 5), stay("2026-01-01T10:00:00Z", 5)], "UTC");
    expect(out.map((d) => d.date)).toEqual(["2026-01-01", "2026-04-01"]);
  });
});

describe("staysFromAttended", () => {
  it("marks a stay as writing only when the prickle's type purpose is writing", () => {
    const rec = (purpose: string | null): AttendedPrickle =>
      ({
        id: "a", prickleId: "p", joinTime: "2026-03-02T10:00:00Z", leaveTime: "2026-03-02T11:00:00Z", confidenceScore: "high",
        prickle: purpose === null ? null : { type: { purpose } },
      }) as unknown as AttendedPrickle;
    expect(staysFromAttended([rec("writing"), rec("social"), rec(null)]).map((s) => s.writing)).toEqual([true, false, false]);
  });
});
