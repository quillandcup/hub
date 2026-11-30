// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }) }));
vi.mock("@/app/(admin)/admin/hygiene/reconciliation/actions", () => ({ acknowledgeBillingRow: vi.fn(async () => ({ ok: true })), revokeBillingAcknowledgement: vi.fn(async () => ({ ok: true })) }));

import BillingSchedule from "@/components/BillingSchedule";
import { buildPurchaseSchedules } from "@/lib/billing-purchases";
import type { ReconInvoice } from "@/lib/billing-reconciliation";

afterEach(cleanup);

// A member's Billing schedule for a retreat paid as a Kajabi deposit plus a payment plan sold by hand in Stripe and
// linked to the event: both blocks sit under the event, and the plan's overdue invoices are flagged there.

const MEMBER = "mbr_AAAAAAAAAAA1";
const EVENT = "evt_AAAAAAAAAAA1";
const instalment = (month: string, status: string): ReconInvoice => ({
  stripeInvoiceId: `in_${month}`,
  stripeCustomerId: "cus_1",
  stripeSubscriptionId: "sub_plan",
  stripeProductId: "prod_plan",
  status,
  amountDueCents: 15_400,
  amountPaidCents: status === "paid" ? 15_400 : 0,
  currency: "usd",
  createdAt: `${month}-01T15:00:00Z`,
  attemptCount: 0,
  stripeChargeId: null,
  dueAt: `${month}-28T15:00:00Z`,
  collectionMethod: "send_invoice",
});

const schedules = buildPurchaseSchedules({
  today: "2026-06-01",
  members: [{ id: MEMBER, status: "active", stripeCustomerIds: ["cus_1"] }],
  purchases: [{ purchaseId: "p1", memberId: MEMBER, offerId: "offer_deposit", createdAt: "2026-01-05T15:00:00Z", deactivatedAt: null, amountCents: 25_000, paymentType: "single", quantity: 1 }],
  offers: [{ offerId: "offer_deposit", name: "Retreat Deposit", priceText: "$250.00 one time", kind: "event" }],
  events: [{ id: EVENT, slug: "spring-retreat", title: "Spring Retreat", startsAt: "2026-07-10" }],
  eventLinks: [{ eventId: EVENT, offerId: "offer_deposit", purchasedFrom: null, purchasedUntil: null }],
  eventProducts: [{ eventId: EVENT, productId: "prod_plan", name: "Retreat Payment Plan" }],
  attendees: [{ eventId: EVENT, memberId: MEMBER, source: null, giverId: null, fromEventId: null }],
  notAttending: [],
  overrides: [],
  invoices: [instalment("2026-02", "paid"), instalment("2026-03", "open"), instalment("2026-04", "open")],
  charges: [{ stripeChargeId: "ch_dep", stripeCustomerId: "cus_1", stripeInvoiceId: null, status: "succeeded", amountCents: 25_000, amountRefundedCents: 0, failureCode: null, createdAt: "2026-01-05T15:00:05Z", kajabiOfferId: "offer_deposit", description: "Retreat Deposit" }],
  subscriptions: [{ stripeSubscriptionId: "sub_plan", stripeCustomerId: "cus_1", status: "past_due", createdAt: "2026-02-01T15:00:00Z", canceledAt: null, billingAnchor: null, paused: false, collectionMethod: "send_invoice" }],
});

describe("BillingSchedule with a Stripe product linked to an event", () => {
  it("shows the deposit and the plan as two blocks under the event, each linked to it", () => {
    render(<BillingSchedule schedules={schedules} problemsFirst={false} />);
    const blocks = screen.getAllByRole("region", { name: "Spring Retreat" });
    expect(blocks).toHaveLength(2);
    for (const block of blocks) expect(within(block).getByRole("link", { name: "Spring Retreat" })).toHaveAttribute("href", "/admin/events/spring-retreat");
    const plan = blocks.find((b) => within(b).queryByText("Retreat Payment Plan")) as HTMLElement;
    expect(within(plan).getByText("Bought 2026-02-01 · $154.00 per invoice, invoices emailed · past due")).toBeInTheDocument();
    expect(within(plan).getByText("Sold in Stripe as a product linked to this event, not through Kajabi.")).toBeInTheDocument();
    const deposit = blocks.find((b) => within(b).queryByText("Retreat Deposit")) as HTMLElement;
    expect(within(deposit).getByText("Paid")).toBeInTheDocument();
    expect(within(deposit).getByRole("link", { name: "ch_dep" })).toBeInTheDocument();
  });

  it("flags the overdue instalments in the plan's block, with what is owed and the emailed-invoice note, and offers Mark as", () => {
    render(<BillingSchedule schedules={schedules} canAcknowledge />);
    expect(within(screen.getByLabelText("Summary")).getByText("Invoice overdue: 1")).toBeInTheDocument();
    expect(screen.getByLabelText("At stake")).toHaveTextContent("1 row needs a look, $308.00 at stake");
    const plan = screen.getAllByRole("region", { name: "Spring Retreat" }).find((b) => within(b).queryByText("Retreat Payment Plan")) as HTMLElement;
    expect(within(plan).getByText("Invoice overdue")).toBeInTheDocument();
    expect(within(plan).getByText(/Stripe emails these invoices and never charges a card/)).toBeInTheDocument();
    expect(within(plan).getByRole("link", { name: "in_2026-03" })).toHaveAttribute("href", "https://dashboard.stripe.com/invoices/in_2026-03");
    expect(within(plan).getByRole("button", { name: "Mark as…" })).toBeInTheDocument();
    expect(screen.queryByText("Missing payment")).not.toBeInTheDocument();
  });
});
