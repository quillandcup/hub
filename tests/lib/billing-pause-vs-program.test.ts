import { describe, expect, it } from "vitest";
import { PAUSE_VS_PROGRAM } from "@/lib/config";
import { DEFAULT_PAUSE_PROGRAM_TOLERANCE, checkPauseAgainstProgram, programChain, type PauseProgramInput } from "@/lib/billing-pause-vs-program";
import { easternDay } from "@/lib/billing-reconciliation";

const input = (over: Partial<PauseProgramInput> = {}): PauseProgramInput => ({
  today: "2026-12-01",
  programs: [{ startDate: "2026-09-15", endDate: "2026-12-14" }],
  pauses: [{ resumesOn: "2026-12-14" }],
  lastPaidDay: "2026-08-09",
  monthlyCents: 4700,
  ...over,
});
const check = (over: Partial<PauseProgramInput> = {}) => checkPauseAgainstProgram(input(over));

describe("the tolerances", () => {
  it("come from config/app.ts: no days early, three late", () => {
    expect(DEFAULT_PAUSE_PROGRAM_TOLERANCE).toEqual({ earlyDays: PAUSE_VS_PROGRAM.earlyToleranceDays, lateDays: PAUSE_VS_PROGRAM.lateToleranceDays });
    expect(PAUSE_VS_PROGRAM).toEqual({ earlyToleranceDays: 0, lateToleranceDays: 3 });
  });
});

