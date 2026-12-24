import { describe, it, expect } from "vitest";
import {
  moneyAtStake,
  scheduleTotals,
  ISSUE_GROUPS,
  LEGACY_FILTERS,
  ageInDays,
  buildIssues,
  compareUrgency,
  daysBetween,
  hubStatusLabel,
  issueAmountCents,
  issueGroupOf,
  issueSinceDay,
  issueTotals,
  parseHubStatusFilter,
  parseIssueFilter,
  selectIssues,
  acknowledgementsForSchedules,
  parseShowAcknowledged,
  splitByAcknowledgement,
  type Issue,
} from "@/lib/billing-issues";
import type { AckRecord, AckView } from "@/lib/billing-acknowledgements";
import { ROW_STATUSES, easternDay, type PurchaseSchedule, type ScheduleRow, type ScheduleTransaction } from "@/lib/billing-reconciliation";

const MEMBER = "mbr_AAAAAAAAAAA1";

const tx = (id: string, day: string, extra: Partial<ScheduleTransaction> = {}): ScheduleTransaction => ({
  invoiceId: id,
  chargeIds: [],
  day,
  billedCents: 4700,
  keptCents: 0,
  refundedCents: 0,
  invoiceStatus: "open",
  failureCodes: [],
  attempts: 0,
  ...extra,
});
const row = (key: string, status: ScheduleRow["status"], extra: Partial<ScheduleRow> = {}): ScheduleRow => ({
  key,
  expectedDate: null,
  expectedAmountCents: null,
  month: "2026-03",
  status,
  reason: "r",
  needsAttention: true,
  cause: null,
  transactions: [],
  currency: "usd",
  ...extra,
});
const issue = (key: string, extra: Partial<Issue> = {}): Issue => ({
  key,
  memberId: MEMBER,
  purchaseType: "membership",
  memberName: "Ada",
  legalName: null,
  purchaseLabel: "Membership",
  offerName: null,
  event: null,
  status: "missed",
  statusLabel: "Missed",
  group: "collect",
  cause: null,
  reason: "r",
  amountCents: null,
  currency: "usd",
  sinceDay: null,
  sponsorCover: null,
  ageDays: null,
  whenLabel: null,
  hubStatus: "active",
  hubStatusLabel: "Active",
  transactions: [],
  catchUpSuggestion: null,
  ack: null,
  ...extra,
});

describe("days and age", () => {
  it("counts calendar days between Eastern days", () => {
    expect(daysBetween("2026-05-09", "2026-06-01")).toBe(23);
    expect(daysBetween("2026-06-01", "2026-06-01")).toBe(0);
    expect(daysBetween("2025-12-31", "2026-01-01")).toBe(1);
  });

  it("is not thrown off by a daylight saving change (a 23 or 25 hour day)", () => {
    // Spring forward: Sunday 2026-03-08. Fall back: Sunday 2026-11-01.
    expect(ageInDays("2026-03-07", "2026-03-09")).toBe(2);
    expect(ageInDays("2026-03-08", "2026-03-09")).toBe(1);
    expect(ageInDays("2026-10-31", "2026-11-02")).toBe(2);
    expect(ageInDays("2026-11-01", "2026-11-02")).toBe(1);
    expect(ageInDays("2026-03-01", "2026-04-01")).toBe(31);
    expect(ageInDays("2026-10-01", "2026-12-01")).toBe(61);
  });

  it("reads today as the Eastern day, so 23:30 and 00:30 Eastern are a day apart whatever the server's zone", () => {
    // 2026-06-01 23:30 EDT is 2026-06-02 03:30 UTC; 00:30 EDT on the 2nd is 04:30 UTC.
    const lateEvening = easternDay("2026-06-02T03:30:00Z");
    const afterMidnight = easternDay("2026-06-02T04:30:00Z");
    expect(lateEvening).toBe("2026-06-01");
    expect(afterMidnight).toBe("2026-06-02");
    expect(ageInDays("2026-05-09", lateEvening)).toBe(23);
    expect(ageInDays("2026-05-09", afterMidnight)).toBe(24);
    // The same across the fall-back night: 00:30 EST on 2026-11-02 is 05:30 UTC, 23:30 EST on the 1st is 04:30 UTC.
    expect(ageInDays("2026-10-01", easternDay("2026-11-02T04:30:00Z"))).toBe(31);
    expect(ageInDays("2026-10-01", easternDay("2026-11-02T05:30:00Z"))).toBe(32);
  });

  it("has no age without a day, and never a negative one", () => {
    expect(ageInDays(null, "2026-06-01")).toBeNull();
    expect(ageInDays("2026-06-05", "2026-06-01")).toBe(0);
  });

  it("dates an issue from its expected day, else its earliest transaction, else none", () => {
    expect(issueSinceDay({ expectedDate: "2026-04-09", transactions: [tx("a", "2026-04-11")] })).toBe("2026-04-09");
    expect(issueSinceDay({ expectedDate: null, transactions: [tx("a", "2026-05-02"), tx("b", "2026-04-02")] })).toBe("2026-04-02");
    expect(issueSinceDay({ expectedDate: null, transactions: [] })).toBeNull();
  });
});

