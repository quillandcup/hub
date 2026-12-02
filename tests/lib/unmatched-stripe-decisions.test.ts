import { describe, it, expect } from "vitest";
import { InMemoryDataset } from "@/lib/data/in-memory";
import { createInMemoryRepos } from "@/lib/data/repos";
import { matchStripeCustomersToMembers, notMemberCustomerIds, ownersOfStripeCustomers } from "@/lib/stripe-customer-owners";
import {
  describeStripeCustomerActivity,
  findUnmatchedStripeCustomers,
  loadUnmatchedStripePage,
  loadUnmatchedStripeSummary,
  summarizeUnmatchedStripeCustomers,
  type StripeCustomerFacts,
} from "@/lib/unmatched-stripe-customers";

const ADA = "mbr_AAAAAAAAAAA1";
const BEA = "mbr_AAAAAAAAAAA2";

const members = [
  { id: ADA, email: "ada@example.test", stripeCustomerId: "cus_ada" },
  { id: BEA, email: "bea@example.test", stripeCustomerId: null },
];
const emailAliases: { alias_email: string; canonical_email: string }[] = [];
const pay = (customer: string | null, at: string, amount: number) => ({ stripe_customer_id: customer, amount, amount_refunded: 0, created_at_stripe: at });
const decision = (stripeCustomerId: string, kind: "member" | "not_member", memberId: string | null = null) => ({ stripeCustomerId, kind, memberId });

describe("staff decisions in the matcher", () => {
  const stripeCustomers = [
    { stripe_customer_id: "cus_TEST_ada", email: "ada@example.test", name: null },
    { stripe_customer_id: "cus_TEST_gone", email: null, name: null },
    { stripe_customer_id: "cus_TEST_test", email: null, name: null },
  ];

  it("gives a customer to the member staff linked it to, even one with no email, and over the link and the email", () => {
    const matched = matchStripeCustomersToMembers({
      members,
      emailAliases,
      stripeCustomers,
      decisions: [decision("cus_TEST_gone", "member", BEA), decision("cus_TEST_ada", "member", BEA)],
    });
    expect(Object.fromEntries(matched)).toEqual({ cus_ada: ADA, cus_TEST_gone: BEA, cus_TEST_ada: BEA });
  });

  it("gives a not-a-member customer to nobody, and lists them for the callers that leave them out", () => {
    const decisions = [decision("cus_TEST_test", "not_member"), decision("cus_TEST_gone", "member", ADA)];
    expect(matchStripeCustomersToMembers({ members, emailAliases, stripeCustomers, decisions }).has("cus_TEST_test")).toBe(false);
    expect([...notMemberCustomerIds(decisions)]).toEqual(["cus_TEST_test"]);
    expect(notMemberCustomerIds(undefined).size).toBe(0);
  });

  it("leaves a customer with a member decision out of the unmatched list, and one set aside as not a member", () => {
    const rows = findUnmatchedStripeCustomers({
      members,
      emailAliases,
      stripeCustomers,
      payments: [pay("cus_TEST_gone", "2026-01-01T16:00:00Z", 100), pay("cus_TEST_test", "2026-01-01T16:00:00Z", 200), pay("cus_TEST_other", "2026-01-01T16:00:00Z", 300)],
      subscriptionCustomerIds: ["cus_TEST_gone", "cus_TEST_test"],
      decisions: [decision("cus_TEST_gone", "member", BEA), decision("cus_TEST_test", "not_member")],
    });
    expect(rows.map((r) => r.stripeCustomerId)).toEqual(["cus_TEST_other"]);
    expect(summarizeUnmatchedStripeCustomers(rows)).toEqual({ customers: 1, paidCents: 300 });
  });

  it("is what billing reconciliation reads: the owner of a customer with no email is the member staff linked", async () => {
    const repos = createInMemoryRepos(
      new InMemoryDataset({
        members: [{ id: ADA, name: "Ada Example", email: "ada@example.test", status: "active" }],
        stripeCustomers: [
          { stripe_customer_id: "cus_TEST_gone", email: null, name: null },
          { stripe_customer_id: "cus_TEST_other", email: null },
        ],
        stripeCustomerDecisions: [
          { id: "scdc_AAAAAAAAAAA1", stripe_customer_id: "cus_TEST_gone", kind: "member", member_id: ADA, reason: null, note: null, decided_by: null, decided_at: "2026-03-05T15:00:00Z" },
          { id: "scdc_AAAAAAAAAAA2", stripe_customer_id: "cus_TEST_other", kind: "not_member", member_id: null, reason: "test", note: null, decided_by: null, decided_at: "2026-03-05T15:00:00Z" },
        ],
      } as never)
    );
    const owners = await ownersOfStripeCustomers(repos, ["cus_TEST_gone", "cus_TEST_other"]);
    expect(Object.fromEntries(owners)).toEqual({ cus_TEST_gone: ADA });
  });
});

