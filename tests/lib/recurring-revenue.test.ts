import { describe, it, expect } from "vitest";
import type { TimelineSegment } from "@/lib/membership-timeline";
import { computeMembershipMovement, type PersonTimeline } from "@/lib/membership-movement";
import {
  AVERAGE_MONTH_MS,
  cohortMonths,
  computeDollarChurn,
  computeMemberChurn,
  recurringValueAt,
  type DollarChurn,
  type DollarMovement,
  type PaidPeriod,
  type RecurringSources,
} from "@/lib/recurring-revenue";

const NOW = Date.parse("2026-11-20T17:00:00Z");
const DAY = 24 * 60 * 60 * 1000;
const GRACE = 14 * DAY;

const seg = (state: "active" | "hiatus", start: string, end: string | null): TimelineSegment => ({
  state,
  startDate: new Date(start),
  endDate: end ? new Date(end) : null,
  reasonTags: [],
});
const person = (memberId: string, segments: TimelineSegment[], staff = false): PersonTimeline => ({ memberId, staff, segments });

/** Monthly payments of a membership subscription: one on `first`, then every month, `count` in all. */
function payments(subscriptionId: string, first: string, count: number, monthlyCents = 4700): PaidPeriod[] {
  const d = new Date(first);
  return Array.from({ length: count }, (_, i) => {
    const at = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + i, d.getUTCDate(), d.getUTCHours());
    return { subscriptionId, start: at, end: at + AVERAGE_MONTH_MS + GRACE, monthlyCents };
  });
}
const sources = (entries: [string, Partial<RecurringSources>][]) => new Map(entries.map(([id, s]) => [id, { paidPeriods: s.paidPeriods ?? [], programs: s.programs ?? [] }]));

const monthOf = (churn: DollarChurn, month: string) => {
  const found = churn.months.find((m) => m.month === month);
  if (!found) throw new Error(`no ${month}`);
  return found;
};
const reconciles = (m: DollarMovement) => m.startCents + m.newCents + m.expansionCents + m.reactivationCents - m.lostCents - m.contractionCents === m.endCents;

describe("recurringValueAt", () => {
  const at = Date.parse("2026-06-01T04:00:00Z");
  const own: RecurringSources = {
    paidPeriods: [...payments("sub_a", "2026-05-10T15:00:00Z", 1), ...payments("sub_a", "2026-04-10T15:00:00Z", 1)],
    programs: [{ start: Date.parse("2026-05-15T04:00:00Z"), end: Date.parse("2026-11-15T05:00:00Z"), valueCents: 120000 }],
  };

  it("counts a subscription paid for at the instant once, and a program's payments over its months", () => {
    // Two payments of one subscription both cover June 1 (the grace): the price counts once.
    expect(recurringValueAt("active", own, at)).toBe(4700 + 20000);
  });

  it("is nothing on hiatus, gone, or with nothing paid", () => {
    expect(recurringValueAt("hiatus", own, at)).toBe(0);
    expect(recurringValueAt("gone", own, at)).toBe(0);
    expect(recurringValueAt("active", undefined, at)).toBe(0);
    expect(recurringValueAt("active", { paidPeriods: [], programs: [] }, at)).toBe(0);
  });

  it("rounds a cohort to whole months, at least one", () => {
    expect(cohortMonths(0, 6 * AVERAGE_MONTH_MS + 3 * DAY)).toBe(6);
    expect(cohortMonths(0, DAY)).toBe(1);
  });
});

