import { describe, it, expect } from "vitest";
import { InMemoryDataset } from "@/lib/data/in-memory";
import { createInMemoryRepos } from "@/lib/data/repos";
import { matchStripeCustomersToMembers } from "@/lib/stripe-customer-owners";
import {
  findUnmatchedStripeCustomers,
  loadUnmatchedStripeCustomers,
  loadUnmatchedStripeSummary,
  summarizeUnmatchedStripeCustomers,
} from "@/lib/unmatched-stripe-customers";

const ADA = "mbr_AAAAAAAAAAA1";
const BEA = "mbr_AAAAAAAAAAA2";

const members = [
  { id: ADA, email: "ada@example.test", stripeCustomerId: "cus_ada" },
  { id: BEA, email: "bea@example.test", stripeCustomerId: null },
];
const emailAliases = [{ alias_email: "bea.retreat@example.test", canonical_email: "bea@example.test" }];
const pay = (customer: string | null, at: string, amount: number, refunded = 0) => ({
  stripe_customer_id: customer,
  amount,
  amount_refunded: refunded,
  created_at_stripe: at,
});

describe("matchStripeCustomersToMembers", () => {
  it("prefers the member linked to the customer, then the member whose email or alias the customer has, in any case", () => {
    const matched = matchStripeCustomersToMembers({
      members,
      emailAliases,
      stripeCustomers: [
        { stripe_customer_id: "cus_ada", email: "someone-else@example.test" },
        { stripe_customer_id: "cus_ada_2", email: "ADA@example.test" },
        { stripe_customer_id: "cus_bea", email: "Bea.Retreat@example.test" },
        { stripe_customer_id: "cus_stranger", email: "stranger@example.test" },
        { stripe_customer_id: "cus_no_email", email: null },
      ],
    });
    expect(Object.fromEntries(matched)).toEqual({ cus_ada: ADA, cus_ada_2: ADA, cus_bea: BEA });
  });

  it("matches nobody when there are no members", () => {
    expect(matchStripeCustomersToMembers({ members: [], emailAliases: [], stripeCustomers: [{ stripe_customer_id: "cus_x", email: "x@example.test" }] }).size).toBe(0);
  });
});

describe("findUnmatchedStripeCustomers", () => {
  const stripeCustomers = [
    { stripe_customer_id: "cus_ada", email: "ada@example.test", name: "Ada Example" },
    { stripe_customer_id: "cus_bea", email: "bea.retreat@example.test", name: "Bea Example" },
    { stripe_customer_id: "cus_stranger", email: "stranger@example.test", name: "Sam Stranger" },
    { stripe_customer_id: "cus_trial", email: "trial@example.test", name: null },
  ];

  it("leaves out customers matched by the linked id or by an alias, and nets refunds for the rest, with their first and last payment", () => {
    const rows = findUnmatchedStripeCustomers({
      members,
      emailAliases,
      stripeCustomers,
      payments: [
        pay("cus_ada", "2026-01-01T16:00:00Z", 4700),
        pay("cus_bea", "2026-02-01T16:00:00Z", 60000),
        pay("cus_stranger", "2026-03-01T16:00:00Z", 2500),
        pay("cus_stranger", "2025-12-01T16:00:00Z", 10000, 4000),
        pay("cus_stranger", "2026-02-01T16:00:00Z", 2500),
        pay(null, "2026-02-01T16:00:00Z", 999),
      ],
      subscriptionCustomerIds: ["cus_ada", "cus_trial"],
    });
    expect(rows).toEqual([
      { stripeCustomerId: "cus_stranger", email: "stranger@example.test", name: "Sam Stranger", paidCents: 11000, payments: 3, firstPaidAt: "2025-12-01T16:00:00Z", lastPaidAt: "2026-03-01T16:00:00Z" },
      { stripeCustomerId: "cus_trial", email: "trial@example.test", name: null, paidCents: 0, payments: 0, firstPaidAt: null, lastPaidAt: null },
    ]);
    expect(summarizeUnmatchedStripeCustomers(rows)).toEqual({ customers: 2, paidCents: 11000 });
  });

  it("finds nothing when nobody paid", () => {
    const rows = findUnmatchedStripeCustomers({ members, emailAliases, stripeCustomers, payments: [], subscriptionCustomerIds: [] });
    expect(rows).toEqual([]);
    expect(summarizeUnmatchedStripeCustomers(rows)).toEqual({ customers: 0, paidCents: 0 });
  });

  it("keeps a customer the import has no record of, by id", () => {
    const rows = findUnmatchedStripeCustomers({ members, emailAliases, stripeCustomers: [], payments: [pay("cus_gone", "2026-01-01T16:00:00Z", 100)], subscriptionCustomerIds: [] });
    expect(rows).toEqual([expect.objectContaining({ stripeCustomerId: "cus_gone", email: null, name: null, paidCents: 100 })]);
  });
});

