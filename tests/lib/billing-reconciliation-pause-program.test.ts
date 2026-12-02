import { describe, expect, it } from "vitest";
import {
  ROW_STATUS_LABELS,
  buildSchedules,
  isPauseProgramStatus,
  summarize,
  type ReconInput,
  type ReconInvoice,
  type ReconSubscription,
  type ReconWindow,
  type ScheduleRow,
} from "@/lib/billing-reconciliation";
import { buildIssues, issueGroupOf } from "@/lib/billing-issues";
import { toReconSubscription } from "@/lib/billing-reconciliation-loader";
import { STATUS_CLASS } from "@/components/billing-status-class";

const MEMBER = "mbr_AAAAAAAAAAA1";
const CUSTOMER = "cus_1";
const PRODUCT = "prod_member";
const PLAN_PRODUCT = "prod_plan";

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
const paused = (resumesAt: string | null, extra: Partial<ReconSubscription> = {}): ReconSubscription => ({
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
  ...extra,
});
const window = (startDate: string, endDate: string | null): ReconWindow => ({ memberId: MEMBER, startDate, endDate });

/** A member paid in January and February, then joined a program (10 March to 14 June) that includes membership, and the subscription was paused. */
const run = (over: Partial<ReconInput> = {}, status = "active"): ScheduleRow[] =>
  buildSchedules({
    today: "2026-05-20",
    members: [{ id: MEMBER, status, stripeCustomerIds: [CUSTOMER] }],
    membershipProductIds: new Set([PRODUCT]),
    invoices: [invoice("in_01", "2026-01-09T15:00:00Z"), invoice("in_02", "2026-02-09T15:00:00Z")],
    charges: [],
    subscriptions: [paused("2026-06-14T16:00:00Z")],
    hiatuses: [],
    programWindows: [window("2026-03-10", "2026-06-14")],
    ...over,
  })[0]?.rows.filter((r) => r.needsAttention) ?? [];
const pauseRows = (rows: ScheduleRow[]) => rows.filter((r) => isPauseProgramStatus(r.status));

describe("a paused membership inside a program: the row", () => {
  it("has none when billing resumes the day the program ends", () => {
    expect(run()).toEqual([]);
  });

  it("flags a resume before the program ends, with the first charge and what to do", () => {
    const rows = run({ subscriptions: [paused("2026-06-07T16:00:00Z")] });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      status: "pause_resumes_early",
      needsAttention: true,
      cause: "program",
      expectedDate: "2026-06-07",
      expectedAmountCents: 4700,
      currency: "usd",
      month: "2026-05",
    });
    expect(rows[0].reason).toBe(
      "Billing resumes 7 days before the program ends (2026-06-07 vs 2026-06-14): the first charge on 2026-06-07 ($47.00) comes while the program still covers the membership. Change the resume date in Stripe to 2026-06-14."
    );
  });

  it("flags a resume after the program ends and names the unbilled days", () => {
    const rows = run({ subscriptions: [paused("2026-08-09T16:00:00Z")] });
    expect(rows[0]).toMatchObject({ status: "pause_resumes_late", needsAttention: true, expectedDate: "2026-06-14", expectedAmountCents: 8773 });
    expect(rows[0].reason).toContain("Billing resumes 56 days after the program ends (2026-08-09 vs 2026-06-14): the membership goes unbilled for 56 days (about $87.73).");
  });

  it("flags a pause with no resume date", () => {
    const rows = run({ subscriptions: [paused(null)] });
    expect(rows[0]).toMatchObject({ status: "pause_no_resume", needsAttention: true, expectedDate: null, expectedAmountCents: 4700 });
    expect(rows[0].reason).toContain("no resume date, but the program ends 2026-06-14");
  });

  it("flags a program that ended with the membership still paused, instead of the older rows that said the same", () => {
    const rows = run({ today: "2026-07-01", subscriptions: [paused("2026-08-09T16:00:00Z")] });
    expect(rows.map((r) => r.status)).toEqual(["pause_program_ended"]);
    expect(rows[0].reason).toContain("The program ended 2026-06-14 (17 days ago) and the membership is still paused in Stripe until 2026-08-09");
    expect(run({ today: "2026-07-01", subscriptions: [paused(null)] }).map((r) => r.status)).toEqual(["pause_program_ended"]);
  });

  it("goes by the Eastern day of the resume date", () => {
    expect(run({ subscriptions: [paused("2026-06-14T03:30:00Z")] }).map((r) => r.status)).toEqual(["pause_resumes_early"]); // 23:30 EDT on the 13th
    expect(run({ subscriptions: [paused("2026-06-14T04:30:00Z")] })).toEqual([]); // 00:30 EDT on the 14th
  });

  it("takes the tolerances from the input", () => {
    expect(run({ subscriptions: [paused("2026-06-20T16:00:00Z")], pauseTolerance: { earlyDays: 0, lateDays: 7 } })).toEqual([]);
    expect(run({ subscriptions: [paused("2026-06-20T16:00:00Z")] }).map((r) => r.status)).toEqual(["pause_resumes_late"]);
    expect(run({ subscriptions: [paused("2026-06-12T16:00:00Z")], pauseTolerance: { earlyDays: 2, lateDays: 3 } })).toEqual([]);
  });

  it("ends the chain of back-to-back cohorts, and keeps a cohort after a gap apart", () => {
    const chained = run({ subscriptions: [paused("2026-09-15T16:00:00Z")], programWindows: [window("2026-03-10", "2026-06-14"), window("2026-06-15", "2026-09-15")] });
    expect(chained).toEqual([]);
    const early = run({ subscriptions: [paused("2026-06-15T16:00:00Z")], programWindows: [window("2026-03-10", "2026-06-14"), window("2026-06-15", "2026-09-15")] });
    expect(early[0].reason).toContain("Billing resumes 92 days before the program ends (2026-06-15 vs 2026-09-15)");
    const gap = run({ subscriptions: [paused("2026-06-14T16:00:00Z")], programWindows: [window("2026-03-10", "2026-06-14"), window("2026-08-01", "2026-09-15")] });
    expect(gap).toEqual([]);
  });

  it("is not checked for a member on hiatus, whose pause the hiatus explains", () => {
    const late = paused("2026-08-09T16:00:00Z");
    expect(run({ subscriptions: [late] }, "on_hiatus").filter((r) => isPauseProgramStatus(r.status))).toEqual([]);
    const withHiatus = run({ subscriptions: [late], hiatuses: [window("2026-05-01", "2026-08-09")] });
    expect(pauseRows(withHiatus)).toEqual([]);
  });

  it("is checked for a member who had a hiatus that is over", () => {
    const rows = run({ subscriptions: [paused("2026-08-09T16:00:00Z")], hiatuses: [window("2025-06-01", "2025-07-01")] });
    expect(pauseRows(rows).map((r) => r.status)).toEqual(["pause_resumes_late"]);
  });

  it("is not checked for a member who is not active, for no program, or for a payment plan", () => {
    const late = paused("2026-08-09T16:00:00Z");
    expect(pauseRows(run({ subscriptions: [late] }, "cancelled"))).toEqual([]);
    expect(pauseRows(run({ subscriptions: [late], programWindows: [] }))).toEqual([]);
    expect(pauseRows(run({ subscriptions: [paused("2026-08-09T16:00:00Z", { productIds: [PLAN_PRODUCT] })] }))).toEqual([]);
    expect(pauseRows(run({ subscriptions: [paused("2026-08-09T16:00:00Z", { canceledAt: "2026-04-01T00:00:00Z" })] }))).toEqual([]);
  });

  it("reads a subscription with no product list as the membership", () => {
    expect(pauseRows(run({ subscriptions: [paused("2026-08-09T16:00:00Z", { productIds: undefined })] })).map((r) => r.status)).toEqual(["pause_resumes_late"]);
    expect(pauseRows(run({ subscriptions: [paused("2026-08-09T16:00:00Z", { productIds: [] })] })).map((r) => r.status)).toEqual(["pause_resumes_late"]);
  });

  it("is not checked for a pause that came after the program ended and a later payment", () => {
    const rows = run({ today: "2026-09-01", invoices: [invoice("in_01", "2026-01-09T15:00:00Z"), invoice("in_07", "2026-07-09T15:00:00Z")], subscriptions: [paused("2026-10-09T16:00:00Z")] });
    expect(pauseRows(rows)).toEqual([]);
  });
});