describe("the amount at stake", () => {
  it("is what was billed and not collected for an unpaid row, the whole run", () => {
    expect(issueAmountCents(row("a", "unpaid_behind", { expectedAmountCents: 1, transactions: [tx("i1", "2026-04-09"), tx("i2", "2026-05-09")] }))).toBe(9400);
    expect(issueAmountCents(row("a", "unpaid_earlier", { expectedAmountCents: 4700, transactions: [] }))).toBe(4700);
    expect(issueAmountCents(row("a", "invoice_overdue", { expectedAmountCents: 1, transactions: [tx("i1", "2026-04-09", { billedCents: 15400 }), tx("i2", "2026-05-09", { billedCents: 15400 })] }))).toBe(30800);
  });

  it("is what was kept for a payment that should not have happened", () => {
    expect(issueAmountCents(row("a", "charged_when_not_expected", { transactions: [tx("i1", "2026-04-09", { invoiceStatus: "paid", keptCents: 4200, billedCents: 4700 })] }))).toBe(4200);
    expect(issueAmountCents(row("a", "unexpected", { transactions: [tx("i1", "2026-04-09", { invoiceStatus: "paid", keptCents: 0, billedCents: 4700, refundedCents: 4700 })] }))).toBe(4700);
  });

  it("is the expected amount for a missing payment, else what its transactions billed, else nothing", () => {
    expect(issueAmountCents(row("a", "missed", { expectedAmountCents: 4700 }))).toBe(4700);
    expect(issueAmountCents(row("a", "missing_payment", { expectedAmountCents: 50000 }))).toBe(50000);
    expect(issueAmountCents(row("a", "missing_payment", { expectedAmountCents: null, transactions: [tx("i1", "2026-04-09")] }))).toBe(4700);
    expect(issueAmountCents(row("a", "hub_stripe_disagree"))).toBeNull();
    expect(issueAmountCents(row("a", "unrecorded_gap", { expectedAmountCents: 0 }))).toBeNull();
  });
});

