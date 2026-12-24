import { describe, expect, it } from "vitest";
import { InMemoryDataset } from "@/lib/data/in-memory";
import { createInMemoryRepos } from "@/lib/data/repos";
import { stripePaymentsText } from "@/lib/event-stripe-payments";
import { checkStripeProductLink, kajabiBackedProductIds, productsOfOffer, stripeProductClashingWithOffer, subscriptionItems } from "@/lib/event-stripe-products";
import { findKajabiMatchesForEvent, purchasersOfEvent } from "@/lib/kajabi-event-matching";
import { eventSeed } from "@/tests/helpers/event-fixtures";

// Stripe-only products (a balance or payment plan staff made in Stripe) linked to an event: who bought
// them, what each paid and still owes, and the rule that keeps Kajabi's own products out.

const EVENT = "evt_AAAAAAAAAAA1";
const OTHER = "evt_AAAAAAAAAAA2";
const DEPOSIT = "offer_deposit";
const DEPOSIT_NAME = "Example Retreat Deposit";
const KAJABI_PLAN = "offer_plan";
const KAJABI_PLAN_NAME = "Example Retreat Payment Plan";
const BALANCE = "prod_balance";
const BALANCE_NAME = "Example Retreat Payment Plan - Private Room";
const KAJABI_PRODUCT = "prod_kajabi";
const ADA = "mbr_AAAAAAAAAAA1";
const BO = "mbr_AAAAAAAAAAA2";
const CY = "mbr_AAAAAAAAAAA3";

const invoice = (id: string, customer: string, extra: Record<string, unknown> = {}) => ({
  stripe_invoice_id: id,
  stripe_customer_id: customer,
  stripe_subscription_id: "sub_balance",
  stripe_product_id: BALANCE,
  stripe_charge_id: null,
  status: "open",
  amount_due: 15400,
  amount_paid: 0,
  amount_remaining: 15400,
  created_at_stripe: "2099-01-05T15:00:00Z",
  ...extra,
});
const charge = (id: string, customer: string, extra: Record<string, unknown> = {}) => ({
  stripe_charge_id: id,
  stripe_customer_id: customer,
  amount: 15400,
  amount_refunded: 0,
  paid: true,
  status: "succeeded",
  created_at_stripe: "2099-01-05T15:00:00Z",
  description: "Subscription update",
  ...extra,
});

/** Ada: the Kajabi deposit ($250, an attendee) plus a Stripe-only plan with 4 open $154 invoices. */
function repos(over: Record<string, unknown> = {}) {
  return createInMemoryRepos(
    new InMemoryDataset({
      ...eventSeed([
        { id: EVENT, title: "Example Retreat", slug: "example-retreat" },
        { id: OTHER, title: "Other Retreat", slug: "other-retreat" },
      ]),
      members: [
        { id: ADA, name: "Ada Example", email: "ada@example.com", stripeCustomerId: "cus_ada" },
        { id: BO, name: "Bo Example", email: "bo@example.com", stripeCustomerId: "cus_bo" },
        { id: CY, name: "Cy Example", email: "cy@example.com" },
      ],
      kajabiOffers: [
        { kajabi_offer_id: DEPOSIT, name: DEPOSIT_NAME },
        { kajabi_offer_id: KAJABI_PLAN, name: KAJABI_PLAN_NAME },
      ],
      kajabiCustomers: [{ kajabi_customer_id: "c1", email: "ada@example.com" }],
      kajabiPurchases: [{ kajabi_purchase_id: "p1", kajabi_customer_id: "c1", kajabi_offer_id: DEPOSIT, amount_in_cents: 25000, created_at_kajabi: "2098-12-01T15:00:00Z", deactivated_at: null }],
      eventOffers: [{ event_id: EVENT, kajabi_offer_id: DEPOSIT }],
      eventStripeProducts: [{ event_id: EVENT, stripe_product_id: BALANCE }],
      eventAttendees: [{ id: "a1", event_id: EVENT, member_id: ADA, ticket_source: null }],
      stripeProducts: [
        { stripe_product_id: BALANCE, name: BALANCE_NAME, active: true, data: { default_price: "price_balance" } },
        { stripe_product_id: KAJABI_PRODUCT, name: "Something Kajabi Sells", active: true, data: { default_price: null } },
      ],
      stripeSubscriptions: [
        { stripe_subscription_id: "sub_balance", stripe_customer_id: "cus_ada", status: "active", created_at_stripe: "2098-12-10T15:00:00Z", data: { metadata: {}, items: { data: [{ price: { id: "price_balance", product: BALANCE } }] } } },
        { stripe_subscription_id: "sub_kajabi", stripe_customer_id: "cus_bo", status: "active", created_at_stripe: "2098-12-10T15:00:00Z", data: { metadata: { kjb_offer_id: KAJABI_PLAN }, items: { data: [{ price: { id: "subscription_plan_123", product: KAJABI_PRODUCT } }] } } },
      ],
      stripeCharges: [charge("ch_deposit", "cus_ada", { amount: 25000, description: DEPOSIT_NAME, created_at_stripe: "2098-12-01T15:00:00Z" })],
      stripeInvoices: [invoice("in_1", "cus_ada"), invoice("in_2", "cus_ada"), invoice("in_3", "cus_ada"), invoice("in_4", "cus_ada")],
      ...over,
    } as never)
  );
}

