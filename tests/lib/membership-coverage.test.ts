import { describe, expect, it } from "vitest";
import { InMemoryDataset } from "@/lib/data/in-memory";
import { createInMemoryRepos } from "@/lib/data/repos";
import {
  coversDay,
  DIRECT_STRIPE_LABEL,
  directStripeWindow,
  directStripeWindowsByCustomer,
  isDirectStripeMembership,
  isLiveDirectStripeMembership,
  isPausedSubscription,
  sponsoredLabel,
  sponsoredMembershipWindows,
  type CoverageSubscription,
} from "@/lib/membership-coverage";
import { loadMemberCoverage, membershipProductIds } from "@/lib/membership-coverage-loader";
import type { SponsoredAccess } from "@/lib/sponsored-access";

// The membership no Kajabi stint backs: sponsored access periods, and membership subscriptions made directly in Stripe.

const PRODUCTS = new Set(["prod_m"]);
const items = (product = "prod_m") => ({ items: { data: [{ price: { id: "price_1", product } }] } });
const sub = (extra: Partial<CoverageSubscription> = {}): CoverageSubscription => ({
  stripe_customer_id: "cus_1",
  status: "active",
  created_at_stripe: "2026-03-10T16:00:00Z",
  canceled_at: null,
  pause_collection: null,
  data: items(),
  ...extra,
});

const sponsored = (extra: Partial<SponsoredAccess> = {}): SponsoredAccess => ({
  id: "spon_AAAAAAAAAAA1",
  memberId: "mbr_AAAAAAAAAAA1",
  covers: "membership",
  startsOn: "2026-01-01",
  endsOn: null,
  kajabiPurchaseId: null,
  eventId: null,
  kind: "comped",
  giverMemberId: null,
  inExchangeFor: null,
  note: null,
  createdBy: null,
  createdAt: "2026-01-01T00:00:00Z",
  ...extra,
});

describe("a membership paid directly in Stripe", () => {
  it("is a membership product's subscription that Kajabi did not make", () => {
    expect(isDirectStripeMembership(sub(), PRODUCTS)).toBe(true);
    // Kajabi's own subscriptions carry its metadata, in either shape: they are its purchases.
    expect(isDirectStripeMembership(sub({ data: { ...items(), metadata: { kjb_offer_id: "off_1" } } }), PRODUCTS)).toBe(false);
    expect(isDirectStripeMembership(sub({ data: { ...items(), metadata: { platform_product_ID: "off_1" } } }), PRODUCTS)).toBe(false);
    // A retreat payment plan is not membership; nor is a subscription with no items.
    expect(isDirectStripeMembership(sub({ data: items("prod_retreat") }), PRODUCTS)).toBe(false);
    expect(isDirectStripeMembership(sub({ data: null }), PRODUCTS)).toBe(false);
  });

  it("makes its member active while it is active, trialing or past due, and not paused", () => {
    for (const status of ["active", "trialing", "past_due"]) expect(isLiveDirectStripeMembership(sub({ status }), PRODUCTS), status).toBe(true);
    for (const status of ["canceled", "incomplete", "incomplete_expired", "unpaid", "paused", null]) expect(isLiveDirectStripeMembership(sub({ status }), PRODUCTS), String(status)).toBe(false);
    expect(isLiveDirectStripeMembership(sub({ pause_collection: { behavior: "void" } }), PRODUCTS)).toBe(false);
    // The pause can also be read from the raw record.
    expect(isPausedSubscription({ pause_collection: null, data: { pause_collection: { behavior: "keep_as_draft" } } })).toBe(true);
    expect(isPausedSubscription({ data: {} })).toBe(false);
  });

  it("covers from the Eastern day it was created: 23:30 and 00:30 Eastern fall on different days", () => {
    // 2026-03-10 23:30 EDT is 2026-03-11 03:30 UTC; 00:30 EDT on the 11th is 04:30 UTC.
    expect(directStripeWindow(sub({ created_at_stripe: "2026-03-11T03:30:00Z" }), PRODUCTS, "2026-06-01")).toEqual({ start: "2026-03-10", end: null, label: DIRECT_STRIPE_LABEL, source: "direct_stripe" });
    expect(directStripeWindow(sub({ created_at_stripe: "2026-03-11T04:30:00Z" }), PRODUCTS, "2026-06-01")?.start).toBe("2026-03-11");
    // Across the November change (EST, UTC-5): 23:30 on the 1st is 04:30 UTC on the 2nd.
    expect(directStripeWindow(sub({ created_at_stripe: "2026-11-02T04:30:00Z" }), PRODUCTS, "2026-12-01")?.start).toBe("2026-11-01");
  });

  it("ends on the day it ended, at today while paused, and is no window when it never covered a day", () => {
    const ended = sub({ status: "canceled", canceled_at: "2026-05-01T12:00:00Z", data: { ...items(), ended_at: Date.parse("2026-05-31T16:00:00Z") / 1000 } });
    expect(directStripeWindow(ended, PRODUCTS, "2026-06-15")).toMatchObject({ start: "2026-03-10", end: "2026-05-31" });
    expect(directStripeWindow(sub({ status: "canceled", canceled_at: "2026-04-01T16:00:00Z" }), PRODUCTS, "2026-06-15")).toMatchObject({ end: "2026-04-01" });
    expect(directStripeWindow(sub({ status: "canceled" }), PRODUCTS, "2026-06-15")).toBeNull();
    expect(directStripeWindow(sub({ pause_collection: { behavior: "void" } }), PRODUCTS, "2026-06-15")).toMatchObject({ end: "2026-06-15" });
    expect(directStripeWindow(sub({ status: "canceled", canceled_at: "2026-03-10T20:00:00Z" }), PRODUCTS, "2026-06-15")).toBeNull();
    expect(directStripeWindow(sub({ created_at_stripe: null }), PRODUCTS, "2026-06-15")).toBeNull();
    expect(directStripeWindow(sub({ data: { ...items(), metadata: { kjb_offer_id: "off_1" } } }), PRODUCTS, "2026-06-15")).toBeNull();
  });

  it("groups the windows by Stripe customer", () => {
    const byCustomer = directStripeWindowsByCustomer(
      [sub(), sub({ stripe_customer_id: "cus_2", data: items("prod_retreat") }), sub({ created_at_stripe: "2025-01-05T16:00:00Z", status: "canceled", canceled_at: "2025-06-01T16:00:00Z" })],
      PRODUCTS,
      "2026-06-01"
    );
    expect([...byCustomer.keys()]).toEqual(["cus_1"]);
    expect(byCustomer.get("cus_1")?.map((w) => [w.start, w.end])).toEqual([
      ["2026-03-10", null],
      ["2025-01-05", "2025-06-01"],
    ]);
  });
});