describe("a paused membership inside a program: the summary and the issues", () => {
  const schedules = () =>
    buildSchedules({
      today: "2026-05-20",
      members: [{ id: MEMBER, status: "active", stripeCustomerIds: [CUSTOMER] }],
      membershipProductIds: new Set([PRODUCT]),
      invoices: [invoice("in_01", "2026-01-09T15:00:00Z")],
      charges: [],
      subscriptions: [paused("2026-06-07T16:00:00Z")],
      hiatuses: [],
      programWindows: [window("2026-03-10", "2026-06-14")],
    });

  it("counts the row by status and as needing a look", () => {
    expect(summarize(schedules())).toMatchObject({ needsAttention: 1, membersWithProblems: 1, byStatus: { pause_resumes_early: 1, pause_resumes_late: 0 } });
  });

  it("puts it in its own group with a plain label and a colour", () => {
    const overview = { schedules: schedules(), members: new Map([[MEMBER, { id: MEMBER, name: "Ada Example", displayName: "Ada E.", status: "active" }]]), today: "2026-05-20" };
    const [issue] = buildIssues(overview);
    expect(issue).toMatchObject({ memberName: "Ada E.", status: "pause_resumes_early", statusLabel: "Resumes before the program ends", group: "pause", amountCents: 4700 });
    expect(issueGroupOf("membership", { status: "pause_program_ended", cause: "program" })).toBe("pause");
    expect(ROW_STATUS_LABELS.pause_resumes_late).toBe("Resumes after the program ends");
    expect(ROW_STATUS_LABELS.pause_no_resume).toBe("Paused, no resume date");
    expect(ROW_STATUS_LABELS.pause_program_ended).toBe("Program ended, still paused");
    expect(STATUS_CLASS.pause_resumes_early).toContain("red");
  });
});

describe("toReconSubscription", () => {
  it("carries the product ids of the subscription's items", () => {
    const row = {
      stripe_subscription_id: "sub_1",
      stripe_customer_id: CUSTOMER,
      status: "active",
      created_at_stripe: "2026-01-09T15:00:00Z",
      canceled_at: null,
      data: { items: { data: [{ price: { product: PRODUCT } }] }, pause_collection: { behavior: "keep_as_draft", resumes_at: 1_781_452_800 } },
    } as never;
    expect(toReconSubscription(row)).toMatchObject({ productIds: [PRODUCT], paused: true });
  });
});
