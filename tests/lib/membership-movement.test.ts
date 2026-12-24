import { describe, it, expect } from "vitest";
import { buildMembershipTimeline, type HiatusInput, type MembershipStintInput, type ProgramEnrollmentInput } from "@/lib/membership-timeline";
import { computeMembershipMovement, easternDayStart, easternMonth, monthStartMs, shiftMonth, stretchesOf, type PersonTimeline } from "@/lib/membership-movement";

const NOW = Date.parse("2026-11-20T17:00:00Z");

let n = 0;
/** A person's timeline from the same engine the member page uses, with days beginning at Eastern midnight. */
function person(
  memberId: string,
  parts: { stints?: [string, string | null][]; hiatuses?: [string, string | null][]; programs?: [string, string | null][]; staff?: boolean }
): PersonTimeline {
  const stints: MembershipStintInput[] = (parts.stints ?? []).map(([start, end]) => ({ created_at_kajabi: start, derived_end_at: end }));
  const hiatuses: HiatusInput[] = (parts.hiatuses ?? []).map(([start, end]) => ({ id: `h${++n}`, start_date: start, end_date: end, reason: null, notes: null }));
  const programs: ProgramEnrollmentInput[] = (parts.programs ?? []).map(([start, end]) => ({ starts_at: start, expires_at: end, reason: "The Ready Writer" }));
  return { memberId, staff: parts.staff ?? false, segments: buildMembershipTimeline(stints, hiatuses, programs, [], { dayStart: easternDayStart }) };
}

const monthOf = (movement: ReturnType<typeof computeMembershipMovement>, month: string) => {
  const found = movement.months.find((m) => m.month === month);
  if (!found) throw new Error(`no ${month}`);
  return found;
};

const total = (movement: ReturnType<typeof computeMembershipMovement>, key: "churned" | "joined" | "cameBack" | "wentOnHiatus" | "backFromHiatus") =>
  movement.months.reduce((sum, m) => sum + m[key], 0);

describe("Eastern months", () => {
  it("puts 23:30 and 00:30 Eastern on either side of a month boundary", () => {
    expect(easternMonth("2026-11-01T03:30:00Z")).toBe("2026-10");
    expect(easternMonth("2026-11-01T04:30:00Z")).toBe("2026-11");
    expect(new Date(monthStartMs("2026-11")).toISOString()).toBe("2026-11-01T04:00:00.000Z");
    expect(new Date(monthStartMs("2026-12")).toISOString()).toBe("2026-12-01T05:00:00.000Z");
    expect(easternDayStart("2026-03-08T12:00:00Z").toISOString()).toBe("2026-03-08T05:00:00.000Z");
  });

  it("steps back across a year", () => {
    expect(shiftMonth("2026-01", 1)).toBe("2025-12");
    expect(shiftMonth("2026-11", 12)).toBe("2025-11");
  });
});