describe("computeDollarChurn", () => {
  it("is empty and null-rated with no data, and still reconciles", () => {
    const churn = computeDollarChurn({ people: [], sources: new Map(), nowMs: NOW });
    expect(churn.months).toHaveLength(13);
    expect(churn.months[0]).toMatchObject({ month: "2026-11", partial: true, startCents: 0, endCents: 0, grossRate: null, netRate: null });
    expect(churn.trailing).toMatchObject({ from: "2025-11", to: "2026-10", startCents: 0, endCents: 0, lostCents: 0, grossRate: null, netRate: null });
    expect(churn.months.every(reconciles)).toBe(true);
  });

  it("counts an upgrade from the membership to a program as expansion, not churn, and net churn goes below zero", () => {
    const ada = person("ada", [seg("active", "2025-01-10T15:00:00Z", "2026-06-15T04:00:00Z"), seg("active", "2026-06-15T04:00:00Z", "2026-12-15T05:00:00Z")]);
    const churn = computeDollarChurn({
      people: [ada],
      sources: sources([
        ["ada", { paidPeriods: payments("sub_ada", "2025-01-10T15:00:00Z", 17), programs: [{ start: Date.parse("2026-06-15T04:00:00Z"), end: Date.parse("2026-12-15T05:00:00Z"), valueCents: 120000 }] }],
      ]),
      nowMs: NOW,
    });
    const june = monthOf(churn, "2026-06");
    expect(june).toMatchObject({ startCents: 4700, endCents: 20000, expansionCents: 15300, lostCents: 0, contractionCents: 0, grossRate: 0 });
    expect(june.netRate).toBeCloseTo(-15300 / 4700);
    expect(churn.trailing.netRate).toBeLessThan(0);
    const members = computeMemberChurn(computeMembershipMovement({ people: [ada], nowMs: NOW }));
    expect(members.trailing).toMatchObject({ left: 0, cameBack: 0, grossRate: 0, netRate: 0 });
  });

  it("counts going on hiatus as contraction and coming back from it as reactivation", () => {
    const bea = person("bea", [seg("active", "2025-01-10T15:00:00Z", "2026-03-10T04:00:00Z"), seg("hiatus", "2026-03-10T04:00:00Z", "2026-06-10T04:00:00Z"), seg("active", "2026-06-10T04:00:00Z", null)]);
    const churn = computeDollarChurn({
      people: [bea],
      sources: sources([["bea", { paidPeriods: [...payments("sub_bea", "2025-01-10T15:00:00Z", 14), ...payments("sub_bea", "2026-06-10T15:00:00Z", 6)] }]]),
      nowMs: NOW,
    });
    expect(monthOf(churn, "2026-03")).toMatchObject({ startCents: 4700, endCents: 0, contractionCents: 4700, lostCents: 0, grossRate: 1, netRate: 1 });
    expect(monthOf(churn, "2026-04")).toMatchObject({ startCents: 0, endCents: 0, grossRate: null });
    expect(monthOf(churn, "2026-06")).toMatchObject({ startCents: 0, endCents: 4700, reactivationCents: 4700, newCents: 0 });
    expect(churn.trailing).toMatchObject({ contractionCents: 4700, reactivationCents: 4700, lostCents: 0, grossRate: 1, netRate: 0 });
  });

  it("counts a hiatus that ends in gone as leaving at the hiatus end, with its dollars already contracted", () => {
    const cora = person("cora", [seg("active", "2025-01-05T15:00:00Z", "2026-04-05T04:00:00Z"), seg("hiatus", "2026-04-05T04:00:00Z", "2026-07-05T04:00:00Z")]);
    const people = [cora];
    const churn = computeDollarChurn({ people, sources: sources([["cora", { paidPeriods: payments("sub_cora", "2025-01-05T15:00:00Z", 15) }]]), nowMs: NOW });
    expect(monthOf(churn, "2026-04")).toMatchObject({ contractionCents: 4700, lostCents: 0 });
    expect(monthOf(churn, "2026-07")).toMatchObject({ startCents: 0, endCents: 0, lostCents: 0 });
    const members = computeMemberChurn(computeMembershipMovement({ people, nowMs: NOW }));
    const july = members.months.find((m) => m.month === "2026-07");
    // She was on hiatus on July 1, not active: she counts as leaving, over nobody active.
    expect(july).toMatchObject({ left: 1, activeAtStart: 0, grossRate: null });
  });

  it("nets a member who came back into net member churn, and counts her dollars as lost then reactivated", () => {
    const dot = person("dot", [seg("active", "2025-01-10T15:00:00Z", "2026-02-10T05:00:00Z"), seg("active", "2026-05-03T04:00:00Z", null)]);
    const eve = person("eve", [seg("active", "2025-01-10T15:00:00Z", null)]);
    const people = [dot, eve];
    const churn = computeDollarChurn({
      people,
      sources: sources([
        ["dot", { paidPeriods: [...payments("sub_dot", "2025-01-10T15:00:00Z", 13), ...payments("sub_dot2", "2026-05-03T15:00:00Z", 7)] }],
        ["eve", { paidPeriods: payments("sub_eve", "2025-01-10T15:00:00Z", 23) }],
      ]),
      nowMs: NOW,
    });
    expect(monthOf(churn, "2026-02")).toMatchObject({ startCents: 9400, lostCents: 4700, endCents: 4700, grossRate: 0.5 });
    expect(monthOf(churn, "2026-05")).toMatchObject({ startCents: 4700, reactivationCents: 4700, newCents: 0, endCents: 9400 });

    const members = computeMemberChurn(computeMembershipMovement({ people, nowMs: NOW }));
    expect(members.months.find((m) => m.month === "2026-02")).toMatchObject({ activeAtStart: 2, left: 1, cameBack: 0, grossRate: 0.5, netRate: 0.5 });
    expect(members.months.find((m) => m.month === "2026-05")).toMatchObject({ activeAtStart: 1, left: 0, cameBack: 1, grossRate: 0, netRate: -1 });
    expect(members.trailing).toMatchObject({ from: "2025-11", to: "2026-10", activeAtStart: 2, left: 1, cameBack: 1, grossRate: 0.5, netRate: 0 });
  });

  it("values a comped member at nothing, and her first payment after the comp as expansion", () => {
    const fay = person("fay", [seg("active", "2025-01-10T15:00:00Z", null)]);
    const comped = computeDollarChurn({ people: [fay], sources: new Map(), nowMs: NOW });
    expect(comped.months.every((m) => m.startCents === 0 && m.endCents === 0)).toBe(true);

    // Paid before, then comped (nothing paid), then paying again.
    const paidAgain = computeDollarChurn({
      people: [fay],
      sources: sources([["fay", { paidPeriods: [...payments("sub_fay", "2025-01-10T15:00:00Z", 6), ...payments("sub_fay", "2026-08-10T15:00:00Z", 4)] }]]),
      nowMs: NOW,
    });
    expect(monthOf(paidAgain, "2026-08")).toMatchObject({ startCents: 0, endCents: 4700, expansionCents: 4700, newCents: 0 });
  });

  it("counts a new member, after a trial too, as new", () => {
    const gil = person("gil", [seg("active", "2026-08-15T15:00:00Z", null)]);
    const hal = person("hal", [seg("active", "2026-09-20T15:00:00Z", null)]);
    const churn = computeDollarChurn({
      people: [gil, hal],
      sources: sources([
        ["gil", { paidPeriods: payments("sub_gil", "2026-08-15T15:00:00Z", 4) }],
        // A 14-day trial: active on October 1 with nothing paid yet.
        ["hal", { paidPeriods: payments("sub_hal", "2026-10-04T15:00:00Z", 2) }],
      ]),
      nowMs: NOW,
    });
    expect(monthOf(churn, "2026-08")).toMatchObject({ newCents: 4700, expansionCents: 0 });
    expect(monthOf(churn, "2026-10")).toMatchObject({ startCents: 4700, newCents: 4700, expansionCents: 0, endCents: 9400 });
    expect(churn.trailing).toMatchObject({ newCents: 9400, grossRate: null });
  });

  it("leaves retreat and course payment plans out: only the sources it is given count", () => {
    // The loader passes only membership subscriptions and programs that include membership; a person with a plan only is worth nothing.
    const ivy = person("ivy", [seg("active", "2025-01-10T15:00:00Z", null)]);
    const churn = computeDollarChurn({ people: [ivy], sources: sources([["ivy", {}]]), nowMs: NOW });
    expect(churn.trailing).toMatchObject({ startCents: 0, endCents: 0 });
  });

  it("puts 23:30 and 00:30 Eastern on either side of a month boundary, in a daylight saving month too", () => {
    const at = (memberId: string, end: string) => person(memberId, [seg("active", "2025-01-10T15:00:00Z", end)]);
    const people = [
      at("oct_2330", "2026-11-01T03:30:00Z"), // Oct 31, 23:30 EDT
      at("nov_0030", "2026-11-01T04:30:00Z"), // Nov 1, 00:30 EDT
      at("feb_2330", "2026-03-01T04:30:00Z"), // Feb 28, 23:30 EST
      at("mar_0030", "2026-03-01T05:30:00Z"), // Mar 1, 00:30 EST
      at("mar_2330", "2026-04-01T03:30:00Z"), // Mar 31, 23:30 EDT (after the March 8 change)
    ];
    const churn = computeDollarChurn({ people, sources: sources(people.map((p) => [p.memberId, { paidPeriods: payments(`sub_${p.memberId}`, "2025-01-10T15:00:00Z", 23) }])), nowMs: NOW });
    expect(monthOf(churn, "2026-10").lostCents).toBe(4700);
    expect(monthOf(churn, "2026-11").lostCents).toBe(4700);
    expect(monthOf(churn, "2026-02").lostCents).toBe(4700);
    expect(monthOf(churn, "2026-03").lostCents).toBe(9400);

    const members = computeMemberChurn(computeMembershipMovement({ people, nowMs: NOW }));
    const left = (month: string) => members.months.find((m) => m.month === month)?.left;
    expect([left("2026-02"), left("2026-03"), left("2026-10"), left("2026-11")]).toEqual([1, 2, 1, 1]);
  });

  it("leaves staff out, and always reconciles: start + new + expansion + reactivation − lost − contraction = end", () => {
    const people = [
      person("ada", [seg("active", "2025-01-10T15:00:00Z", "2026-06-15T04:00:00Z"), seg("active", "2026-06-15T04:00:00Z", "2026-12-15T05:00:00Z")]),
      person("bea", [seg("active", "2025-01-10T15:00:00Z", "2026-03-10T04:00:00Z"), seg("hiatus", "2026-03-10T04:00:00Z", "2026-06-10T04:00:00Z"), seg("active", "2026-06-10T04:00:00Z", null)]),
      person("dot", [seg("active", "2025-01-10T15:00:00Z", "2026-02-10T05:00:00Z"), seg("active", "2026-05-03T04:00:00Z", null)]),
      person("gil", [seg("active", "2026-08-15T15:00:00Z", null)]),
      person("staff", [seg("active", "2020-01-01T00:00:00Z", null)], true),
    ];
    const churn = computeDollarChurn({
      people,
      sources: sources([
        ["ada", { paidPeriods: payments("sub_ada", "2025-01-10T15:00:00Z", 17, 3700), programs: [{ start: Date.parse("2026-06-15T04:00:00Z"), end: Date.parse("2026-12-15T05:00:00Z"), valueCents: 99900 }] }],
        ["bea", { paidPeriods: [...payments("sub_bea", "2025-01-10T15:00:00Z", 14), ...payments("sub_bea", "2026-06-10T15:00:00Z", 6)] }],
        ["dot", { paidPeriods: [...payments("sub_dot", "2025-01-10T15:00:00Z", 13), ...payments("sub_dot2", "2026-05-03T15:00:00Z", 7)] }],
        ["gil", { paidPeriods: payments("sub_gil", "2026-08-15T15:00:00Z", 4) }],
        ["staff", { paidPeriods: payments("sub_staff", "2025-01-10T15:00:00Z", 23, 100000) }],
      ]),
      nowMs: NOW,
    });
    expect(churn.months.every(reconciles)).toBe(true);
    expect(reconciles(churn.trailing)).toBe(true);
    expect(churn.trailing.startCents).toBe(3700 + 4700 + 4700);
    // The trailing end is the value on the 1st of this month, where the current month starts.
    expect(churn.trailing.endCents).toBe(churn.months[0].startCents);
  });
});