describe("money per attendee with a Stripe-only plan", () => {
  it("a Kajabi deposit paid and a Stripe plan unpaid: $250 paid, $616 still owed", async () => {
    const { attendeePayments, buyers } = await findKajabiMatchesForEvent(repos(), EVENT);
    expect(attendeePayments).toEqual([{ member_id: ADA, member_name: "Ada Example", stripe: { charged_cents: 25000, refunded_cents: 0, owed_cents: 61600 } }]);
    expect(stripePaymentsText(attendeePayments[0].stripe)).toBe("$250 paid · $616 still owed");
    expect(buyers).toEqual([]);
  });

  it("counts a paid instalment through its charge and keeps the open ones owed", async () => {
    const r = repos({
      stripeCharges: [charge("ch_deposit", "cus_ada", { amount: 25000, description: DEPOSIT_NAME }), charge("ch_1", "cus_ada", { stripe_invoice_id: "in_1" })],
      stripeInvoices: [invoice("in_1", "cus_ada", { status: "paid", amount_paid: 15400, amount_remaining: 0, stripe_charge_id: "ch_1" }), invoice("in_2", "cus_ada"), invoice("in_3", "cus_ada"), invoice("in_4", "cus_ada")],
    });
    const { attendeePayments } = await findKajabiMatchesForEvent(r, EVENT);
    expect(attendeePayments[0].stripe).toEqual({ charged_cents: 40400, refunded_cents: 0, owed_cents: 46200 });
    expect(stripePaymentsText(attendeePayments[0].stripe)).toBe("$404 paid · $462 still owed");
  });

  it("shows a refunded instalment as refunded", async () => {
    const r = repos({
      stripeCharges: [charge("ch_1", "cus_ada", { stripe_invoice_id: "in_1", amount_refunded: 15400, refunded: true })],
      stripeInvoices: [invoice("in_1", "cus_ada", { status: "paid", amount_paid: 15400, amount_remaining: 0, stripe_charge_id: "ch_1" })],
    });
    const { attendeePayments } = await findKajabiMatchesForEvent(r, EVENT);
    expect(attendeePayments[0].stripe).toEqual({ charged_cents: 15400, refunded_cents: 15400, owed_cents: 0 });
    expect(stripePaymentsText(attendeePayments[0].stripe)).toBe("$154 charged · $154 refunded · net $0");
  });

  it("says nothing is paid yet when only open invoices exist", () => {
    expect(stripePaymentsText({ charged_cents: 0, refunded_cents: 0, owed_cents: 61600 })).toBe("nothing paid yet · $616 still owed");
  });

  it("counts an invoice once when a Kajabi plan and a linked Stripe product both reach it", async () => {
    // Bad data: an invoice of a Kajabi plan subscription that names a linked Stripe product.
    const r = repos({
      eventOffers: [{ event_id: EVENT, kajabi_offer_id: KAJABI_PLAN }],
      kajabiPurchases: [],
      stripeSubscriptions: [{ stripe_subscription_id: "sub_balance", stripe_customer_id: "cus_ada", status: "active", created_at_stripe: "2098-12-10T15:00:00Z", data: { metadata: { kjb_offer_id: KAJABI_PLAN }, plan: { nickname: KAJABI_PLAN_NAME } } }],
      stripeCharges: [charge("ch_1", "cus_ada", { stripe_invoice_id: "in_1" })],
      stripeInvoices: [invoice("in_1", "cus_ada", { status: "paid", amount_paid: 15400, amount_remaining: 0, stripe_charge_id: "ch_1" }), invoice("in_2", "cus_ada", { status: "paid", amount_paid: 15400, amount_remaining: 0 })],
    });
    const { attendeePayments } = await findKajabiMatchesForEvent(r, EVENT);
    expect(attendeePayments[0].stripe).toEqual({ charged_cents: 30800, refunded_cents: 0, owed_cents: 0 });
  });
});

