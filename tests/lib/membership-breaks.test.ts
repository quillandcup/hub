import { describe, it, expect } from "vitest";
import fc from "fast-check";
import { buildMembershipTimeline, type HiatusInput, type MembershipStintInput } from "@/lib/membership-timeline";
import { breaksByMonth, calendarDay, findBreaks, summarizeBreaks, type MemberBreaks } from "@/lib/membership-breaks";
import { easternDayStart } from "@/lib/membership-movement";

// Kajabi stints are real instants (midday Eastern here, well clear of any day boundary); hiatus
// dates are date-only, as in the database.
const stint = (from: string, to: string | null): MembershipStintInput => ({
  created_at_kajabi: `${from}T16:00:00Z`,
  derived_end_at: to ? `${to}T16:00:00Z` : null,
});
let hiatusId = 0;
const hiatus = (start: string, end: string | null): HiatusInput => ({
  id: `h${++hiatusId}`,
  start_date: start,
  end_date: end,
  reason: null,
  notes: null,
});
const NOW = new Date("2026-11-30T17:00:00Z");
const breaksOf = (stints: MembershipStintInput[], hiatuses: HiatusInput[] = [], asOf = NOW) =>
  findBreaks(buildMembershipTimeline(stints, hiatuses, [], [], { dayStart: easternDayStart }), asOf);

describe("findBreaks", () => {
  it("finds no break for a member who never left", () => {
    expect(breaksOf([stint("2024-01-10", null)])).toEqual({ everMember: true, state: "active", breaks: [] });
  });

  it("is not a member at all with no active stretch", () => {
    expect(breaksOf([])).toEqual({ everMember: false, state: "gone", breaks: [] });
  });

  it("counts a cancellation followed by a new stint as a return", () => {
    const result = breaksOf([stint("2024-01-10", "2024-06-10"), stint("2024-09-10", null)]);
    expect(result.state).toBe("active");
    expect(result.breaks).toEqual([
      { kind: "cancellation", startedOn: "2024-06-10", returnedOn: "2024-09-10", outcome: "returned", days: 92 },
    ]);
  });

  it("counts a member whose last stint ended as gone since that day", () => {
    const result = breaksOf([stint("2024-01-10", "2025-03-01")]);
    expect(result.state).toBe("gone");
    expect(result.breaks).toEqual([
      { kind: "cancellation", startedOn: "2025-03-01", returnedOn: null, outcome: "gone", days: 639 },
    ]);
  });

  it("does not count a stint paid through a future date as a break yet", () => {
    expect(breaksOf([stint("2024-01-10", "2026-12-15")]).breaks).toEqual([]);
  });

  it("counts a hiatus inside one subscription as one hiatus break with a return", () => {
    const result = breaksOf([stint("2024-01-10", null)], [hiatus("2025-02-01", "2025-05-01")]);
    expect(result.breaks).toEqual([
      { kind: "hiatus", startedOn: "2025-02-01", returnedOn: "2025-05-01", outcome: "returned", days: 89 },
    ]);
    expect(result.state).toBe("active");
  });

  it("counts a hiatus with the subscription cancelled and bought again a few days late as one hiatus, not a resubscription", () => {
    // Cancelled in Kajabi when the hiatus began, a new purchase five days after it ended.
    const result = breaksOf(
      [stint("2024-01-10", "2025-02-01"), stint("2025-05-06", null)],
      [hiatus("2025-02-01", "2025-05-01")]
    );
    expect(result.breaks).toHaveLength(1);
    expect(result.breaks[0]).toMatchObject({ kind: "hiatus", startedOn: "2025-02-01", returnedOn: "2025-05-06", outcome: "returned" });
  });

  it("is still on hiatus when the hiatus has no end, or ends in the future", () => {
    for (const end of [null, "2027-01-15"]) {
      const result = breaksOf([stint("2024-01-10", "2026-09-01")], [hiatus("2026-09-01", end)]);
      expect(result.state).toBe("on_hiatus");
      expect(result.breaks).toEqual([
        { kind: "hiatus", startedOn: "2026-09-01", returnedOn: null, outcome: "on_hiatus", days: 90 },
      ]);
    }
  });

  it("counts a hiatus that ended with nobody coming back as gone", () => {
    const result = breaksOf([stint("2024-01-10", "2025-02-01")], [hiatus("2025-02-01", "2025-05-01")]);
    expect(result.state).toBe("gone");
    expect(result.breaks).toEqual([expect.objectContaining({ kind: "hiatus", outcome: "gone", returnedOn: null })]);
  });

  it("ignores a planned hiatus that hasn't started", () => {
    expect(breaksOf([stint("2024-01-10", null)], [hiatus("2027-01-01", "2027-03-01")]).breaks).toEqual([]);
  });

  it("does not count a lapse shorter than the grace period as a break", () => {
    // A card that lapsed and was renewed ten days later.
    expect(breaksOf([stint("2024-01-10", "2024-06-10"), stint("2024-06-20", null)]).breaks).toEqual([]);
    // Fourteen days or more is a break.
    expect(breaksOf([stint("2024-01-10", "2024-06-10"), stint("2024-06-24", null)]).breaks).toHaveLength(1);
  });

  it("counts a subscription cancelled days after the hiatus ends as leaving at the hiatus, not coming back", () => {
    const result = breaksOf([stint("2024-01-10", "2025-05-04")], [hiatus("2025-02-01", "2025-05-01")]);
    expect(result.state).toBe("gone");
    expect(result.breaks).toEqual([expect.objectContaining({ kind: "hiatus", startedOn: "2025-02-01", outcome: "gone" })]);
  });

  it("lists breaks in order, mixing kinds", () => {
    const result = breaksOf(
      [stint("2023-01-10", "2023-06-10"), stint("2023-08-10", null)],
      [hiatus("2024-03-01", "2024-04-01")]
    );
    expect(result.breaks.map((b) => [b.kind, b.startedOn])).toEqual([
      ["cancellation", "2023-06-10"],
      ["hiatus", "2024-03-01"],
    ]);
  });
});

