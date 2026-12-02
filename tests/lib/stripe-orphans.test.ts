import { describe, it, expect } from "vitest";
import { findStripeOrphans } from "@/lib/stripe-orphans";
import { findUnmatchedStripeCustomers } from "@/lib/unmatched-stripe-customers";

const ADA = "mbr_AAAAAAAAAAA1";
const BEA = "mbr_AAAAAAAAAAA2";
const CAL = "mbr_AAAAAAAAAAA3";

const members = [
  { id: ADA, email: "ada@example.test", stripeCustomerId: "cus_linked" },
  { id: BEA, email: "bea@example.test", stripeCustomerId: null },
  { id: CAL, email: "cal@example.test", stripeCustomerId: null },
];
const emailAliases = [{ alias_email: "bea.work@example.test", canonical_email: "bea@example.test" }];
const stripeCustomers = [
  { stripe_customer_id: "cus_linked", email: "other@example.test", name: "Linked", data: { name: "Linked" } },
  { stripe_customer_id: "cus_alias", email: "Bea.Work@example.test", name: "Alias", data: { name: "Alias" } },
  { stripe_customer_id: "cus_decided", email: null, name: null, data: {} },
  { stripe_customer_id: "cus_not_member", email: "tester@example.test", name: "Tester", data: { name: "Tester" } },
  { stripe_customer_id: "cus_stranger", email: "stranger@example.test", name: "Stranger", data: { name: "Stranger" } },
  { stripe_customer_id: "cus_twice", email: "twice@example.test", name: "Twice", data: { name: "Twice" } },
];
const decisions = [
  { stripeCustomerId: "cus_decided", kind: "member" as const, memberId: CAL },
  { stripeCustomerId: "cus_not_member", kind: "not_member" as const, memberId: null },
];
const sub = (customer: string, at: string) => ({ stripe_customer_id: customer, created_at_stripe: at });
const subscriptions = [
  sub("cus_linked", "2026-01-01"),
  sub("cus_alias", "2026-01-02"),
  sub("cus_decided", "2026-01-03"),
  sub("cus_not_member", "2026-01-04"),
  sub("cus_stranger", "2026-01-05"),
  sub("cus_twice", "2026-03-01"),
  sub("cus_twice", "2026-02-01"),
  sub("cus_gone", "2026-02-02"),
];

describe("findStripeOrphans", () => {
  const input = { members, emailAliases, stripeCustomers, subscriptions, decisions };

  it("lists customers no member owns, once each with the earliest subscription date, and skips settled ones", () => {
    const orphans = findStripeOrphans(input);
    expect(orphans.map((o) => o.stripe_customer_id).sort()).toEqual(["cus_stranger", "cus_twice"]);
    expect(orphans.find((o) => o.stripe_customer_id === "cus_twice")).toEqual({
      stripe_customer_id: "cus_twice",
      email: "twice@example.test",
      name: "Twice",
      created_at: "2026-02-01",
    });
  });

  it("falls back to null fields and keeps a missing date from hiding a later one", () => {
    const orphans = findStripeOrphans({
      ...input,
      stripeCustomers: [{ stripe_customer_id: "cus_x", email: null, data: null }],
      subscriptions: [{ stripe_customer_id: "cus_x" }, sub("cus_x", "2026-05-01")],
      decisions: [],
    });
    expect(orphans).toEqual([{ stripe_customer_id: "cus_x", email: null, name: null, created_at: "2026-05-01" }]);
  });

  it("never disagrees with the unmatched-customers list about who owns a customer", () => {
    const orphanIds = new Set(findStripeOrphans(input).map((o) => o.stripe_customer_id));
    const unmatched = findUnmatchedStripeCustomers({
      members,
      emailAliases,
      stripeCustomers,
      payments: [],
      subscriptionCustomerIds: subscriptions.map((s) => s.stripe_customer_id),
      decisions,
    });
    const unmatchedIds = new Set(unmatched.map((u) => u.stripeCustomerId));
    for (const id of stripeCustomers.map((c) => c.stripe_customer_id)) {
      const hasSub = subscriptions.some((s) => s.stripe_customer_id === id);
      expect(orphanIds.has(id), id).toBe(hasSub && unmatchedIds.has(id));
    }
  });
});