describe("groups", () => {
  it("puts every status that needs attention in exactly one group, and every group is reachable", () => {
    const seen = new Set<string>();
    for (const status of ROW_STATUSES) {
      for (const type of ["membership", "event", "other"] as const) {
        const group = issueGroupOf(type, { status, cause: null });
        expect(ISSUE_GROUPS.map((g) => g.id)).toContain(group);
        seen.add(group);
      }
    }
    expect([...seen].sort()).toEqual(ISSUE_GROUPS.map((g) => g.id).sort());
  });

  it("sorts rows into the groups staff act on", () => {
    expect(issueGroupOf("membership", { status: "unpaid_behind", cause: null })).toBe("collect");
    expect(issueGroupOf("membership", { status: "unpaid_earlier", cause: null })).toBe("collect");
    expect(issueGroupOf("membership", { status: "missed", cause: null })).toBe("collect");
    expect(issueGroupOf("membership", { status: "missed", cause: "after_hiatus" })).toBe("hiatus");
    expect(issueGroupOf("membership", { status: "missed", cause: "program" })).toBe("hiatus");
    expect(issueGroupOf("membership", { status: "charged_when_not_expected", cause: "pause" })).toBe("hiatus");
    expect(issueGroupOf("membership", { status: "hiatus_mismatch", cause: "hiatus_billing_day" })).toBe("hiatus");
    expect(issueGroupOf("membership", { status: "unrecorded_gap", cause: "gap" })).toBe("hiatus");
    expect(issueGroupOf("membership", { status: "hub_stripe_disagree", cause: "hiatus" })).toBe("disagree");
    expect(issueGroupOf("event", { status: "missing_payment", cause: "event" })).toBe("purchases");
    expect(issueGroupOf("course", { status: "granted_not_recorded", cause: "granted" })).toBe("purchases");
    expect(issueGroupOf("event", { status: "unexplained_payment", cause: "event" })).toBe("purchases");
    expect(issueGroupOf("membership", { status: "unexpected", cause: null })).toBe("unexpected");
    expect(issueGroupOf("event", { status: "unexpected", cause: "granted" })).toBe("unexpected");
    expect(issueGroupOf("other", { status: "invoice_overdue", cause: null })).toBe("collect");
  });

  it("narrows to the overdue invoices of other products, which also count as unpaid invoices", () => {
    const { legacy } = parseIssueFilter("overdue_other");
    expect(legacy?.match({ status: "invoice_overdue", cause: null })).toBe(true);
    expect(legacy?.match({ status: "unpaid_behind", cause: null })).toBe(false);
    expect(parseIssueFilter("payment").legacy?.match({ status: "invoice_overdue", cause: null })).toBe(true);
  });

  it("puts an event's overdue Stripe product invoices under Collect money and any unpaid invoice, not under other products", () => {
    expect(issueGroupOf("event", { status: "invoice_overdue", cause: "event" })).toBe("collect");
    expect(parseIssueFilter("overdue_other").legacy?.match({ status: "invoice_overdue", cause: "event" })).toBe(false);
    expect(parseIssueFilter("payment").legacy?.match({ status: "invoice_overdue", cause: "event" })).toBe(true);
  });

  it("keeps the old filter ids, and a group id wins over an old one of the same name", () => {
    expect(LEGACY_FILTERS.map((f) => f.id)).toEqual(expect.arrayContaining(["behind", "paying_again", "payment", "missed", "charged_hiatus", "missed_after_hiatus", "unrecorded_gap", "hiatus_mismatch", "billing_day", "program", "missing_payment", "unexplained_payment", "granted"]));
    expect(parseIssueFilter("collect")).toEqual({ group: "collect", legacy: null });
    expect(parseIssueFilter("disagree")).toEqual({ group: "disagree", legacy: null });
    expect(parseIssueFilter("unexpected")).toEqual({ group: "unexpected", legacy: null });
    expect(parseIssueFilter("behind")).toMatchObject({ group: null, legacy: { id: "behind" } });
    expect(parseIssueFilter("nonsense")).toEqual({ group: null, legacy: null });
    expect(parseIssueFilter(undefined)).toEqual({ group: null, legacy: null });
    expect(parseHubStatusFilter("hiatus")).toBe("hiatus");
    expect(parseHubStatusFilter("x")).toBe("all");
  });

  it("names the Hub's statuses", () => {
    expect(hubStatusLabel("on_hiatus")).toBe("On hiatus");
    expect(hubStatusLabel("alumni_gone")).toBe("alumni gone");
  });
});

describe("urgency order", () => {
  const order = (issues: Issue[]) => [...issues].sort(compareUrgency).map((i) => i.key);

  it("puts members who are behind first, whatever the amount or age", () => {
    const issues = [
      issue("big-old", { status: "unpaid_earlier", amountCents: 90000, ageDays: 400 }),
      issue("behind-small", { status: "unpaid_behind", amountCents: 100, ageDays: 1 }),
    ];
    expect(order(issues)).toEqual(["behind-small", "big-old"]);
  });

  it("then the largest amount, then the oldest", () => {
    const issues = [
      issue("old-small", { amountCents: 4700, ageDays: 300 }),
      issue("new-big", { amountCents: 50000, ageDays: 2 }),
      issue("old-same", { amountCents: 4700, ageDays: 400 }),
      issue("behind-b", { status: "unpaid_behind", amountCents: 4700, ageDays: 10 }),
      issue("behind-a", { status: "unpaid_behind", amountCents: 9400, ageDays: 5 }),
    ];
    expect(order(issues)).toEqual(["behind-a", "behind-b", "new-big", "old-same", "old-small"]);
  });

  it("puts rows with no amount or age after those with one, then by name and key so the order is stable", () => {
    const issues = [
      issue("z", { memberName: "Zed" }),
      issue("b2", { memberName: "Bea", amountCents: null, ageDays: 3 }),
      issue("a", { memberName: "Ada" }),
      issue("b1", { memberName: "Bea" }),
      issue("has-amount", { amountCents: 100, ageDays: null }),
    ];
    expect(order(issues)).toEqual(["has-amount", "b2", "a", "b1", "z"]);
  });
});

