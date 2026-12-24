import { describe, expect, it } from "vitest";
import { InMemoryDataset } from "@/lib/data/in-memory";
import { createInMemoryRepos } from "@/lib/data/repos";
import { eventPaymentStatus, eventPaymentStatuses, statusForTicket } from "@/lib/event-payment-status";
import { useFakeClock } from "@/tests/helpers/fake-clock";

// An attendee's overall standing on what Stripe billed them for an event's linked products, derived from
// Stripe's own data: a one-off invoice is paid, waiting or overdue; a plan's total comes from `cancel_at`.

const TODAY = "2027-01-20";
const NOW = Date.parse("2027-01-20T17:00:00Z");

const invoice = (id: string, extra: Record<string, unknown> = {}) =>
  ({
    stripe_invoice_id: id,
    stripe_customer_id: "cus_ada",
    stripe_subscription_id: null,
    stripe_product_id: "prod_balance",
    stripe_charge_id: null,
    status: "open",
    amount_due: 61600,
    amount_paid: 0,
    amount_remaining: 61600,
    currency: "usd",
    attempt_count: 0,
    due_date: "2027-01-10T17:00:00Z",
    collection_method: "send_invoice",
    next_payment_attempt: null,
    created_at_stripe: "2027-01-05T15:00:00Z",
    ...extra,
  }) as never;

const planSub = (extra: Record<string, unknown> = {}) =>
  ({
    stripe_subscription_id: "sub_plan",
    stripe_customer_id: "cus_ada",
    status: "active",
    created_at_stripe: "2026-11-20T15:00:00Z",
    canceled_at: null,
    pause_collection: null,
    data: {
      billing_cycle_anchor: Date.parse("2026-11-20T15:00:00Z") / 1000,
      cancel_at: Date.parse("2027-03-20T15:00:00Z") / 1000,
      collection_method: "send_invoice",
      items: { data: [{ price: { unit_amount: 15400, product: "prod_plan", recurring: { interval: "month", interval_count: 1 } }, quantity: 1 }] },
    },
    ...extra,
  }) as never;

const planInvoice = (id: string, createdAt: string, status: "paid" | "open") =>
  invoice(id, {
    stripe_subscription_id: "sub_plan",
    stripe_product_id: "prod_plan",
    status,
    amount_due: 15400,
    amount_paid: status === "paid" ? 15400 : 0,
    amount_remaining: status === "paid" ? 0 : 15400,
    created_at_stripe: createdAt,
    due_date: createdAt,
  });

const status = (over: Partial<Parameters<typeof eventPaymentStatus>[0]>) => eventPaymentStatus({ invoices: [], subscriptions: [], hasPurchase: false, expectsBalance: true, today: TODAY, nowMs: NOW, ...over });