describe("checkPauseAgainstProgram", () => {
  it("is aligned when billing resumes the day the program ends, or within the late tolerance after it", () => {
    expect(check()?.outcome).toBe("aligned");
    expect(check({ pauses: [{ resumesOn: "2026-12-15" }] })?.outcome).toBe("aligned");
    expect(check({ pauses: [{ resumesOn: "2026-12-17" }] })?.outcome).toBe("aligned");
  });

  it("flags a resume date before the program ends, with the days, the first charge and the fix", () => {
    const r = check({ pauses: [{ resumesOn: "2026-12-10" }] });
    expect(r).toMatchObject({ outcome: "early", days: 4, firstChargeOn: "2026-12-10", programEnd: "2026-12-14", amountCents: 4700 });
    expect(r?.reason).toBe("Billing resumes 4 days before the program ends (2026-12-10 vs 2026-12-14): the first charge on 2026-12-10 ($47.00) comes while the program still covers the membership.");
    expect(r?.action).toBe("Change the resume date in Stripe to 2026-12-14.");
  });

  it("says one day, not one days, and leaves the price out when it is not known", () => {
    const r = check({ pauses: [{ resumesOn: "2026-12-13" }], monthlyCents: null });
    expect(r).toMatchObject({ outcome: "early", days: 1, amountCents: null });
    expect(r?.reason).toBe("Billing resumes 1 day before the program ends (2026-12-13 vs 2026-12-14): the first charge on 2026-12-13 comes while the program still covers the membership.");
  });

  it("honours an early tolerance", () => {
    const tolerance = { earlyDays: 2, lateDays: 3 };
    expect(check({ pauses: [{ resumesOn: "2026-12-12" }], tolerance })?.outcome).toBe("aligned");
    expect(check({ pauses: [{ resumesOn: "2026-12-11" }], tolerance })).toMatchObject({ outcome: "early", days: 3 });
  });

  it("flags a resume date after the program ends past the late tolerance, with the unbilled days and about what that is", () => {
    const r = check({ pauses: [{ resumesOn: "2026-12-20" }] });
    expect(r).toMatchObject({ outcome: "late", days: 6, amountCents: 940, programEnd: "2026-12-14" });
    expect(r?.reason).toBe("Billing resumes 6 days after the program ends (2026-12-20 vs 2026-12-14): the membership goes unbilled for 6 days (about $9.40).");
    expect(r?.action).toBe("Change the resume date in Stripe to 2026-12-14.");
    expect(check({ pauses: [{ resumesOn: "2026-12-18" }] })).toMatchObject({ outcome: "late", days: 4 });
    expect(check({ pauses: [{ resumesOn: "2027-02-09" }] })).toMatchObject({ outcome: "late", days: 57, amountCents: 8930 });
  });

  it("leaves the amount out of a late resume when the price is not known, and honours a late tolerance", () => {
    expect(check({ pauses: [{ resumesOn: "2026-12-20" }], monthlyCents: null })).toMatchObject({ outcome: "late", amountCents: null });
    expect(check({ pauses: [{ resumesOn: "2026-12-20" }], tolerance: { earlyDays: 0, lateDays: 7 } })?.outcome).toBe("aligned");
    expect(check({ pauses: [{ resumesOn: "2026-12-20" }], monthlyCents: null })?.reason).toContain("unbilled for 6 days.");
  });

  it("flags a pause with no resume date while the program is running: billing never starts", () => {
    const r = check({ pauses: [{ resumesOn: null }] });
    expect(r).toMatchObject({ outcome: "no_resume", resumesOn: null, amountCents: 4700 });
    expect(r?.reason).toBe("The membership is paused in Stripe with no resume date, but the program ends 2026-12-14: billing never starts again.");
    expect(r?.action).toBe("Set the resume date in Stripe to 2026-12-14.");
  });

  it("flags a program that ended with the membership still paused", () => {
    const r = check({ today: "2026-12-20", pauses: [{ resumesOn: "2027-02-09" }] });
    expect(r).toMatchObject({ outcome: "ended_paused", days: 6, programEnd: "2026-12-14", amountCents: 8930 });
    expect(r?.reason).toContain("The program ended 2026-12-14 (6 days ago) and the membership is still paused in Stripe until 2027-02-09, 51 more days: 57 days unbilled in all (about $89.30).");
    expect(r?.action).toBe("Resume the subscription in Stripe now, or change the resume date to 2026-12-20.");
    expect(check({ today: "2026-12-15", pauses: [{ resumesOn: "2027-02-09" }], monthlyCents: null })?.reason).toContain("57 days unbilled in all.");
  });

  it("flags an ended program with no resume date, and treats one day as one day", () => {
    const r = check({ today: "2026-12-15", pauses: [{ resumesOn: null }] });
    expect(r).toMatchObject({ outcome: "ended_paused", days: 1 });
    expect(r?.reason).toBe("The program ended 2026-12-14 (1 day ago) and the membership is still paused in Stripe with no resume date, so it is not being billed.");
    expect(r?.action).toBe("Resume the subscription in Stripe.");
  });

  it("leaves an ended program alone when the resume is a few days away or already due", () => {
    expect(check({ today: "2026-12-16", pauses: [{ resumesOn: "2026-12-17" }] })?.outcome).toBe("aligned");
    expect(check({ today: "2026-12-16", pauses: [{ resumesOn: "2026-12-16" }] })?.outcome).toBe("aligned");
    expect(check({ today: "2026-12-16", pauses: [{ resumesOn: "2026-12-12" }] })?.outcome).toBe("aligned");
  });

  it("is not applicable without a pause, a covering program, or a program end", () => {
    expect(check({ pauses: [] })).toBeNull();
    expect(check({ programs: [] })).toBeNull();
    expect(check({ programs: [{ startDate: "2026-09-15", endDate: null }] })).toBeNull();
    expect(check({ programs: [{ startDate: "2027-01-10", endDate: "2027-03-10" }] })).toBeNull();
  });

  it("takes the first subscription that is not aligned when there are several", () => {
    expect(check({ pauses: [{ resumesOn: "2026-12-14" }, { resumesOn: "2026-12-01" }] })).toMatchObject({ outcome: "early", days: 13 });
    expect(check({ pauses: [{ resumesOn: "2026-12-14" }, { resumesOn: "2026-12-15" }] })?.outcome).toBe("aligned");
  });

  it("reads a program window given as an instant by its date", () => {
    expect(check({ programs: [{ startDate: "2026-09-15T04:00:00+00:00", endDate: "2026-12-14T05:00:00+00:00" }], pauses: [{ resumesOn: "2026-12-10" }] })).toMatchObject({ outcome: "early", programEnd: "2026-12-14" });
  });
});

