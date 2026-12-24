import { describe, it, expect } from "vitest";
import { buildMembershipTimeline } from "@/lib/membership-timeline";
import { computeMembershipMovement, easternDayStart, type PersonTimeline } from "@/lib/membership-movement";
import { cashCollectedByMonth, computeRevenueRetention, kajabiPurchasesInStripe, type PersonPayment } from "@/lib/revenue-retention";

const NOW = Date.parse("2026-11-20T17:00:00Z");

const person = (memberId: string, stints: [string, string | null][], extra: { programs?: [string, string][]; staff?: boolean } = {}): PersonTimeline => ({
  memberId,
  staff: extra.staff ?? false,
  segments: buildMembershipTimeline(
    stints.map(([s, e]) => ({ created_at_kajabi: s, derived_end_at: e })),
    [],
    (extra.programs ?? []).map(([s, e]) => ({ starts_at: s, expires_at: e, reason: "The Ready Writer" })),
    [],
    { dayStart: easternDayStart }
  ),
});

/** A payment of `cents` on the 15th of each month from `from` to `to` (YYYY-MM, inclusive). */
function monthly(memberId: string, from: string, to: string, cents: number): PersonPayment[] {
  const out: PersonPayment[] = [];
  let [y, m] = from.split("-").map(Number);
  const [ty, tm] = to.split("-").map(Number);
  while (y < ty || (y === ty && m <= tm)) {
    out.push({ memberId, netCents: cents, at: `${y}-${String(m).padStart(2, "0")}-15T16:00:00Z` });
    m += 1;
    if (m > 12) [y, m] = [y + 1, 1];
  }
  return out;
}

function retention(people: PersonTimeline[], payments: PersonPayment[]) {
  const movement = computeMembershipMovement({ people, nowMs: NOW });
  return computeRevenueRetention({ people, payments, trailing: movement.trailing, nowMs: NOW });
}

describe("computeRevenueRetention", () => {
  it("is empty with nobody: no cohort, no rate, no estimate", () => {
    expect(retention([], [])).toEqual({
      nrr: { cohort: 0, lastYearCents: 0, priorYearCents: 0, rate: null, since: "2025-11" },
      cohorts: [],
      estimate: { monthlyRevenuePerActiveCents: null, monthlyChurn: null, estimateCents: null },
    });
  });

  it("compares what last year's members paid in the last 12 complete months with the 12 before, net of refunds", () => {
    const people = [person("a", [["2024-01-10T15:00:00Z", null]]), person("b", [["2024-01-10T15:00:00Z", null]])];
    const payments = [
      ...monthly("a", "2023-11", "2025-10", 4700),
      ...monthly("a", "2025-11", "2026-10", 4700),
      ...monthly("b", "2023-11", "2026-10", 4700),
      // A $50 purchase in the last year with $26.50 refunded counts as what was kept.
      { memberId: "b", netCents: 5000 - 2650, at: "2026-04-16T16:00:00Z" },
      // This month is not a complete month yet.
      { memberId: "a", netCents: 4700, at: "2026-11-15T16:00:00Z" },
    ];
    const { nrr } = retention(people, payments);
    expect(nrr).toMatchObject({ cohort: 2, since: "2025-11", priorYearCents: 2 * 12 * 4700, lastYearCents: 2 * 12 * 4700 + 2350 });
  });

  it("goes above 100% when members upgrade, counting a program's own payments as theirs", () => {
    // She moves from the membership into The Ready Writer and pays for it in instalments.
    const p = person("a", [["2024-01-10T15:00:00Z", "2026-02-25T15:00:00Z"], ["2026-08-01T16:00:00Z", null]], { programs: [["2026-03-01", "2026-08-01"]] });
    const payments = [...monthly("a", "2024-11", "2026-02", 4700), ...monthly("a", "2026-03", "2026-07", 30000), ...monthly("a", "2026-08", "2026-10", 4700)];
    const { nrr } = retention([p], payments);
    expect(nrr.cohort).toBe(1);
    expect(nrr.priorYearCents).toBe(12 * 4700);
    expect(nrr.lastYearCents).toBe(7 * 4700 + 5 * 30000);
    expect(nrr.rate).toBeCloseTo((7 * 4700 + 5 * 30000) / (12 * 4700));
  });

  it("leaves out someone who was not a member a year ago, and staff", () => {
    const people = [person("new", [["2026-03-10T15:00:00Z", null]]), person("staff", [["2020-01-10T15:00:00Z", null]], { staff: true })];
    const { nrr, cohorts } = retention(people, [...monthly("new", "2026-03", "2026-10", 4700), ...monthly("staff", "2024-11", "2026-10", 4700)]);
    expect(nrr).toMatchObject({ cohort: 0, rate: null });
    expect(cohorts.map((c) => c.year)).toEqual([2026]);
  });

  it("averages what each join year has paid so far, and says who is still a member", () => {
    const people = [
      person("a", [["2023-02-10T15:00:00Z", "2024-02-10T15:00:00Z"]]),
      person("b", [["2023-05-10T15:00:00Z", null]]),
      person("c", [["2025-06-10T15:00:00Z", null]]),
      // Joined at 23:30 Eastern on Dec 31, 2024: her year is 2024.
      person("d", [["2025-01-01T04:30:00Z", null]]),
    ];
    const payments: PersonPayment[] = [
      { memberId: "a", netCents: 10000, at: "2023-03-01T16:00:00Z" },
      { memberId: "a", netCents: -2000, at: "2023-04-01T16:00:00Z" },
      { memberId: "b", netCents: 30000, at: "2024-01-01T16:00:00Z" },
      { memberId: "c", netCents: 5000, at: "2025-07-01T16:00:00Z" },
    ];
    const { cohorts } = retention(people, payments);
    expect(cohorts).toEqual([
      { year: 2025, people: 1, stillMembers: 1, totalCents: 5000, averageCents: 5000, recent: true },
      { year: 2024, people: 1, stillMembers: 1, totalCents: 0, averageCents: 0, recent: false },
      { year: 2023, people: 2, stillMembers: 1, totalCents: 38000, averageCents: 19000, recent: false },
    ]);
  });

  it("estimates lifetime value as monthly revenue per active member over the monthly churn", () => {
    const stayers = Array.from({ length: 9 }, (_, i) => person(`s${i}`, [["2024-01-10T15:00:00Z", null]]));
    const leaver = person("l", [["2024-01-10T15:00:00Z", "2026-05-20T15:00:00Z"]]);
    const payments = [...stayers.flatMap((s) => monthly(s.memberId, "2025-11", "2026-10", 4700)), ...monthly("l", "2025-11", "2026-05", 4700)];
    const { estimate } = retention([...stayers, leaver], payments);
    const averageActive = (10 * 7 + 9 * 5) / 12;
    const perActive = (9 * 12 * 4700 + 7 * 4700) / 12 / averageActive;
    expect(estimate.monthlyRevenuePerActiveCents).toBe(Math.round(perActive));
    expect(estimate.monthlyChurn).toBeCloseTo(1 / averageActive / 12);
    expect(estimate.estimateCents).toBe(Math.round(perActive / (1 / averageActive / 12)));
  });

  it("gives no estimate when nobody left", () => {
    const { estimate } = retention([person("a", [["2024-01-10T15:00:00Z", null]])], monthly("a", "2025-11", "2026-10", 4700));
    expect(estimate).toEqual({ monthlyRevenuePerActiveCents: 4700, monthlyChurn: 0, estimateCents: null });
  });
});