describe("eventPaymentStatus", () => {
  it("says nothing without an invoice, a plan or a ticket", () => {
    expect(status({})).toBeNull();
  });

  it("is deposit only when a ticket was bought and nothing was invoiced", () => {
    expect(status({ hasPurchase: true })).toMatchObject({ kind: "deposit_only", headline: "Deposit only", owedCents: 0 });
  });

  it("claims nothing for a buyer when no linked Stripe product expects a balance", () => {
    expect(status({ hasPurchase: true, expectsBalance: false })).toBeNull();
  });

  it("is paid for a one-off offer charge when no balance is expected, deposit only when one is", () => {
    expect(status({ hasPurchase: true, expectsBalance: false, oneOffPaidCents: 5000 })).toMatchObject({ kind: "paid", headline: "Paid" });
    expect(status({ hasPurchase: true, expectsBalance: true, oneOffPaidCents: 5000 })).toMatchObject({ kind: "deposit_only" });
  });

  it("is behind, with the amount, for a one-off invoice past its due day", () => {
    expect(status({ invoices: [invoice("in_1")] })).toMatchObject({ kind: "behind", owedCents: 61600, headline: "Behind, owe $616.00" });
  });

  it("is on track for an invoice that is open but not due yet", () => {
    expect(status({ invoices: [invoice("in_1", { due_date: "2027-02-10T17:00:00Z" })] })).toMatchObject({ kind: "on_track", owedCents: 0 });
  });

  it("is paid when every invoice is paid and nothing runs", () => {
    expect(status({ invoices: [invoice("in_1", { status: "paid", amount_paid: 61600, amount_remaining: 0 })] })).toMatchObject({ kind: "paid", headline: "Paid" });
  });

  it("leaves draft and void invoices out", () => {
    expect(status({ invoices: [invoice("in_1", { status: "draft" }), invoice("in_2", { status: "void" })], hasPurchase: true })).toMatchObject({ kind: "deposit_only" });
  });

  it("reads a plan's total from cancel_at: paid up with instalments to come is on track", () => {
    const result = status({
      subscriptions: [planSub()],
      invoices: [planInvoice("in_a", "2026-11-20T15:00:00Z", "paid"), planInvoice("in_b", "2026-12-20T15:00:00Z", "paid"), planInvoice("in_c", "2027-01-20T15:00:00Z", "paid")],
      today: "2027-01-21",
    });
    expect(result).toMatchObject({ kind: "on_track", owedCents: 0 });
    expect(result?.details[0]).toContain("3 of 4 paid");
  });

  it("is behind when a plan's instalment is unpaid, by what is missed", () => {
    const result = status({ subscriptions: [planSub()], invoices: [planInvoice("in_a", "2026-11-20T15:00:00Z", "paid"), planInvoice("in_b", "2026-12-20T15:00:00Z", "open")] });
    expect(result).toMatchObject({ kind: "behind", owedCents: 15400 });
  });

  it("is paid when every instalment of a finished plan is paid", () => {
    const paid = ["2026-11-20", "2026-12-20", "2027-01-20", "2027-02-20"].map((d, i) => planInvoice(`in_${i}`, `${d}T15:00:00Z`, "paid"));
    expect(status({ subscriptions: [planSub()], invoices: paid, today: "2027-03-01" })).toMatchObject({ kind: "paid" });
  });
});

const NOTHING_LINKED = { offers: [], offerNames: new Map<string, string>(), stripeProductIds: [] as string[] };

describe("eventPaymentStatuses", () => {
  useFakeClock(() => NOW);

  const repos = createInMemoryRepos(
    new InMemoryDataset({
      stripeSubscriptions: [planSub()],
      stripeInvoices: [invoice("in_1"), invoice("in_other", { stripe_customer_id: "cus_bo", stripe_product_id: "prod_unlinked" })],
    } as never)
  );

  it("keeps to the linked products and to each member's own Stripe customer", async () => {
    const result = await eventPaymentStatuses(
      repos,
      { ...NOTHING_LINKED, stripeProductIds: ["prod_balance", "prod_plan"] },
      new Map([
        ["mbr_AAAAAAAAAAA1", "cus_ada"],
        ["mbr_AAAAAAAAAAA2", "cus_bo"],
        ["mbr_AAAAAAAAAAA3", null],
      ]),
      new Set(["mbr_AAAAAAAAAAA3"])
    );
    expect(result.get("mbr_AAAAAAAAAAA1")?.kind).toBe("behind");
    expect(result.has("mbr_AAAAAAAAAAA2")).toBe(false);
    expect(result.get("mbr_AAAAAAAAAAA3")?.kind).toBe("deposit_only");
  });

  it("looks at nothing when no Stripe product is linked", async () => {
    const result = await eventPaymentStatuses(repos, NOTHING_LINKED, new Map([["mbr_AAAAAAAAAAA1", "cus_ada"]]), new Set());
    expect(result.size).toBe(0);
  });

  it("shows no status at all for an event with nothing linked, even for a buyer", async () => {
    const result = await eventPaymentStatuses(repos, NOTHING_LINKED, new Map([["mbr_AAAAAAAAAAA1", "cus_ada"]]), new Set(["mbr_AAAAAAAAAAA1"]));
    expect(result.size).toBe(0);
  });
});