describe("describeStripeCustomerActivity", () => {
  const facts = (over: Partial<StripeCustomerFacts>): StripeCustomerFacts => ({ payments: 0, paidCents: 0, charges: 0, invoiceAttempts: 0, hasSubscription: true, ...over });

  it("says how many payments and what they came to", () => {
    expect(describeStripeCustomerActivity(facts({ payments: 3, paidCents: 14000, charges: 3 }))).toBe("3 payments totalling $140.00");
    expect(describeStripeCustomerActivity(facts({ payments: 1, paidCents: 4700, charges: 2 }))).toBe("1 payment totalling $47.00");
  });

  it("says when nothing was charged and nothing was tried", () => {
    expect(describeStripeCustomerActivity(facts({}))).toBe("No payments and no payment attempts");
  });

  it("says a subscription was tried and never charged, by a failed charge or an invoice attempt", () => {
    expect(describeStripeCustomerActivity(facts({ charges: 1 }))).toBe("Subscription only, nothing ever charged");
    expect(describeStripeCustomerActivity(facts({ invoiceAttempts: 2 }))).toBe("Subscription only, nothing ever charged");
    expect(describeStripeCustomerActivity(facts({ invoiceAttempts: 2, hasSubscription: false }))).toBe("Payment attempts only, nothing ever charged");
  });
});

