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

const status = (over: Partial<Parameters<typeof eventPaymentStatus>[0]>) => eventPaymentStatus({ invoices: [], subscriptions: [], hasPurchase: false, today: TODAY, nowMs: NOW, ...over });

describe("eventPaymentStatus", () => {
  it("says nothing without an invoice, a plan or a ticket", () => {
    expect(status({})).toBeNull();
  });

  it("is deposit only when a ticket was bought and nothing was invoiced", () => {
    expect(status({ hasPurchase: true })).toMatchObject({ kind: "deposit_only", headline: "Deposit only", owedCents: 0 });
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
      ["prod_balance", "prod_plan"],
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
    const result = await eventPaymentStatuses(repos, [], new Map([["mbr_AAAAAAAAAAA1", "cus_ada"]]), new Set());
    expect(result.size).toBe(0);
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