describe("programChain", () => {
  const spans = (...pairs: [string, string | null][]) => pairs.map(([startDate, endDate]) => ({ startDate, endDate }));

  it("chains cohorts that run back to back or overlap, and ends at the end of the chain", () => {
    expect(programChain(spans(["2026-09-01", "2026-10-31"], ["2026-11-01", "2026-12-31"]), "2026-12-01", null)).toEqual({ start: "2026-09-01", end: "2026-12-31" });
    expect(programChain(spans(["2026-09-01", "2026-11-15"], ["2026-11-01", "2026-12-31"]), "2026-10-01", null)).toEqual({ start: "2026-09-01", end: "2026-12-31" });
    expect(programChain(spans(["2026-11-01", "2026-12-31"], ["2026-09-01", "2026-10-31"]), "2026-12-01", null)).toEqual({ start: "2026-09-01", end: "2026-12-31" });
  });

  it("keeps a later cohort apart when there is a gap, and ignores a cohort that has not started", () => {
    expect(programChain(spans(["2026-09-01", "2026-10-31"], ["2026-11-05", "2026-12-31"]), "2026-10-15", null)).toEqual({ start: "2026-09-01", end: "2026-10-31" });
    expect(programChain(spans(["2026-09-01", "2026-10-31"], ["2026-11-05", "2026-12-31"]), "2026-11-20", null)).toEqual({ start: "2026-11-05", end: "2026-12-31" });
  });

  it("falls back to the chain that ended most recently, unless the member paid after it", () => {
    const ended = spans(["2026-01-01", "2026-03-31"], ["2026-04-20", "2026-06-30"]);
    expect(programChain(ended, "2026-08-01", null)).toEqual({ start: "2026-04-20", end: "2026-06-30" });
    expect(programChain(ended, "2026-08-01", "2026-06-30")).toEqual({ start: "2026-04-20", end: "2026-06-30" });
    expect(programChain(ended, "2026-08-01", "2026-07-09")).toBeNull();
  });

  it("is null when the chain that covers today has no end, or nothing covers the member", () => {
    expect(programChain(spans(["2026-09-01", null]), "2026-10-01", null)).toBeNull();
    expect(programChain(spans(["2026-09-01", "2026-10-31"], ["2026-10-31", null]), "2026-10-01", null)).toBeNull();
    expect(programChain([], "2026-10-01", null)).toBeNull();
  });

  it("ignores an open-ended cohort that starts after a chain that already ended", () => {
    expect(programChain(spans(["2026-01-01", "2026-02-28"], ["2026-09-01", null]), "2026-05-01", null)).toEqual({ start: "2026-01-01", end: "2026-02-28" });
  });
});

describe("the Eastern day a resume date falls on", () => {
  const resumesOn = (instant: string) => easternDay(instant);

  it("is the evening before at 23:30 and the day itself at 00:30", () => {
    expect(check({ pauses: [{ resumesOn: resumesOn("2026-12-14T04:30:00Z") }] })?.outcome).toBe("early"); // 23:30 EST on the 13th
    expect(check({ pauses: [{ resumesOn: resumesOn("2026-12-14T05:30:00Z") }] })?.outcome).toBe("aligned"); // 00:30 EST on the 14th
  });

  it("holds across the daylight saving changes (March 8 and November 1, 2026)", () => {
    const march = (instant: string) =>
      check({ today: "2026-03-01", programs: [{ startDate: "2026-01-10", endDate: "2026-03-08" }], pauses: [{ resumesOn: resumesOn(instant) }], lastPaidDay: "2025-12-09" });
    expect(march("2026-03-08T04:30:00Z")).toMatchObject({ outcome: "early", days: 1 }); // 23:30 EST on the 7th
    expect(march("2026-03-08T05:30:00Z")?.outcome).toBe("aligned"); // 00:30 EST on the 8th
    expect(march("2026-03-09T03:30:00Z")?.outcome).toBe("aligned"); // 23:30 EDT on the 8th
    const november = (instant: string) =>
      check({ today: "2026-10-20", programs: [{ startDate: "2026-09-01", endDate: "2026-11-01" }], pauses: [{ resumesOn: resumesOn(instant) }], lastPaidDay: "2026-08-09" });
    expect(november("2026-11-01T03:59:00Z")).toMatchObject({ outcome: "early", days: 1 }); // 23:59 EDT on Oct 31
    expect(november("2026-11-01T04:30:00Z")?.outcome).toBe("aligned"); // 00:30 EDT on Nov 1
    expect(november("2026-11-02T04:59:00Z")?.outcome).toBe("aligned"); // 23:59 EST on Nov 1
    expect(november("2026-11-02T05:30:00Z")?.outcome).toBe("aligned"); // 00:30 EST on Nov 2 (one day late, inside the grace)
    expect(november("2026-11-06T05:30:00Z")).toMatchObject({ outcome: "late", days: 5 });
  });
});