// What an event sells through linked Kajabi offers: a one-off ticket (Stripe names the charge after the offer) and a
// payment plan (a subscription whose metadata carries the offer id).
describe("eventPaymentStatuses for linked Kajabi offers", () => {
  useFakeClock(() => NOW);

  const ADA = "mbr_AAAAAAAAAAA1";
  const BO = "mbr_AAAAAAAAAAA2";
  const TICKET = "offer_ticket";
  const TICKET_NAME = "Example Virtual Retreat, Jan 1, 2027!";
  const PLAN = "offer_plan";
  const PLAN_NAME = "4 Month Plan for Example Retreat";
  const offers = [
    { kajabi_offer_id: TICKET, purchased_from: "2026-11-01", purchased_until: "2027-01-01" },
    { kajabi_offer_id: PLAN, purchased_from: null, purchased_until: null },
  ];
  const offerNames = new Map([
    [TICKET, TICKET_NAME],
    [PLAN, PLAN_NAME],
  ]);
  const charge = (id: string, customer: string, extra: Record<string, unknown> = {}) => ({
    stripe_charge_id: id,
    stripe_customer_id: customer,
    amount: 5000,
    amount_refunded: 0,
    paid: true,
    status: "succeeded",
    created_at_stripe: "2026-12-01T15:00:00Z",
    description: TICKET_NAME,
    ...extra,
  });
  const kajabiPlan = () => {
    const sub = planSub({ stripe_subscription_id: "sub_kjb", created_at_stripe: "2026-11-20T15:00:00Z" }) as unknown as { data: Record<string, unknown> };
    sub.data.metadata = { kjb_offer_id: PLAN };
    sub.data.plan = { nickname: PLAN_NAME };
    return sub;
  };
  const kajabiPlanInvoice = (id: string, createdAt: string, status: "paid" | "open") => planInvoice(id, createdAt, status) as unknown as Record<string, unknown>;
  const kjbInvoice = (id: string, createdAt: string, status: "paid" | "open") => ({ ...kajabiPlanInvoice(id, createdAt, status), stripe_subscription_id: "sub_kjb", stripe_product_id: "prod_kjb" });
  const run = (data: Record<string, unknown>, who: [string, string | null][], buyers: string[], stripeProductIds: string[] = []) =>
    eventPaymentStatuses(createInMemoryRepos(new InMemoryDataset(data as never)), { offers, offerNames, stripeProductIds }, new Map(who), new Set(buyers));

  it("counts a paid one-off offer as Paid, not Deposit only (no Stripe product linked)", async () => {
    const result = await run({ stripeCharges: [charge("ch_1", "cus_ada")] }, [[ADA, "cus_ada"]], [ADA]);
    expect(result.get(ADA)).toMatchObject({ kind: "paid", headline: "Paid", owedCents: 0 });
    expect(result.get(ADA)?.details[0]).toBe("Offer $50.00: paid");
  });

  it("says nothing for a buyer with no charge found: no Stripe customer, or a charge not named after the offer", async () => {
    const result = await run({ stripeCharges: [charge("ch_x", "cus_bo", { description: "Something else" })] }, [[ADA, null], [BO, "cus_bo"]], [ADA, BO]);
    expect(result.size).toBe(0);
  });

  it("does not count a fully refunded charge, an unpaid one, or one outside the offer's purchase window", async () => {
    const result = await run(
      {
        stripeCharges: [
          charge("ch_refunded", "cus_ada", { amount_refunded: 5000 }),
          charge("ch_failed", "cus_bo", { paid: false }),
          charge("ch_late", "cus_cy", { created_at_stripe: "2027-03-01T15:00:00Z" }),
        ],
      },
      [[ADA, "cus_ada"], [BO, "cus_bo"], ["mbr_AAAAAAAAAAA3", "cus_cy"]],
      [ADA, BO, "mbr_AAAAAAAAAAA3"]
    );
    expect(result.size).toBe(0);
  });

  it("counts what is left of a partly refunded charge as paid", async () => {
    const result = await run({ stripeCharges: [charge("ch_1", "cus_ada", { amount_refunded: 2000 })] }, [[ADA, "cus_ada"]], [ADA]);
    expect(result.get(ADA)?.details[0]).toBe("Offer $30.00: paid");
  });

  it("is still Deposit only where a linked Stripe product expects a balance after the one-off ticket", async () => {
    const result = await run({ stripeCharges: [charge("ch_1", "cus_ada")] }, [[ADA, "cus_ada"], [BO, null]], [ADA, BO], ["prod_balance"]);
    expect(result.get(ADA)?.kind).toBe("deposit_only");
    expect(result.get(BO)?.kind).toBe("deposit_only");
  });

  it("reads a Kajabi payment plan like a Stripe one: mid-way is on track, a missed instalment is behind", async () => {
    const onTrack = await run(
      { stripeSubscriptions: [kajabiPlan()], stripeInvoices: [kjbInvoice("in_a", "2026-11-20T15:00:00Z", "paid"), kjbInvoice("in_b", "2026-12-20T15:00:00Z", "paid"), kjbInvoice("in_c", "2027-01-20T15:00:00Z", "paid")] },
      [[ADA, "cus_ada"]],
      [ADA]
    );
    expect(onTrack.get(ADA)).toMatchObject({ kind: "on_track" });
    expect(onTrack.get(ADA)?.details[0]).toContain("3 of 4 paid");

    const behind = await run(
      { stripeSubscriptions: [kajabiPlan()], stripeInvoices: [kjbInvoice("in_a", "2026-11-20T15:00:00Z", "paid"), kjbInvoice("in_b", "2026-12-20T15:00:00Z", "open")] },
      [[ADA, "cus_ada"]],
      [ADA]
    );
    expect(behind.get(ADA)).toMatchObject({ kind: "behind", owedCents: 15400 });
  });

  it("ignores a plan subscription that was not bought on a linked offer", async () => {
    const other = kajabiPlan();
    other.data.metadata = { kjb_offer_id: "offer_unlinked" };
    other.data.plan = { nickname: "Another plan" };
    const result = await run({ stripeSubscriptions: [other], stripeInvoices: [kjbInvoice("in_a", "2026-11-20T15:00:00Z", "open")] }, [[ADA, "cus_ada"]], [ADA]);
    expect(result.size).toBe(0);
  });

  it("counts a payment reached through both an offer and a product once", async () => {
    // The charge is named after the offer and is also the charge of an invoice of the linked product.
    const result = await run(
      {
        stripeCharges: [charge("ch_both", "cus_ada", { stripe_invoice_id: "in_both" })],
        stripeInvoices: [invoice("in_both", { status: "paid", stripe_charge_id: "ch_both", amount_due: 5000, amount_paid: 5000, amount_remaining: 0, stripe_product_id: "prod_balance" })],
      },
      [[ADA, "cus_ada"]],
      [ADA],
      ["prod_balance"]
    );
    expect(result.get(ADA)).toMatchObject({ kind: "paid" });
    expect(result.get(ADA)?.details).toEqual(["Invoice $50.00: paid"]);
  });
});

describe("statusForTicket", () => {
  const depositOnly = { kind: "deposit_only" as const, owedCents: 0, headline: "Deposit only", details: [] };
  const behind = { kind: "behind" as const, owedCents: 100, headline: "Behind, owe $1.00", details: [] };

  it("leaves Deposit only out of a comped, gifted or transferred ticket, whose balance was never meant to be billed", () => {
    for (const source of ["comped", "gifted", "transferred"]) expect(statusForTicket(depositOnly, source)).toBeNull();
  });

  it("keeps it for a ticket with no source recorded, and keeps every other status", () => {
    expect(statusForTicket(depositOnly, null)).toBe(depositOnly);
    expect(statusForTicket(behind, "comped")).toBe(behind);
    expect(statusForTicket(null, "comped")).toBeNull();
  });
});