describe("computeMembershipMovement", () => {
  it("is empty but complete with nobody: the current month and the 12 before it", () => {
    const movement = computeMembershipMovement({ people: [], nowMs: NOW });
    expect(movement.months).toHaveLength(13);
    expect(movement.months[0]).toMatchObject({ month: "2026-11", partial: true, activeAtStart: 0, churned: 0, departures: [], returns: [] });
    expect(movement.trailing).toEqual({ from: "2025-11", to: "2026-10", churned: 0, averageActive: 0, rate: null });
    expect(movement.now).toEqual({ active: 0, hiatus: 0 });
  });

  it("counts a member who joined and then left, in the Eastern month it happened", () => {
    const movement = computeMembershipMovement({ people: [person("m1", { stints: [["2026-01-10T15:00:00Z", "2026-06-15T15:00:00Z"]] })], nowMs: NOW });
    expect(monthOf(movement, "2026-01").joined).toBe(1);
    expect(monthOf(movement, "2026-06")).toMatchObject({ activeAtStart: 1, churned: 1, departures: [{ memberId: "m1", at: "2026-06-15T15:00:00.000Z", from: "active" }] });
    expect(monthOf(movement, "2026-07").activeAtStart).toBe(0);
  });

  it("does not count moving from the membership into a program that includes it as leaving, nor the membership resuming after it", () => {
    // The $47 membership ends a few days before the cohort starts, then starts again when the cohort ends.
    const p = person("m1", {
      stints: [
        ["2025-06-01T15:00:00Z", "2026-02-25T15:00:00Z"],
        ["2026-08-01T16:00:00Z", null],
      ],
      programs: [["2026-03-01", "2026-08-01"]],
    });
    const movement = computeMembershipMovement({ people: [p], nowMs: NOW });
    expect(total(movement, "churned")).toBe(0);
    expect(total(movement, "cameBack")).toBe(0);
    expect(movement.months.filter((m) => !m.partial).every((m) => m.activeAtStart === 1)).toBe(true);
  });

  it("does not see a payment plan ending at all (it is not membership)", () => {
    // A member whose only Stripe change was a retreat payment plan: her timeline is the membership alone.
    const movement = computeMembershipMovement({ people: [person("m1", { stints: [["2025-01-10T15:00:00Z", null]] })], nowMs: NOW });
    expect(total(movement, "churned")).toBe(0);
    expect(movement.now.active).toBe(1);
  });

  it("does not count a hiatus as leaving, and counts going on it and coming back from it", () => {
    const p = person("m1", { stints: [["2025-01-10T15:00:00Z", null]], hiatuses: [["2026-03-01", "2026-06-01"]] });
    const movement = computeMembershipMovement({ people: [p], nowMs: NOW });
    expect(total(movement, "churned")).toBe(0);
    expect(monthOf(movement, "2026-03").wentOnHiatus).toBe(1);
    expect(monthOf(movement, "2026-04")).toMatchObject({ activeAtStart: 0, hiatusAtStart: 1 });
    expect(monthOf(movement, "2026-06").backFromHiatus).toBe(1);
  });

  it("counts a hiatus that ends with nothing after it as leaving, at the end of the hiatus", () => {
    // The subscription stays paused through the hiatus and is cancelled when it ends.
    const p = person("m1", { stints: [["2025-01-10T15:00:00Z", "2026-09-01T16:00:00Z"]], hiatuses: [["2026-05-01", "2026-09-01"]] });
    const movement = computeMembershipMovement({ people: [p], nowMs: NOW });
    expect(monthOf(movement, "2026-05").churned).toBe(0);
    expect(monthOf(movement, "2026-09").departures).toEqual([{ memberId: "m1", at: "2026-09-01T04:00:00.000Z", from: "hiatus" }]);
    expect(total(movement, "churned")).toBe(1);
  });

  it("counts a return after leaving, with the days away, and not as a new member", () => {
    const p = person("m1", {
      stints: [
        ["2025-06-10T15:00:00Z", "2026-03-10T15:00:00Z"],
        ["2026-07-10T15:00:00Z", null],
      ],
    });
    const movement = computeMembershipMovement({ people: [p], nowMs: NOW });
    expect(monthOf(movement, "2026-03").churned).toBe(1);
    expect(monthOf(movement, "2026-07")).toMatchObject({ joined: 0, cameBack: 1, returns: [{ memberId: "m1", at: "2026-07-10T15:00:00.000Z", daysAway: 122 }] });
  });

  it("does not count a break shorter than two weeks", () => {
    const p = person("m1", {
      stints: [
        ["2025-06-10T15:00:00Z", "2026-03-10T15:00:00Z"],
        ["2026-03-20T15:00:00Z", null],
      ],
    });
    const movement = computeMembershipMovement({ people: [p], nowMs: NOW });
    expect(total(movement, "churned") + total(movement, "cameBack")).toBe(0);
    expect(monthOf(movement, "2026-04").activeAtStart).toBe(1);
  });

  it("leaves staff out", () => {
    const movement = computeMembershipMovement({ people: [person("staff", { stints: [["2026-01-10T15:00:00Z", "2026-06-15T15:00:00Z"]], staff: true })], nowMs: NOW });
    expect(total(movement, "joined") + total(movement, "churned")).toBe(0);
    expect(monthOf(movement, "2026-03").activeAtStart).toBe(0);
  });

  it("puts a departure at 23:30 Eastern on the last day in that month, and one at 00:30 in the next", () => {
    const people = [
      person("late", { stints: [["2026-01-10T15:00:00Z", "2026-11-01T03:30:00Z"]] }), // Oct 31, 23:30 EDT
      person("early", { stints: [["2026-01-10T15:00:00Z", "2026-11-01T04:30:00Z"]] }), // Nov 1, 00:30 EDT
    ];
    const movement = computeMembershipMovement({ people, nowMs: NOW });
    expect(monthOf(movement, "2026-10").departures.map((d) => d.memberId)).toEqual(["late"]);
    expect(monthOf(movement, "2026-11")).toMatchObject({ activeAtStart: 1, churned: 1 });
  });

  it("starts a hiatus on the first at Eastern midnight, whatever the server's zone", () => {
    const p = person("m1", { stints: [["2025-01-10T15:00:00Z", null]], hiatuses: [["2026-08-01", null]] });
    const movement = computeMembershipMovement({ people: [p], nowMs: NOW });
    expect(monthOf(movement, "2026-07").wentOnHiatus).toBe(0);
    expect(monthOf(movement, "2026-08")).toMatchObject({ wentOnHiatus: 1, hiatusAtStart: 1, activeAtStart: 0 });
  });

  it("works out the trailing churn over the 12 complete months, with the counts", () => {
    const stayers = Array.from({ length: 9 }, (_, i) => person(`s${i}`, { stints: [["2025-01-10T15:00:00Z", null]] }));
    const leavers = [person("l1", { stints: [["2025-01-10T15:00:00Z", "2026-02-15T15:00:00Z"]] }), person("l2", { stints: [["2025-01-10T15:00:00Z", "2026-11-05T15:00:00Z"]] })];
    const movement = computeMembershipMovement({ people: [...stayers, ...leavers], nowMs: NOW });
    // l1 left in February (counted); l2 left this month (not a complete month yet).
    expect(movement.trailing.churned).toBe(1);
    // 11 active for Nov 2025 to Feb 2026 (4 months), 10 for the 8 months after.
    expect(movement.trailing.averageActive).toBeCloseTo((11 * 4 + 10 * 8) / 12);
    expect(movement.trailing.rate).toBeCloseTo(1 / ((11 * 4 + 10 * 8) / 12));
    expect(movement.now).toEqual({ active: 9, hiatus: 0 });
  });

  it("ignores what has not happened yet", () => {
    const movement = computeMembershipMovement({ people: [person("m1", { stints: [["2026-01-10T15:00:00Z", "2027-01-10T15:00:00Z"]] })], nowMs: NOW });
    expect(total(movement, "churned")).toBe(0);
  });
});

describe("stretchesOf", () => {
  it("bridges a short break between a hiatus and the membership", () => {
    const p = person("m1", { stints: [["2025-01-10T15:00:00Z", "2026-03-01T15:00:00Z"]], hiatuses: [["2026-03-05", "2026-04-01"]] });
    const stretches = stretchesOf(p.segments);
    expect(stretches.map((s) => s.state)).toEqual(["active", "hiatus"]);
    expect(stretches[0].end).toBe(stretches[1].start);
  });
});