describe("loadUnmatchedStripePage", () => {
  const dataset = (extra: Record<string, unknown> = {}) =>
    new InMemoryDataset({
      members: [
        { id: ADA, name: "Ada Lovelace", email: "ada@example.test", status: "active" },
        { id: BEA, name: "Beatrice Example", displayName: "Bea Pen", email: "bea@example.test", status: "active" },
      ],
      userProfiles: [{ id: "user-admin", email: "admin@example.test" }],
      // Three customers deleted in Stripe (no email), and one with an email.
      stripeCustomers: [
        { stripe_customer_id: "cus_TEST_trial", email: null },
        { stripe_customer_id: "cus_TEST_failed", email: null },
        { stripe_customer_id: "cus_TEST_paid", email: null },
        { stripe_customer_id: "cus_TEST_mail", email: "pat@elsewhere.test", name: "Pat Example" },
      ],
      stripeSubscriptions: [
        { stripe_subscription_id: "sub_1", stripe_customer_id: "cus_TEST_trial", status: "canceled" },
        { stripe_subscription_id: "sub_2", stripe_customer_id: "cus_TEST_failed", status: "canceled" },
      ],
      stripeInvoices: [{ stripe_invoice_id: "in_1", stripe_customer_id: "cus_TEST_failed", status: "uncollectible", attempt_count: 3, created_at_stripe: "2026-01-02T16:00:00Z" }],
      stripeCharges: [
        { stripe_charge_id: "ch_1", stripe_customer_id: "cus_TEST_paid", status: "succeeded", amount: 7000, amount_refunded: 0, created_at_stripe: "2026-02-01T16:00:00Z" },
        { stripe_charge_id: "ch_2", stripe_customer_id: "cus_TEST_paid", status: "succeeded", amount: 7000, amount_refunded: 0, created_at_stripe: "2026-03-01T16:00:00Z" },
        { stripe_charge_id: "ch_3", stripe_customer_id: "cus_TEST_mail", status: "succeeded", amount: 2500, amount_refunded: 0, created_at_stripe: "2026-03-01T16:00:00Z" },
      ],
      ...extra,
    } as never);

  it("says in plain words what each customer is", async () => {
    const { rows } = await loadUnmatchedStripePage(createInMemoryRepos(dataset()));
    const byId = Object.fromEntries(rows.map((r) => [r.stripeCustomerId, r]));
    expect(byId.cus_TEST_trial).toMatchObject({ email: null, activity: "No payments and no payment attempts" });
    expect(byId.cus_TEST_failed.activity).toBe("Subscription only, nothing ever charged");
    expect(byId.cus_TEST_paid.activity).toBe("2 payments totalling $140.00");
    expect(byId.cus_TEST_mail.activity).toBe("1 payment totalling $25.00");
  });

  it("takes decided customers off the list and shows them as handled, newest first, with who and why", async () => {
    const repos = createInMemoryRepos(
      dataset({
        stripeCustomerDecisions: [
          { id: "scdc_AAAAAAAAAAA1", stripe_customer_id: "cus_TEST_trial", kind: "not_member", member_id: null, reason: "deleted_no_activity", note: "Never used", decided_by: "user-admin", decided_at: "2026-03-05T15:00:00Z" },
          { id: "scdc_AAAAAAAAAAA2", stripe_customer_id: "cus_TEST_paid", kind: "member", member_id: BEA, reason: null, note: null, decided_by: "user-admin", decided_at: "2026-03-06T15:00:00Z" },
        ],
      })
    );
    const { rows, handled } = await loadUnmatchedStripePage(repos);
    expect(rows.map((r) => r.stripeCustomerId).sort()).toEqual(["cus_TEST_failed", "cus_TEST_mail"]);
    expect(handled).toEqual([
      expect.objectContaining({ stripeCustomerId: "cus_TEST_paid", kind: "member", memberName: "Bea Pen", reason: null, decidedBy: "admin@example.test", activity: "2 payments totalling $140.00" }),
      expect.objectContaining({ stripeCustomerId: "cus_TEST_trial", kind: "not_member", memberName: null, reason: "deleted_no_activity", note: "Never used", activity: "No payments and no payment attempts" }),
    ]);
    expect(await loadUnmatchedStripeSummary(repos)).toEqual({ customers: 2, paidCents: 2500 });
  });

  it("brings a customer back when its decision is undone, and the card goes to zero when all are decided", async () => {
    const repos = createInMemoryRepos(dataset({ stripeCharges: [], stripeInvoices: [] }));
    expect((await loadUnmatchedStripeSummary(repos)).customers).toBe(2);
    for (const id of ["cus_TEST_trial", "cus_TEST_failed"]) await repos.stripeCustomerDecisions.add({ stripeCustomerId: id, kind: "not_member", reason: "test", note: null, decidedBy: null });
    expect(await loadUnmatchedStripeSummary(repos)).toEqual({ customers: 0, paidCents: 0 });
    expect((await loadUnmatchedStripePage(repos)).handled).toHaveLength(2);

    await repos.stripeCustomerDecisions.remove("cus_TEST_trial");
    expect((await loadUnmatchedStripePage(repos)).rows.map((r) => r.stripeCustomerId)).toEqual(["cus_TEST_trial"]);
    expect(await loadUnmatchedStripeSummary(repos)).toEqual({ customers: 1, paidCents: 0 });
  });

  it("keeps a handled customer whose Stripe record and member are gone, by id", async () => {
    const repos = createInMemoryRepos(
      dataset({
        stripeCustomerDecisions: [{ id: "scdc_AAAAAAAAAAA3", stripe_customer_id: "cus_TEST_unknown", kind: "member", member_id: "mbr_AAAAAAAAAAA9", reason: null, note: null, decided_by: null, decided_at: "2026-03-05T15:00:00Z" }],
      })
    );
    const { handled } = await loadUnmatchedStripePage(repos);
    expect(handled).toEqual([expect.objectContaining({ stripeCustomerId: "cus_TEST_unknown", email: null, name: null, memberName: null, decidedBy: null, activity: "No payments and no payment attempts" })]);
  });

  it("returns nothing when there is nothing to show", async () => {
    expect(await loadUnmatchedStripePage(createInMemoryRepos(new InMemoryDataset({} as never)))).toEqual({ rows: [], handled: [] });
  });
});