describe("buildIssues and selecting", () => {
  const schedule = (rows: ScheduleRow[], extra: Partial<PurchaseSchedule> = {}): PurchaseSchedule => ({ purchaseType: "membership", label: "Membership", memberId: MEMBER, start: null, end: null, notes: [], rows, ...extra });
  const overview = (schedules: PurchaseSchedule[], member = { id: MEMBER, name: "Ada Example", displayName: "Ada E." as string | null, status: "active" }) => ({ schedules, members: new Map([[MEMBER, member]]), today: "2026-06-01" });

  it("makes one issue per row that needs attention, with amount, age and the member as shown, keeping the row's key", () => {
    const issues = buildIssues(
      overview([
        schedule([
          row("k1", "unpaid_behind", { expectedDate: "2026-04-09", transactions: [tx("in_1", "2026-04-09", { attempts: 1, failureCodes: ["card_declined"] })] }),
          row("k2", "paid", { needsAttention: false }),
          row("k3", "hub_stripe_disagree", { reason: "disagree" }),
        ]),
      ])
    );
    expect(issues.map((i) => i.key)).toEqual(["k1", "k3"]);
    expect(issues[0]).toMatchObject({
      memberName: "Ada E.",
      legalName: "Ada Example",
      amountCents: 4700,
      ageDays: 53,
      sinceDay: "2026-04-09",
      group: "collect",
      hubStatusLabel: "Active",
      statusLabel: "Unpaid, behind",
    });
    expect(issues[0].transactions[0]).toMatchObject({ id: "in_1", stripeUrl: "https://dashboard.stripe.com/invoices/in_1", description: "Membership invoice", statusLabel: "Failed" });
    expect(issues[1]).toMatchObject({ amountCents: null, ageDays: null, sinceDay: null });
  });

  it("carries a catch-up suggestion from the row to its issue, and null when there is none", () => {
    const catchUpSuggestion = { settlingInvoiceId: "in_catch", settlingDay: "2026-07-16", settlingCents: 9400, invoices: [{ invoiceId: "in_may", day: "2026-05-11", billedCents: 9400, status: "open" }] };
    const issues = buildIssues(overview([schedule([row("k1", "unexpected", { catchUpSuggestion }), row("k2", "unexpected")])]));
    expect(issues.map((i) => i.catchUpSuggestion)).toEqual([catchUpSuggestion, null]);
  });

  it("shows the legal name only where it differs from the name shown, and a charge links to Stripe's payment page", () => {
    const [plain] = buildIssues(overview([schedule([row("k", "unexpected", { transactions: [tx("ch_1", "2026-05-01", { kind: "charge", invoiceStatus: "paid", keptCents: 100 })] })])], { id: MEMBER, name: "Ada Example", displayName: null, status: "on_hiatus" }));
    expect(plain.memberName).toBe("Ada Example");
    expect(plain.legalName).toBeNull();
    expect(plain.hubStatusLabel).toBe("On hiatus");
    expect(plain.transactions[0]).toMatchObject({ stripeUrl: "https://dashboard.stripe.com/payments/ch_1", description: "Membership payment" });
  });

  it("falls back to the member id when the member is unknown, and names the offer of a purchase", () => {
    const issues = buildIssues({
      today: "2026-06-01",
      members: new Map(),
      schedules: [schedule([row("k", "missing_payment")], { purchaseType: "event", label: "Retreat", purchase: { purchaseId: "p", offerName: "Retreat ticket", priceText: null, day: null, amountCents: null, quantity: 1, granted: false, status: "active" }, event: { id: "e", slug: "retreat", title: "Retreat" } })],
    });
    expect(issues[0]).toMatchObject({ memberName: MEMBER, legalName: null, hubStatus: "", offerName: "Retreat ticket", event: { slug: "retreat", title: "Retreat" } });
  });

  it("selects by group, old filter and Hub status, and totals rows, members and money", () => {
    const issues = [
      issue("a", { group: "collect", status: "unpaid_behind", amountCents: 9400, memberId: "m1" }),
      issue("b", { group: "collect", status: "missed", amountCents: 4700, memberId: "m1", hubStatus: "on_hiatus" }),
      issue("c", { group: "disagree", status: "hub_stripe_disagree", memberId: "m2", hubStatus: "cancelled" }),
      issue("d", { group: "purchases", status: "missing_payment", amountCents: 100, currency: "eur", memberId: "m3" }),
    ];
    const keys = (group: Parameters<typeof selectIssues>[1]["filter"], hub: "all" | "active" | "hiatus" | "cancelled" = "all") => selectIssues(issues, { filter: group, hub }).map((i) => i.key);
    expect(keys(parseIssueFilter(undefined))).toEqual(["a", "b", "c", "d"]);
    expect(keys(parseIssueFilter("collect"))).toEqual(["a", "b"]);
    expect(keys(parseIssueFilter("behind"))).toEqual(["a"]);
    expect(keys(parseIssueFilter("collect"), "active")).toEqual(["a"]);
    expect(keys(parseIssueFilter(undefined), "hiatus")).toEqual(["b"]);
    expect(keys(parseIssueFilter(undefined), "cancelled")).toEqual(["c"]);
    expect(issueTotals(issues)).toEqual({
      rows: 4,
      members: 3,
      byCurrency: [
        { currency: "usd", cents: 14100 },
        { currency: "eur", cents: 100 },
      ],
    });
    expect(issueTotals([])).toEqual({ rows: 0, members: 0, byCurrency: [] });
  });
});

