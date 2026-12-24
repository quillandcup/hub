import { describe, expect, it } from "vitest";
import { buildSchedules, type ReconInput, type ReconInvoice, type ReconSubscription, type ScheduleRow } from "@/lib/billing-reconciliation";
import { buildIssues, sponsoredCoverFor } from "@/lib/billing-issues";

const MEMBER = "mbr_AAAAAAAAAAA1";
const CUSTOMER = "cus_1";
const PRODUCT = "prod_member";

const invoice = (id: string, createdAt: string): ReconInvoice => ({
  stripeInvoiceId: id,
  stripeCustomerId: CUSTOMER,
  stripeSubscriptionId: "sub_1",
  stripeProductId: PRODUCT,
  status: "paid",
  amountDueCents: 4700,
  amountPaidCents: 4700,
  currency: "usd",
  createdAt,
  attemptCount: 1,
  stripeChargeId: null,
});
const paused = (resumesAt: string | null): ReconSubscription => ({
  stripeSubscriptionId: "sub_1",
  stripeCustomerId: CUSTOMER,
  status: "active",
  createdAt: "2026-01-09T15:00:00Z",
  canceledAt: null,
  billingAnchor: "2026-01-09T15:00:00Z",
  paused: true,
  pauseBehavior: "keep_as_draft",
  pauseResumesAt: resumesAt,
  productIds: [PRODUCT],
});

/** A program from 10 March to 14 June that includes membership, the membership paused in Stripe. */
const issuesFor = (subscription: ReconSubscription, today = "2026-05-20") => {
  const input: ReconInput = {
    today,
    members: [{ id: MEMBER, status: "active", stripeCustomerIds: [CUSTOMER] }],
    membershipProductIds: new Set([PRODUCT]),
    invoices: [invoice("in_01", "2026-01-09T15:00:00Z"), invoice("in_02", "2026-02-09T15:00:00Z")],
    charges: [],
    subscriptions: [subscription],
    hiatuses: [],
    programWindows: [{ memberId: MEMBER, startDate: "2026-03-10", endDate: "2026-06-14" }],
  };
  const schedules = buildSchedules(input);
  const members = new Map([[MEMBER, { id: MEMBER, name: "Ada Example", displayName: null, status: "active" }]]);
  return buildIssues({ schedules, members, today });
};

describe("what Cover with sponsored access starts a pause-and-program row with", () => {
  it("starts nothing for a resume before the program ends: the program covers the membership, the future resume date is not a coverage day", () => {
    const [issue] = issuesFor(paused("2026-06-07T16:00:00Z"));
    expect(issue.status).toBe("pause_resumes_early");
    expect(issue.sinceDay).toBe("2026-06-07");
    expect(issue.sponsorCover).toBeNull();
  });

  it("covers the unbilled stretch of a late resume: from the day the program ends to the day before billing resumes", () => {
    const [issue] = issuesFor(paused("2026-08-09T16:00:00Z"));
    expect(issue.status).toBe("pause_resumes_late");
    expect(issue.sponsorCover).toEqual({ startsOn: "2026-06-14", endsOn: "2026-08-08" });
  });

  it("covers a pause with no resume date from the day the program ends, open-ended", () => {
    const [issue] = issuesFor(paused(null));
    expect(issue.status).toBe("pause_no_resume");
    expect(issue.sinceDay).toBeNull();
    expect(issue.sponsorCover).toEqual({ startsOn: "2026-06-14", endsOn: null });
  });

  it("covers a program that ended with the membership still paused from the day it ended, to the day before it resumes or open-ended", () => {
    const [until] = issuesFor(paused("2026-08-09T16:00:00Z"), "2026-07-01");
    expect(until.status).toBe("pause_program_ended");
    expect(until.sponsorCover).toEqual({ startsOn: "2026-06-14", endsOn: "2026-08-08" });
    const [open] = issuesFor(paused(null), "2026-07-01");
    expect(open.status).toBe("pause_program_ended");
    expect(open.sponsorCover).toEqual({ startsOn: "2026-06-14", endsOn: null });
  });
});

describe("sponsoredCoverFor for the other statuses", () => {
  const row = (status: ScheduleRow["status"], extra: Partial<ScheduleRow> = {}) => ({ status, expectedDate: "2026-03-09", transactions: [], ...extra });

  it("starts an ordinary row on its first unpaid day, open-ended, as before", () => {
    expect(sponsoredCoverFor(row("unpaid_behind"))).toEqual({ startsOn: "2026-03-09", endsOn: null });
    expect(sponsoredCoverFor(row("missed", { expectedDate: null }))).toBeNull();
  });

  it("starts a short pause on its skipped days", () => {
    expect(sponsoredCoverFor(row("paused_short", { expectedDate: null, coverFrom: "2026-12-12", coverTo: "2027-01-11" }))).toEqual({ startsOn: "2026-12-12", endsOn: "2027-01-11" });
  });

  it("gives a pause-and-program status with no day nothing, and never falls back to its resume date", () => {
    expect(sponsoredCoverFor(row("pause_resumes_late"))).toBeNull();
    expect(sponsoredCoverFor(row("pause_program_ended", { coverFrom: "2026-06-14" }))).toEqual({ startsOn: "2026-06-14", endsOn: null });
  });
});