describe("calendarDay", () => {
  it("reads an instant as its Eastern date on both sides of midnight", () => {
    // 23:30 Eastern on Mar 31 (EDT) is already Apr 1 in UTC; 00:30 Eastern on Apr 1.
    expect(calendarDay(new Date("2026-04-01T03:30:00Z"))).toBe("2026-03-31");
    expect(calendarDay(new Date("2026-04-01T04:30:00Z"))).toBe("2026-04-01");
    // Winter (EST): 23:30 Eastern on Nov 30.
    expect(calendarDay(new Date("2026-12-01T04:30:00Z"))).toBe("2026-11-30");
  });

  it("reads a day that starts at Eastern midnight as that day, around the daylight saving changes", () => {
    for (const ymd of ["2026-03-01", "2026-03-08", "2026-11-01", "2026-12-01"]) {
      expect(calendarDay(easternDayStart(ymd))).toBe(ymd);
    }
  });

});

describe("summarizeBreaks", () => {
  const members: MemberBreaks[] = [
    // Cancelled, came back, still here.
    breaksOf([stint("2024-01-10", "2024-06-10"), stint("2024-09-10", null)]),
    // Cancelled, came back, left again.
    breaksOf([stint("2024-01-10", "2024-03-10"), stint("2024-04-10", "2025-01-10")]),
    // Cancelled and gone.
    breaksOf([stint("2024-01-10", "2025-01-10")]),
    // Never left.
    breaksOf([stint("2024-01-10", null)]),
    // Hiatus, back.
    breaksOf([stint("2024-01-10", null)], [hiatus("2025-02-01", "2025-05-01")]),
    // On hiatus now.
    breaksOf([stint("2024-01-10", "2026-09-01")], [hiatus("2026-09-01", null)]),
    // Never a member: not counted anywhere.
    breaksOf([]),
  ];

  it("counts cancellations against everyone who was ever a member, not only who stayed", () => {
    expect(summarizeBreaks(members, "cancellation")).toEqual({
      everMembers: 6,
      currentMembers: 4,
      membersWithBreak: 3,
      currentMembersWithBreak: 1,
      membersWithSettledBreak: 3,
      membersWhoReturned: 2,
      returnedThenGone: 1,
      membersWithRepeatBreaks: 1,
      onHiatusNow: 0,
      medianDaysAway: 62,
    });
  });

  it("leaves a hiatus still under way out of the came-back rate", () => {
    const stats = summarizeBreaks(members, "hiatus");
    expect(stats.membersWithBreak).toBe(2);
    expect(stats.membersWithSettledBreak).toBe(1);
    expect(stats.membersWhoReturned).toBe(1);
    expect(stats.onHiatusNow).toBe(1);
    expect(stats.currentMembersWithBreak).toBe(2);
  });

  it("counts both kinds together when no kind is given", () => {
    const stats = summarizeBreaks(members);
    expect(stats.membersWithBreak).toBe(5);
    expect(stats.membersWhoReturned).toBe(3);
  });

  it("has no median when nobody came back", () => {
    expect(summarizeBreaks([breaksOf([stint("2024-01-10", "2025-01-10")])], "cancellation").medianDaysAway).toBeNull();
  });
});