describe("loadUnmatchedStripeCustomers", () => {
  const charge = (id: string, customer: string, at: string, amount: number, extra: Record<string, unknown> = {}) => ({
    stripe_charge_id: id,
    stripe_customer_id: customer,
    status: "succeeded",
    amount,
    amount_refunded: 0,
    created_at_stripe: at,
    ...extra,
  });
  const dataset = (extra: Record<string, unknown> = {}) =>
    new InMemoryDataset({
      members: [
        { id: ADA, name: "Ada Lovelace", email: "ada@example.test", status: "active", stripeCustomerId: "cus_ada" },
        { id: BEA, name: "Beatrice Example", displayName: "Bea Pen", email: "sam.stranger@example.test", status: "active" },
      ],
      stripeCustomers: [
        { stripe_customer_id: "cus_ada", email: "ada@example.test" },
        { stripe_customer_id: "cus_stranger", email: "sam.stranger@elsewhere.test", name: "Beatrice Exampel" },
      ],
      stripeProducts: [{ stripe_product_id: "prod_m", name: "Quill & Cup Membership" }],
      kajabiOffers: [{ kajabi_offer_id: "off_retreat", name: "Example Retreat" }],
      stripeSubscriptions: [{ stripe_subscription_id: "sub_s", stripe_customer_id: "cus_stranger", status: "active", data: { items: { data: [{ price: { product: "prod_m" } }] } } }],
      stripeCharges: [
        charge("ch_a", "cus_ada", "2026-01-01T16:00:00Z", 4700),
        charge("ch_s1", "cus_stranger", "2026-02-01T16:00:00Z", 60000, { amount_refunded: 10000, data: { metadata: { kjb_offer_id: "off_retreat" } } }),
        charge("ch_s2", "cus_stranger", "2026-03-01T16:00:00Z", 4700, { status: "failed" }),
      ],
      ...extra,
    } as never);

  it("says what each customer bought and suggests members by display name", async () => {
    const rows = await loadUnmatchedStripeCustomers(createInMemoryRepos(dataset()));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ stripeCustomerId: "cus_stranger", paidCents: 50000, payments: 1, bought: ["Example Retreat", "Quill & Cup Membership"] });
    expect(rows[0].suggestions).toEqual([{ memberId: BEA, displayName: "Bea Pen", email: "sam.stranger@example.test" }]);
  });

  it("counts every payment past a thousand", async () => {
    const many = Array.from({ length: 1205 }, (_, i) => charge(`ch_${String(i).padStart(5, "0")}`, "cus_stranger", "2026-04-01T16:00:00Z", 100));
    const repos = createInMemoryRepos(dataset({ stripeCharges: many, stripeSubscriptions: [] }));
    expect(await loadUnmatchedStripeSummary(repos)).toEqual({ customers: 1, paidCents: 120500 });
    expect((await loadUnmatchedStripeCustomers(repos))[0]).toMatchObject({ payments: 1205, bought: [] });
  });

  it("returns nothing, and reads no more, when every payer is a member", async () => {
    const repos = createInMemoryRepos(dataset({ stripeCharges: [charge("ch_a", "cus_ada", "2026-01-01T16:00:00Z", 4700)], stripeSubscriptions: [] }));
    expect(await loadUnmatchedStripeCustomers(repos)).toEqual([]);
    expect(await loadUnmatchedStripeSummary(repos)).toEqual({ customers: 0, paidCents: 0 });
  });
});