describe("sponsored access as coverage", () => {
  it("turns a membership period into a window whose end is the day after its last day, and leaves purchases out", () => {
    expect(
      sponsoredMembershipWindows([
        sponsored({ endsOn: "2026-03-31", inExchangeFor: "hosting the spring retreat" }),
        sponsored({ kind: "gifted", startsOn: "2026-06-01" }),
        sponsored({ covers: "event", startsOn: null, eventId: "evt_1" }),
      ])
    ).toEqual([
      { start: "2026-01-01", end: "2026-04-01", label: "Comped, in exchange for hosting the spring retreat", source: "sponsored" },
      { start: "2026-06-01", end: null, label: "Gifted", source: "sponsored" },
    ]);
    expect(sponsoredLabel({ kind: "scholarship", inExchangeFor: null })).toBe("Scholarship");
  });

  it("covers the first and last day of the period, and not the day after", () => {
    const [window] = sponsoredMembershipWindows([sponsored({ endsOn: "2026-03-31" })]);
    expect(coversDay(window, "2025-12-31")).toBe(false);
    expect(coversDay(window, "2026-01-01")).toBe(true);
    expect(coversDay(window, "2026-03-31")).toBe(true);
    expect(coversDay(window, "2026-04-01")).toBe(false);
    expect(coversDay({ start: "2026-01-01", end: null }, "2099-01-01")).toBe(true);
  });
});

describe("loadMemberCoverage", () => {
  const ADA = "mbr_AAAAAAAAAAA1";
  const BEA = "mbr_AAAAAAAAAAA2";
  const repos = () =>
    createInMemoryRepos(
      new InMemoryDataset({
        members: [
          { id: ADA, name: "Ada Example", email: "ada@example.test" },
          { id: BEA, name: "Bea Example", email: "bea@example.test" },
        ],
        sponsoredAccess: [
          { id: "spon_AAAAAAAAAAA1", member_id: ADA, covers: "membership", starts_on: "2026-01-01", ends_on: "2026-02-28", kajabi_purchase_id: null, event_id: null, kind: "comped", giver_member_id: null, in_exchange_for: null, note: null, created_by: null, created_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:00:00Z" },
          { id: "spon_AAAAAAAAAAA2", member_id: BEA, covers: "membership", starts_on: "2026-01-01", ends_on: null, kajabi_purchase_id: null, event_id: null, kind: "comped", giver_member_id: null, in_exchange_for: null, note: null, created_by: null, created_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:00:00Z" },
        ],
        stripeProducts: [{ stripe_product_id: "prod_m", name: "Quill & Cup Membership" }],
        stripeCustomers: [
          { stripe_customer_id: "cus_ada_old", email: "ada.old@example.test" },
          { stripe_customer_id: "cus_bea", email: "bea@example.test" },
        ],
        stripeSubscriptions: [
          { stripe_subscription_id: "sub_ada", stripe_customer_id: "cus_ada_old", status: "active", created_at_stripe: "2026-03-01T16:00:00Z", data: items() },
          { stripe_subscription_id: "sub_bea", stripe_customer_id: "cus_bea", status: "active", created_at_stripe: "2026-03-01T16:00:00Z", data: items() },
        ],
      } as never)
    );

  it("reads the member's periods and the direct Stripe memberships under any of her emails, never another member's", async () => {
    const coverage = await loadMemberCoverage(repos(), ADA, ["ada@example.test", "Ada.Old@example.test"], "2026-06-01");
    expect(coverage).toEqual([
      { start: "2026-01-01", end: "2026-03-01", label: "Comped", source: "sponsored" },
      { start: "2026-03-01", end: null, label: DIRECT_STRIPE_LABEL, source: "direct_stripe" },
    ]);
  });

  it("reads no Stripe subscriptions for a member with no emails, or when no membership product exists", async () => {
    expect(await loadMemberCoverage(repos(), ADA, [], "2026-06-01")).toEqual([{ start: "2026-01-01", end: "2026-03-01", label: "Comped", source: "sponsored" }]);
    const noProducts = repos();
    noProducts.billing.stripeProductsByName = async () => [];
    expect(await membershipProductIds(noProducts)).toEqual(new Set());
    expect((await loadMemberCoverage(noProducts, ADA, ["ada.old@example.test"], "2026-06-01")).map((w) => w.source)).toEqual(["sponsored"]);
  });
});