describe("breaksByMonth", () => {
  it("counts starts and returns per month, filling empty months through the current one", () => {
    const months = breaksByMonth(
      [breaksOf([stint("2026-06-10", "2026-08-10"), stint("2026-10-05", null)])],
      "cancellation",
      NOW
    );
    expect(months.map((m) => [m.month, m.started, m.returned])).toEqual([
      ["2026-08", 1, 0],
      ["2026-09", 0, 0],
      ["2026-10", 0, 1],
      ["2026-11", 0, 0],
    ]);
    expect(months[0].label).toBe("Aug 2026");
  });

  it("is empty with no breaks of that kind", () => {
    expect(breaksByMonth([breaksOf([stint("2024-01-10", null)])], "hiatus", NOW)).toEqual([]);
  });
});

describe("findBreaks properties", () => {
  const day = fc.integer({ min: 0, max: 3000 }).map((n) => new Date(Date.UTC(2020, 0, 1) + n * 86_400_000).toISOString().slice(0, 10));
  const stints = fc.array(fc.tuple(day, fc.option(fc.integer({ min: 1, max: 900 }), { nil: null })), { maxLength: 5 });
  const hiatuses = fc.array(fc.tuple(day, fc.option(fc.integer({ min: 1, max: 400 }), { nil: null })), { maxLength: 3 });
  const plus = (ymd: string, days: number) => new Date(Date.parse(`${ymd}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

  it("gives ordered breaks where only the last can be unfinished, and a state that matches it", () => {
    fc.assert(
      fc.property(stints, hiatuses, (ss, hs) => {
        const result = breaksOf(
          ss.map(([from, len]) => stint(from, len === null ? null : plus(from, len))),
          hs.map(([from, len]) => hiatus(from, len === null ? null : plus(from, len)))
        );
        if (!result.everMember) return result.breaks.length === 0;
        for (let i = 0; i < result.breaks.length; i++) {
          const b = result.breaks[i];
          if (b.days < 0) return false;
          if (i > 0 && b.startedOn < result.breaks[i - 1].startedOn) return false;
          if (i < result.breaks.length - 1 && b.outcome !== "returned") return false;
          if ((b.outcome === "returned") !== (b.returnedOn !== null)) return false;
          if (b.returnedOn !== null && b.returnedOn < b.startedOn) return false;
        }
        const last = result.breaks[result.breaks.length - 1];
        const expected = !last || last.outcome === "returned" ? "active" : last.outcome === "on_hiatus" ? "on_hiatus" : "gone";
        return result.state === expected;
      }),
      { numRuns: 300 }
    );
  });
});