describe("Stripe product buyers", () => {
  it("lists a member whose Stripe customer has an invoice for the product as a buyer, and as a purchaser", async () => {
    const r = repos({ stripeInvoices: [invoice("in_bo", "cus_bo")] });
    const { buyers, offersLinked } = await findKajabiMatchesForEvent(r, EVENT);
    expect(offersLinked).toBe(true);
    expect(buyers.map((b) => [b.member_id, b.offer_names, b.stripe, b.deactivated, b.purchase_date])).toEqual([
      [BO, [BALANCE_NAME], { charged_cents: 0, refunded_cents: 0, owed_cents: 15400 }, false, "2099-01-05T15:00:00Z"],
    ]);
    expect(await purchasersOfEvent(r, EVENT)).toEqual(new Set([ADA, BO]));
  });

  it("leaves out draft and void invoices, and a member with no Stripe customer", async () => {
    const r = repos({ stripeInvoices: [invoice("in_draft", "cus_bo", { status: "draft" }), invoice("in_void", "cus_bo", { status: "void" }), invoice("in_cy", "cus_cy")] });
    const { buyers } = await findKajabiMatchesForEvent(r, EVENT);
    expect(buyers).toEqual([]);
    expect(await purchasersOfEvent(r, EVENT)).toEqual(new Set([ADA]));
  });

  it("counts a product linked to two events for both", async () => {
    const r = repos({
      eventStripeProducts: [
        { event_id: EVENT, stripe_product_id: BALANCE },
        { event_id: OTHER, stripe_product_id: BALANCE },
      ],
      stripeInvoices: [invoice("in_bo", "cus_bo")],
    });
    for (const event of [EVENT, OTHER]) expect((await findKajabiMatchesForEvent(r, event)).buyers.map((b) => b.member_id)).toEqual([BO]);
  });

  it("works with only a Stripe product linked: no Kajabi call, attendees not checked in Kajabi", async () => {
    const r = repos({ eventOffers: [], eventAttendees: [{ id: "a1", event_id: EVENT, member_id: CY, ticket_source: null }], stripeInvoices: [invoice("in_bo", "cus_bo")] });
    let asked = 0;
    const result = await findKajabiMatchesForEvent(r, EVENT, async () => {
      asked++;
      return [];
    });
    expect(result.buyers.map((b) => b.member_id)).toEqual([BO]);
    expect(result.attendeesWithoutTicket.map((a) => [a.member_id, a.kajabi_offer])).toEqual([[CY, "no_contact"]]);
    expect(asked).toBe(0);
    expect(await purchasersOfEvent(r, EVENT)).toEqual(new Set([BO]));
  });

  it("lists an invoice whose Stripe customer is no member's with the unmatched buyers: the customer's email, the product and the money", async () => {
    const r = repos({
      stripeCustomers: [{ stripe_customer_id: "cus_stranger", email: "stranger@example.com", name: "Dee Example", created_at_stripe: "2098-01-01T00:00:00Z" }],
      stripeCharges: [charge("ch_s1", "cus_stranger", { stripe_invoice_id: "in_s1" })],
      stripeInvoices: [
        invoice("in_s1", "cus_stranger", { status: "paid", amount_paid: 15400, amount_remaining: 0, stripe_charge_id: "ch_s1", created_at_stripe: "2099-01-05T15:00:00Z" }),
        invoice("in_s2", "cus_stranger", { created_at_stripe: "2099-02-05T15:00:00Z" }),
        invoice("in_s_draft", "cus_stranger", { status: "draft", created_at_stripe: "2098-11-05T15:00:00Z" }),
        invoice("in_nobody", "cus_noemail", { status: "void" }),
      ],
    });
    const { unmatched, buyers } = await findKajabiMatchesForEvent(r, EVENT);
    expect(buyers).toEqual([]);
    expect(unmatched).toEqual([
      { email: "stranger@example.com", offer_names: [BALANCE_NAME], purchase_date: "2099-01-05T15:00:00Z", source: "stripe", stripe: { charged_cents: 15400, refunded_cents: 0, owed_cents: 15400 } },
    ]);
    expect(stripePaymentsText(unmatched[0].stripe ?? null)).toBe("$154 paid · $154 still owed");
  });

  it("says so when the unmatched Stripe customer has no email, and keeps the Kajabi ones marked as Kajabi's", async () => {
    const r = repos({
      kajabiCustomers: [{ kajabi_customer_id: "c1", email: "someone-else@example.com" }],
      stripeInvoices: [invoice("in_cy", "cus_cy")],
    });
    const { unmatched } = await findKajabiMatchesForEvent(r, EVENT);
    expect(unmatched.map((u) => [u.email, u.source])).toEqual([
      ["someone-else@example.com", "kajabi"],
      ["(no email on the Stripe customer)", "stripe"],
    ]);
    expect(unmatched[1].stripe).toEqual({ charged_cents: 0, refunded_cents: 0, owed_cents: 15400 });
  });

  it("says nothing is linked when neither an offer nor a product is", async () => {
    const r = repos({ eventOffers: [], eventStripeProducts: [] });
    expect(await findKajabiMatchesForEvent(r, EVENT)).toMatchObject({ offersLinked: false, attendeePayments: [], buyers: [] });
    expect(await purchasersOfEvent(r, EVENT)).toEqual(new Set());
  });
});