describe("acknowledgements in the overview", () => {
  const schedule = (rows: ScheduleRow[], extra: Partial<PurchaseSchedule> = {}): PurchaseSchedule => ({ purchaseType: "membership", label: "Membership", memberId: MEMBER, start: null, end: null, notes: [], rows, ...extra });
  const overview = (schedules: PurchaseSchedule[]) => ({ schedules, members: new Map([[MEMBER, { id: MEMBER, name: "Ada Example", displayName: null as string | null, status: "active" }]]), today: "2026-06-01" });
  const record = (extra: Partial<AckRecord> = {}): AckRecord => ({
    rowKey: "k1",
    memberId: MEMBER,
    purchaseType: "event",
    reason: "dismissed",
    note: null,
    statusAtAck: "missing_payment",
    amountCentsAtAck: 69700,
    acknowledgedBy: "user-1",
    acknowledgedAt: "2026-06-01T03:30:00Z",
    revokedBy: null,
    revokedAt: null,
    ...extra,
  });
  const purchase = (status: ScheduleRow["status"], expectedAmountCents: number | null = 69700) =>
    schedule([row("k1", status, { expectedAmountCents })], { purchaseType: "event", label: "Seed Launch" });
  const ack = (a: AckView | null) => a ?? undefined;

  it("carries the acknowledgement on its row, with who and the Eastern day it was marked", () => {
    const [i] = buildIssues(overview([purchase("missing_payment")]), new Map([["k1", record()]]), new Map([["user-1", "dana@example.test"]]));
    expect(i.purchaseType).toBe("event");
    expect(i.ack).toEqual({ reason: "dismissed", note: null, by: "dana@example.test", day: "2026-05-31", statusAtAck: "missing_payment", amountCentsAtAck: 69700, state: "applies" });
  });

  it("takes an acknowledgement off the to-do list only while the row is what staff saw", () => {
    const acks = new Map([["k1", record()]]);
    const same = buildIssues(overview([purchase("missing_payment")]), acks);
    expect(same[0].ack?.state).toBe("applies");
    const statusChanged = buildIssues(overview([purchase("unexplained_payment")]), acks);
    expect(statusChanged[0].ack?.state).toBe("changed");
    const grew = buildIssues(overview([purchase("missing_payment", 99700)]), acks);
    expect(grew[0].ack?.state).toBe("changed");
    const split = (issues: Issue[]) => splitByAcknowledgement(issues);
    expect(split(same)).toMatchObject({ open: [], acknowledged: [{ key: "k1" }] });
    expect(split(statusChanged).open.map((x) => x.key)).toEqual(["k1"]);
    expect(split(grew).acknowledged).toEqual([]);
  });

  it("ignores a revoked acknowledgement, and one for a row that is not in the list", () => {
    const [revoked] = buildIssues(overview([purchase("missing_payment")]), new Map([["k1", record({ revokedAt: "2026-06-02T00:00:00Z", revokedBy: "user-2" })]]));
    expect(revoked.ack).toBeNull();
    const [other] = buildIssues(overview([purchase("missing_payment")]), new Map([["elsewhere", record({ rowKey: "elsewhere" })]]));
    expect(other.ack).toBeNull();
  });

  it("lists acknowledged rows after the others, however large", () => {
    const rows = [row("k1", "missing_payment", { expectedAmountCents: 69700 }), row("k2", "missed", { expectedAmountCents: 100 })];
    const issues = buildIssues(overview([schedule(rows, { purchaseType: "event" })]), new Map([["k1", record()]]));
    expect(issues.map((i) => i.key)).toEqual(["k2", "k1"]);
    expect(compareUrgency(issue("a", { ack: { ...(issues[1].ack as AckView) } }), issue("b"))).toBeGreaterThan(0);
  });

  it("counts only what still needs a look, and the acknowledged rows apart", () => {
    const rows = [row("k1", "missing_payment", { expectedAmountCents: 69700 }), row("k2", "missed", { expectedAmountCents: 4700 })];
    const issues = buildIssues(overview([schedule(rows)]), new Map([["k1", record({ statusAtAck: "missing_payment" })]]));
    const { open, acknowledged } = splitByAcknowledgement(issues);
    expect(issueTotals(open)).toEqual({ rows: 1, members: 1, byCurrency: [{ currency: "usd", cents: 4700 }] });
    expect(issueTotals(acknowledged)).toEqual({ rows: 1, members: 1, byCurrency: [{ currency: "usd", cents: 69700 }] });
  });

  it("gives the member's own tab the same judgement, for the rows that were marked", () => {
    const schedules = [schedule([row("k1", "missing_payment", { expectedAmountCents: 69700 }), row("k2", "missed")], { purchaseType: "event" })];
    const views = acknowledgementsForSchedules(schedules, new Map([["k1", record()]]));
    expect(Object.keys(views)).toEqual(["k1"]);
    expect(ack(views.k1)?.state).toBe("applies");
    expect(acknowledgementsForSchedules([schedule([row("k1", "unexplained_payment")])], new Map([["k1", record()]])).k1.state).toBe("changed");
  });

  it("reads ?ack=1 as show acknowledged, and anything else as hidden", () => {
    expect(parseShowAcknowledged("1")).toBe(true);
    expect(parseShowAcknowledged(undefined)).toBe(false);
    expect(parseShowAcknowledged("0")).toBe(false);
  });
});

describe("scheduleTotals", () => {
  const r = (key: string, status: ScheduleRow["status"], needsAttention: boolean, expectedAmountCents: number | null, currency = "usd"): ScheduleRow => ({
    key, expectedDate: "2026-03-09", expectedAmountCents, month: "2026-03", status, reason: "", needsAttention, cause: null, transactions: [], currency,
  });

  it("adds up the rows that need a look, per currency, leaving out settled rows and rows with no amount", () => {
    const totals = scheduleTotals(
      [{ rows: [r("a", "paid", false, 4700), r("b", "missed", true, 4700), r("c", "missed", true, 2000, "eur"), r("d", "missed", true, null)] }, { rows: [r("e", "missed", true, 4700)] }],
      (key) => key === "e"
    );
    expect(totals).toEqual({ rows: 3, byCurrency: [{ currency: "usd", cents: 4700 }, { currency: "eur", cents: 2000 }] });
    expect(moneyAtStake(totals.byCurrency)).toBe("$47.00 + €20.00");
  });

  it("is empty with nothing to look at", () => {
    expect(scheduleTotals([])).toEqual({ rows: 0, byCurrency: [] });
    expect(moneyAtStake([])).toBe("$0.00");
  });
});