describe("kajabiPurchasesInStripe", () => {
  it("finds each priced purchase's Stripe payment for its offer within a day", () => {
    const result = kajabiPurchasesInStripe(
      [
        { offerId: "o1", createdAt: "2026-03-01T15:00:00Z", amountCents: 50000 },
        { offerId: "o2", createdAt: "2026-03-01T15:00:00Z", amountCents: 50000 },
        { offerId: "o3", createdAt: "2026-03-01T15:00:00Z", amountCents: 50000 },
        { offerId: "o4", createdAt: "2026-03-01T15:00:00Z", amountCents: 0 },
      ],
      [
        { offerId: "o1", at: "2026-03-01T15:00:05Z" },
        { offerId: "o2", at: "2026-03-05T15:00:00Z" },
        { offerId: null, at: "2026-03-01T15:00:00Z" },
      ]
    );
    expect(result).toEqual({ total: 3, inStripe: 1 });
  });
});

describe("cashCollectedByMonth", () => {
  it("sums payments less refunds by Eastern month, the current month first, and puts 23:30 and 00:30 Eastern on either side of the 1st", () => {
    const months = cashCollectedByMonth(
      [
        { netCents: 4700, at: "2026-11-01T03:30:00Z" }, // Oct 31, 23:30 EDT
        { netCents: 10000, at: "2026-11-01T04:30:00Z" }, // Nov 1, 00:30 EDT
        { netCents: -2000, at: "2026-11-02T15:00:00Z" }, // a refund larger than its charge
        { netCents: 6700, at: "2026-03-01T04:30:00Z" }, // Feb 28, 23:30 EST
        { netCents: 999, at: "2025-10-15T15:00:00Z" }, // before the 13 months shown
      ],
      NOW
    );
    expect(months).toHaveLength(13);
    expect(months[0]).toEqual({ month: "2026-11", partial: true, cents: 8000 });
    expect(months[1]).toEqual({ month: "2026-10", partial: false, cents: 4700 });
    expect(months.find((m) => m.month === "2026-02")?.cents).toBe(6700);
    expect(months.find((m) => m.month === "2026-03")?.cents).toBe(0);
    expect(months[12].month).toBe("2025-11");
    expect(months.reduce((sum, m) => sum + m.cents, 0)).toBe(4700 + 10000 - 2000 + 6700);
  });
});