describe("which Stripe products are Kajabi's", () => {
  const products = [
    { stripe_product_id: "prod_price", name: "Plan A" },
    { stripe_product_id: "prod_meta", name: "Plan B" },
    { stripe_product_id: "prod_named", name: "deposit for example RETREAT" },
    { stripe_product_id: "prod_stripe", name: "Retreat Balance" },
  ];
  const subscriptions = [
    { data: { metadata: {}, items: { data: [{ price: { id: "subscription_plan_9", product: "prod_price" } }] } } },
    { data: { metadata: { platform_product_ID: "offer_x" }, items: { data: [{ price: { id: "price_1", product: { id: "prod_meta" } } }] } } },
    { data: { metadata: {}, items: { data: [{ price: { id: "price_2", product: "prod_stripe" } }] } } },
  ];

  it("a Kajabi price, Kajabi metadata or a Kajabi offer's name makes it Kajabi's; a product made in Stripe is not", () => {
    expect(kajabiBackedProductIds(products, subscriptions, ["Deposit for Example Retreat"])).toEqual(new Set(["prod_price", "prod_meta", "prod_named"]));
  });

  it("reads subscription items with a product id or a product object, and nothing from a malformed record", () => {
    expect(subscriptionItems(subscriptions[1].data)).toEqual([{ priceId: "price_1", productId: "prod_meta" }]);
    expect(subscriptionItems(null)).toEqual([]);
    expect(subscriptionItems({ items: { data: [{}] } })).toEqual([{ priceId: null, productId: null }]);
  });

  it("finds the products a Kajabi offer reaches, by its id in metadata or by its name", () => {
    expect(productsOfOffer({ kajabi_offer_id: "offer_x", name: "Retreat Balance" }, products, subscriptions)).toEqual(new Set(["prod_meta", "prod_stripe"]));
    expect(productsOfOffer({ kajabi_offer_id: "offer_y", name: null }, products, subscriptions)).toEqual(new Set());
  });
});

describe("linking checks", () => {
  it("accepts a Stripe-only product, refuses a Kajabi one and an unknown one", async () => {
    const r = repos({ eventStripeProducts: [] });
    expect(await checkStripeProductLink(r, EVENT, BALANCE)).toEqual({ ok: true });
    expect(await checkStripeProductLink(r, EVENT, KAJABI_PRODUCT)).toMatchObject({ ok: false, status: 409, error: expect.stringMatching(/Link the Kajabi offer instead/) });
    expect(await checkStripeProductLink(r, EVENT, "prod_nope")).toMatchObject({ ok: false, status: 404 });
  });

  it("refuses a product a Kajabi offer linked to the event already covers", async () => {
    const r = repos({ eventOffers: [{ event_id: EVENT, kajabi_offer_id: KAJABI_PLAN }], eventStripeProducts: [] });
    expect(await checkStripeProductLink(r, EVENT, KAJABI_PRODUCT)).toMatchObject({ ok: false, status: 409, error: expect.stringContaining(KAJABI_PLAN_NAME) });
  });

  it("finds a linked product a Kajabi offer would reach too, and none otherwise", async () => {
    // Bad data: a product linked while it looked Stripe-only, whose subscription now carries the Kajabi offer.
    const r = repos({ eventStripeProducts: [{ event_id: EVENT, stripe_product_id: KAJABI_PRODUCT }] });
    expect(await stripeProductClashingWithOffer(r, EVENT, KAJABI_PLAN)).toEqual({ stripe_product_id: KAJABI_PRODUCT, name: "Something Kajabi Sells" });
    expect(await stripeProductClashingWithOffer(r, EVENT, DEPOSIT)).toBeNull();
    expect(await stripeProductClashingWithOffer(r, EVENT, "offer_unknown")).toBeNull();
    expect(await stripeProductClashingWithOffer(r, OTHER, KAJABI_PLAN)).toBeNull();
  });
});
