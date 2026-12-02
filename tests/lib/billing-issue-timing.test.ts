import { describe, it, expect } from "vitest";
import { buildIssues, compareUrgency, issueTiming, shortDay } from "@/lib/billing-issues";
import type { PurchaseSchedule, ScheduleRow } from "@/lib/billing-reconciliation";

const TODAY = "2026-12-01";

describe("shortDay", () => {
  it("writes month/day without leading zeros", () => {
    expect(shortDay("2026-12-07")).toBe("12/7");
    expect(shortDay("2027-01-09")).toBe("1/9");
  });
});

describe("issueTiming for the pause and program rows", () => {
  it("resumes before the program ends: billing resumes in N days, counted as negative age", () => {
    expect(issueTiming("pause_resumes_early", "2026-12-07", TODAY)).toEqual({ ageDays: -6, whenLabel: "Billing resumes in 6 days (12/7)" });
    expect(issueTiming("pause_resumes_early", "2026-12-02", TODAY)).toEqual({ ageDays: -1, whenLabel: "Billing resumes in 1 day (12/2)" });
    expect(issueTiming("pause_resumes_early", TODAY, TODAY)).toEqual({ ageDays: 0, whenLabel: "Billing resumes today (12/1)" });
    expect(issueTiming("pause_resumes_early", "2026-11-28", TODAY)).toEqual({ ageDays: 3, whenLabel: "Billing resumed 3 days ago (11/28)" });
  });

  it("resumes after the program ends: the program end, ahead or behind", () => {
    expect(issueTiming("pause_resumes_late", "2026-12-14", TODAY)).toEqual({ ageDays: -13, whenLabel: "Program ends in 13 days (12/14)" });
    expect(issueTiming("pause_resumes_late", "2026-11-20", TODAY)).toEqual({ ageDays: 11, whenLabel: "Program ended 11 days ago (11/20)" });
  });

  it("has no date: no resume date says so, with no age", () => {
    expect(issueTiming("pause_no_resume", null, TODAY)).toEqual({ ageDays: null, whenLabel: "No resume date" });
  });

  it("program ended and still paused: the true age since the program ended", () => {
    expect(issueTiming("pause_program_ended", "2026-11-21", TODAY)).toEqual({ ageDays: 10, whenLabel: "Program ended 10 days ago (11/21)" });
    expect(issueTiming("pause_program_ended", TODAY, TODAY)).toEqual({ ageDays: 0, whenLabel: "Program ended today (12/1)" });
  });

  it("never reads zero for a date that is ahead, even far ahead", () => {
    for (const status of ["pause_resumes_early", "pause_resumes_late"] as const) {
      const t = issueTiming(status, "2027-10-26", TODAY);
      expect(t.ageDays).toBe(-329);
      expect(t.whenLabel).toContain("in 329 days");
    }
  });

  it("counts calendar days across a daylight saving change (a 23 or 25 hour day is still one day)", () => {
    expect(issueTiming("pause_resumes_early", "2026-03-10", "2026-03-07").ageDays).toBe(-3);
    expect(issueTiming("pause_resumes_early", "2026-11-03", "2026-10-31").ageDays).toBe(-3);
    expect(issueTiming("pause_program_ended", "2026-03-07", "2026-03-10").ageDays).toBe(3);
  });

  it("leaves every other status as its plain age, with no label", () => {
    expect(issueTiming("unpaid_behind", "2026-11-21", TODAY)).toEqual({ ageDays: 10, whenLabel: null });
    expect(issueTiming("missed", null, TODAY)).toEqual({ ageDays: null, whenLabel: null });
  });
});

describe("pause rows through buildIssues and the urgency order", () => {
  const row = (key: string, status: ScheduleRow["status"], expectedDate: string | null): ScheduleRow => ({
    key,
    expectedDate,
    expectedAmountCents: 4700,
    month: "2026-12",
    status,
    reason: "r",
    needsAttention: true,
    cause: "program",
    transactions: [],
    currency: "usd",
  });
  const schedule = (rows: ScheduleRow[]): PurchaseSchedule => ({ purchaseType: "membership", label: "Membership", memberId: "mbr_AAAAAAAAAAA1", start: null, end: null, notes: [], rows });
  const member = { id: "mbr_AAAAAAAAAAA1", name: "Ada Example", displayName: null, status: "active" };

  it("sorts the closest date first, then the ones already past, with no date last, and future rows do not tie", () => {
    const issues = buildIssues({
      today: TODAY,
      members: new Map([[member.id, member]]),
      schedules: [
        schedule([
          row("far", "pause_resumes_early", "2027-03-01"),
          row("none", "pause_no_resume", null),
          row("ended", "pause_program_ended", "2026-11-01"),
          row("soon", "pause_resumes_early", "2026-12-03"),
          row("mid", "pause_resumes_late", "2026-12-20"),
        ]),
      ],
    });
    expect(issues.map((i) => i.key)).toEqual(["ended", "soon", "mid", "far", "none"]);
    expect(issues.find((i) => i.key === "soon")).toMatchObject({ sinceDay: "2026-12-03", ageDays: -2, whenLabel: "Billing resumes in 2 days (12/3)" });
    expect(issues.find((i) => i.key === "none")).toMatchObject({ ageDays: null, whenLabel: "No resume date" });
  });

  it("compareUrgency reads a less negative age (closer) as more urgent", () => {
    const base = { status: "pause_resumes_early" as const, amountCents: 100, memberName: "A" };
    expect(compareUrgency({ ...base, key: "a", ageDays: -2 }, { ...base, key: "b", ageDays: -30 })).toBeLessThan(0);
  });
});
