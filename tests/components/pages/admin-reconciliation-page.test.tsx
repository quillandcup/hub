// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { cleanup, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import "@testing-library/jest-dom/vitest";
import { expectRedirect, renderServerRoute, resetServerPageMocks } from "@/tests/helpers/server-page";
import { InMemoryDataset } from "@/lib/data/in-memory";
import { createInMemoryRepos } from "@/lib/data/repos";
import { useFakeClock } from "@/tests/helpers/fake-clock";

vi.mock("next/navigation", () => import("@/tests/helpers/server-page").then((m) => m.nextNavigationModule));
const ADMIN = { id: "admin", email: "a@example.test", role: "admin", roles: ["admin"] };
const guard = vi.hoisted(() => vi.fn(async (_permission: string): Promise<unknown> => ({ id: "admin", email: "a@example.test", role: "admin", roles: ["admin"] })));
vi.mock("@/app/(admin)/admin/hygiene/reconciliation/ReconciliationClient", () => ({ default: () => <p>Subscription reconciliation table</p> }));
vi.mock("@/lib/admin-auth", () => ({ requirePermission: guard }));
let repos = createInMemoryRepos();
vi.mock("@/lib/data/server", () => ({ getServiceRepos: () => repos }));

import BillingReconciliationPage from "@/app/(admin)/admin/hygiene/reconciliation/page";
import SubscriptionsPage from "@/app/(admin)/admin/hygiene/reconciliation/subscriptions/page";
import PaymentPlansPage from "@/app/(admin)/admin/hygiene/reconciliation/payment-plans/page";
import OldBillingReconciliationPage from "@/app/(admin)/admin/hygiene/billing-reconciliation/page";

const ADA = "mbr_AAAAAAAAAAA1";
const BEA = "mbr_AAAAAAAAAAA2";
const sub = (id: string, customer: string) => ({ stripe_subscription_id: id, stripe_customer_id: customer, status: "active", created_at_stripe: "2026-03-09T15:00:00Z", data: {} });
const invoice = (id: string, customer: string, createdAt: string) => ({
  stripe_invoice_id: id, stripe_customer_id: customer, stripe_product_id: "prod_m", status: "paid", amount_paid: 4700, amount_due: 4700, created_at_stripe: createdAt,
});

beforeEach(() => {
  resetServerPageMocks();
  guard.mockClear();
});
afterEach(cleanup);

describe("reconciliation page, Billing tab", () => {
  useFakeClock(() => Date.parse("2026-05-20T16:00:00Z"));

  it("asks for its own permission first", async () => {
    repos = createInMemoryRepos();
    await renderServerRoute(BillingReconciliationPage, { searchParams: Promise.resolve({}) });
    expect(guard).toHaveBeenCalledWith("billing.reconciliation.read");
  });

  it("says so when no invoices are imported", async () => {
    repos = createInMemoryRepos();
    await renderServerRoute(BillingReconciliationPage, { searchParams: Promise.resolve({}) });
    expect(screen.getByText(/No Stripe invoices are imported yet/)).toBeInTheDocument();
  });

  it("lists a row per issue, by name, linking to the member's Transactions tab", async () => {
    repos = createInMemoryRepos(
      new InMemoryDataset({
        members: [
          { id: ADA, name: "Ada Example", displayName: "Ada E.", email: "ada@example.test", status: "active", stripeCustomerId: "cus_ada" },
          { id: BEA, name: "Bea Example", email: "bea@example.test", status: "active", stripeCustomerId: "cus_bea" },
        ],
        stripeProducts: [{ stripe_product_id: "prod_m", name: "Quill & Cup Membership" }],
        stripeSubscriptions: [sub("sub_a", "cus_ada"), sub("sub_b", "cus_bea")],
        stripeInvoices: [
          invoice("in_a1", "cus_ada", "2026-03-09T15:00:00Z"),
          invoice("in_a2", "cus_ada", "2026-04-09T15:00:00Z"),
          invoice("in_a3", "cus_ada", "2026-05-09T15:00:00Z"),
          invoice("in_b1", "cus_bea", "2026-03-09T15:00:00Z"),
        ],
      } as never)
    );
    await renderServerRoute(BillingReconciliationPage, { searchParams: Promise.resolve({}) });
    // Bea missed April and May: two issues, one row each, for the one member.
    const links = screen.getAllByRole("link", { name: "Bea Example" });
    expect(links).toHaveLength(2);
    expect(links[0]).toHaveAttribute("href", `/admin/members/${BEA}/transactions`);
    expect(screen.queryByRole("link", { name: "Ada E." })).not.toBeInTheDocument();
    // The sentence is behind the row's disclosure button.
    expect(screen.queryByText(/Billing was due on 2026-04-09/)).not.toBeInTheDocument();
    await userEvent.click(screen.getAllByRole("button", { name: /Show details for Bea Example: Missed/ })[0]);
    expect(screen.getByText(/Billing was due on 2026-04-09/)).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Needs a look: All" })).toBeInTheDocument();
    expect(screen.getByTestId("issue-totals")).toHaveTextContent("2 issues for 1 member, $94.00 at stake");
  });

  it("congratulates when every billing day lines up", async () => {
    repos = createInMemoryRepos(
      new InMemoryDataset({
        members: [{ id: ADA, name: "Ada Example", email: "ada@example.test", status: "active", stripeCustomerId: "cus_ada" }],
        stripeProducts: [{ stripe_product_id: "prod_m", name: "Quill & Cup Membership" }],
        stripeSubscriptions: [sub("sub_a", "cus_ada")],
        stripeInvoices: [invoice("in_a1", "cus_ada", "2026-03-09T15:00:00Z"), invoice("in_a2", "cus_ada", "2026-04-09T15:00:00Z"), invoice("in_a3", "cus_ada", "2026-05-09T15:00:00Z")],
      } as never)
    );
    await renderServerRoute(BillingReconciliationPage, { searchParams: Promise.resolve({}) });
    expect(screen.getByText("Every billing day lines up.")).toBeInTheDocument();
  });

  describe("unpaid invoices", () => {
    beforeEach(() => {
      const open = (id: string, customer: string, createdAt: string) => ({ ...invoice(id, customer, createdAt), status: "open", amount_paid: 0, attempt_count: 0 });
      repos = createInMemoryRepos(
        new InMemoryDataset({
          members: [
            { id: ADA, name: "Ada Example", email: "ada@example.test", status: "active", stripeCustomerId: "cus_ada" },
            { id: BEA, name: "Bea Example", email: "bea@example.test", status: "active", stripeCustomerId: "cus_bea" },
          ],
          stripeProducts: [{ stripe_product_id: "prod_m", name: "Quill & Cup Membership" }],
          stripeSubscriptions: [{ ...sub("sub_a", "cus_ada"), data: { collection_method: "send_invoice" } }, sub("sub_b", "cus_bea")],
          stripeInvoices: [
            // Ada: paid in March, then two open invoices and nothing since (behind).
            { ...invoice("in_a1", "cus_ada", "2026-03-09T15:00:00Z"), stripe_subscription_id: "sub_a" },
            { ...open("in_a2", "cus_ada", "2026-04-09T15:00:00Z"), stripe_subscription_id: "sub_a" },
            { ...open("in_a3", "cus_ada", "2026-05-09T15:00:00Z"), stripe_subscription_id: "sub_a" },
            // Bea: March open, paid in April and May (paying again).
            open("in_b1", "cus_bea", "2026-03-09T15:00:00Z"),
            invoice("in_b2", "cus_bea", "2026-04-09T15:00:00Z"),
            invoice("in_b3", "cus_bea", "2026-05-09T15:00:00Z"),
          ],
        } as never)
      );
    });

    it("shows one row per unpaid run, the two kinds counted as rows, and the invoice-sent wording", async () => {
      await renderServerRoute(BillingReconciliationPage, { searchParams: Promise.resolve({}) });
      const filter = within(screen.getByRole("navigation", { name: "Filter" }));
      expect(filter.getByRole("link", { name: "Collect money (2)" })).toHaveAttribute("href", "/admin/hygiene/reconciliation?filter=collect");
      expect(filter.getByRole("link", { name: "All (2)" })).toHaveAttribute("aria-current", "page");
      // Ada is behind on two emailed invoices ($94.00 since April); Bea pays again but March was never collected ($47.00).
      const rows = screen.getAllByRole("row").slice(1);
      expect(rows).toHaveLength(2);
      expect(within(rows[0]).getByRole("link", { name: "Ada Example" })).toHaveAttribute("href", `/admin/members/${ADA}/transactions`);
      expect(within(rows[0]).getByText("Unpaid, behind")).toBeInTheDocument();
      expect(within(rows[0]).getByText("$94.00")).toBeInTheDocument();
      expect(within(rows[1]).getByText("Unpaid earlier, paying again")).toBeInTheDocument();
      await userEvent.click(within(rows[0]).getByRole("button", { name: /Show details/ }));
      expect(screen.getByText(/2 invoices unpaid since 2026-04-09, \$94.00 total/)).toBeInTheDocument();
      expect(screen.getByText(/never charges a card/)).toBeInTheDocument();
      expect(screen.getByRole("link", { name: "in_a2" })).toHaveAttribute("href", "https://dashboard.stripe.com/invoices/in_a2");
    });

    it("narrows to each kind with the old filter ids", async () => {
      await renderServerRoute(BillingReconciliationPage, { searchParams: Promise.resolve({ filter: "paying_again" }) });
      expect(screen.getByRole("link", { name: "Bea Example" })).toBeInTheDocument();
      expect(screen.queryByRole("link", { name: "Ada Example" })).not.toBeInTheDocument();
      await userEvent.click(screen.getByRole("button", { name: /Show details/ }));
      expect(screen.getByText(/The member is paying again/)).toBeInTheDocument();
      cleanup();
      await renderServerRoute(BillingReconciliationPage, { searchParams: Promise.resolve({ filter: "behind" }) });
      expect(screen.getByRole("link", { name: "Ada Example" })).toBeInTheDocument();
      expect(screen.queryByRole("link", { name: "Bea Example" })).not.toBeInTheDocument();
    });
  });

  describe("acknowledgements", () => {
    const ackRow = (extra: Record<string, unknown> = {}) => ({
      id: "brak_AAAAAAAAAAA1",
      row_key: `${ADA}:membership:2026-04`,
      member_id: ADA,
      purchase_type: "membership",
      reason: "comp",
      note: null,
      status_at_ack: "unpaid_behind",
      amount_cents_at_ack: 9400,
      acknowledged_by: "user-1",
      acknowledged_at: "2026-05-18T16:00:00Z",
      revoked_by: null,
      revoked_at: null,
      ...extra,
    });
    const seed = (acknowledgement: Record<string, unknown>) => {
      const open = (id: string, customer: string, createdAt: string) => ({ ...invoice(id, customer, createdAt), status: "open", amount_paid: 0, attempt_count: 0 });
      repos = createInMemoryRepos(
        new InMemoryDataset({
          members: [
            { id: ADA, name: "Ada Example", email: "ada@example.test", status: "active", stripeCustomerId: "cus_ada" },
            { id: BEA, name: "Bea Example", email: "bea@example.test", status: "active", stripeCustomerId: "cus_bea" },
          ],
          userProfiles: [{ id: "user-1", email: "dana@example.test" }],
          stripeProducts: [{ stripe_product_id: "prod_m", name: "Quill & Cup Membership" }],
          stripeSubscriptions: [{ ...sub("sub_a", "cus_ada"), data: { collection_method: "send_invoice" } }, sub("sub_b", "cus_bea")],
          stripeInvoices: [
            { ...invoice("in_a1", "cus_ada", "2026-03-09T15:00:00Z"), stripe_subscription_id: "sub_a" },
            { ...open("in_a2", "cus_ada", "2026-04-09T15:00:00Z"), stripe_subscription_id: "sub_a" },
            { ...open("in_a3", "cus_ada", "2026-05-09T15:00:00Z"), stripe_subscription_id: "sub_a" },
            open("in_b1", "cus_bea", "2026-03-09T15:00:00Z"),
            invoice("in_b2", "cus_bea", "2026-04-09T15:00:00Z"),
            invoice("in_b3", "cus_bea", "2026-05-09T15:00:00Z"),
          ],
          billingAcknowledgements: [acknowledgement],
        } as never)
      );
    };

    it("leaves an acknowledged row out of the list and the dollars, and shows it when asked", async () => {
      seed(ackRow());
      await renderServerRoute(BillingReconciliationPage, { searchParams: Promise.resolve({}) });
      expect(screen.queryByRole("link", { name: "Ada Example" })).not.toBeInTheDocument();
      expect(screen.getByTestId("issue-totals")).toHaveTextContent("1 issue for 1 member, $47.00 at stake");
      expect(screen.getByTestId("acknowledged-totals")).toHaveTextContent("1 acknowledged, $94.00");
      cleanup();
      await renderServerRoute(BillingReconciliationPage, { searchParams: Promise.resolve({ ack: "1" }) });
      expect(screen.getByRole("link", { name: "Ada Example" })).toBeInTheDocument();
      expect(screen.getByText("Acknowledged: Complimentary")).toBeInTheDocument();
    });

    it("puts the row back with a note that it changed when what staff saw is no longer so", async () => {
      seed(ackRow({ status_at_ack: "unpaid_earlier" }));
      await renderServerRoute(BillingReconciliationPage, { searchParams: Promise.resolve({}) });
      expect(screen.getByRole("link", { name: "Ada Example" })).toBeInTheDocument();
      expect(screen.getByText("Marked complimentary, changed since")).toBeInTheDocument();
      expect(screen.getByTestId("issue-totals")).toHaveTextContent("2 issues for 2 members, $141.00 at stake");
    });

    it("offers marking only to a viewer who holds the acknowledge permission", async () => {
      seed(ackRow({ revoked_at: "2026-05-19T00:00:00Z", revoked_by: "user-1" }));
      guard.mockImplementationOnce(async () => ({ roles: ["admin"] }) as never);
      await renderServerRoute(BillingReconciliationPage, { searchParams: Promise.resolve({}) });
      await userEvent.click(screen.getAllByRole("button", { name: /Show details for Ada Example/ })[0]);
      expect(screen.getByRole("button", { name: "Mark as…" })).toBeInTheDocument();
      cleanup();
      guard.mockImplementationOnce(async () => ({ roles: ["community_manager"] }) as never);
      await renderServerRoute(BillingReconciliationPage, { searchParams: Promise.resolve({}) });
      await userEvent.click(screen.getAllByRole("button", { name: /Show details for Ada Example/ })[0]);
      expect(screen.queryByRole("button", { name: "Mark as…" })).not.toBeInTheDocument();
    });
  });

  describe("filters", () => {
    beforeEach(() => {
      repos = createInMemoryRepos(
        new InMemoryDataset({
          members: [
            { id: ADA, name: "Ada Example", email: "ada@example.test", status: "active", stripeCustomerId: "cus_ada" },
            { id: BEA, name: "Bea Example", email: "bea@example.test", status: "active", stripeCustomerId: "cus_bea" },
          ],
          stripeProducts: [{ stripe_product_id: "prod_m", name: "Quill & Cup Membership" }],
          stripeSubscriptions: [sub("sub_a", "cus_ada"), sub("sub_b", "cus_bea")],
          stripeInvoices: [
            invoice("in_a1", "cus_ada", "2026-03-09T15:00:00Z"),
            invoice("in_a2", "cus_ada", "2026-04-09T15:00:00Z"),
            invoice("in_a3", "cus_ada", "2026-05-09T15:00:00Z"),
            invoice("in_b1", "cus_bea", "2026-03-09T15:00:00Z"),
          ],
          memberHiatuses: [{ id: "hia_AAAAAAAAAAA1", member_id: ADA, start_date: "2026-04-01", end_date: "2026-04-30", reason: null, notes: null, created_at: null, created_by: null, updated_at: "2026-04-01T00:00:00Z" }],
        } as never)
      );
    });

    it("narrows to the charged-during-a-hiatus rows, with the counts on every chip", async () => {
      await renderServerRoute(BillingReconciliationPage, { searchParams: Promise.resolve({ filter: "charged_hiatus" }) });
      expect(screen.getByRole("link", { name: "Ada Example" })).toBeInTheDocument();
      expect(screen.queryByRole("link", { name: "Bea Example" })).not.toBeInTheDocument();
      const filter = within(screen.getByRole("navigation", { name: "Filter" }));
      expect(filter.getByRole("link", { name: "Hiatus and program billing (1)" })).toHaveAttribute("href", "/admin/hygiene/reconciliation?filter=hiatus");
      expect(filter.getByRole("link", { name: "Collect money (2)" })).toBeInTheDocument();
      expect(filter.getByRole("link", { name: "All (3)" })).toHaveAttribute("href", "/admin/hygiene/reconciliation");
    });

    it("narrows by Hub status from the URL", async () => {
      await renderServerRoute(BillingReconciliationPage, { searchParams: Promise.resolve({ hub: "cancelled" }) });
      expect(screen.getByText("Nothing here.")).toBeInTheDocument();
      expect(screen.getByRole("combobox", { name: "Hub status" })).toHaveValue("cancelled");
    });

    it("says nothing is there for an empty filter, and falls back to all for an unknown one", async () => {
      await renderServerRoute(BillingReconciliationPage, { searchParams: Promise.resolve({ filter: "missed_after_hiatus" }) });
      expect(screen.getByText("Nothing here.")).toBeInTheDocument();
      cleanup();
      await renderServerRoute(BillingReconciliationPage, { searchParams: Promise.resolve({ filter: "nonsense" }) });
      expect(screen.getByRole("link", { name: "All (3)" })).toHaveAttribute("aria-current", "page");
    });
  });
});

describe("reconciliation page, tabs", () => {
  useFakeClock(() => Date.parse("2026-05-20T16:00:00Z"));
  beforeEach(() => {
    repos = createInMemoryRepos();
  });

  it("offers every tab to a viewer who holds both permissions, Billing first and selected at the base path", async () => {
    await renderServerRoute(BillingReconciliationPage, { searchParams: Promise.resolve({}) });
    expect(screen.getByRole("heading", { level: 1, name: "Reconciliation" })).toBeInTheDocument();
    expect(screen.getAllByRole("tab").map((t) => t.textContent)).toEqual(["Billing", "Payment plans", "Members", "Subscriptions"]);
    expect(screen.getByRole("tab", { name: "Billing" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByText(/No Stripe invoices are imported yet/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "← Data Health Dashboard" })).toHaveAttribute("href", "/admin/hygiene");
  });

  it("opens the Subscriptions tab at its own path, guarded by its own permission", async () => {
    await renderServerRoute(SubscriptionsPage, {});
    expect(guard).toHaveBeenCalledWith("data.pipeline.run");
    expect(screen.getByRole("tab", { name: "Subscriptions" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByText("Subscription reconciliation table")).toBeInTheDocument();
  });

  it("shows no tab strip and no billing to a viewer who holds only the subscriptions permission", async () => {
    // No role holds one without the other today; the page still offers only what the viewer may open.
    guard.mockImplementationOnce(async () => ({ ...ADMIN, roles: [] }));
    await renderServerRoute(SubscriptionsPage, {});
    expect(screen.queryByRole("tab")).not.toBeInTheDocument();
    expect(screen.getByText("Subscription reconciliation table")).toBeInTheDocument();
    expect(screen.queryByText(/Hiatus & Billing Reconciliation/)).not.toBeInTheDocument();
  });

  it("shows only the Billing tab to a viewer without the subscriptions permission", async () => {
    guard.mockImplementationOnce(async () => ({ ...ADMIN, roles: [] }));
    await renderServerRoute(BillingReconciliationPage, { searchParams: Promise.resolve({}) });
    expect(screen.queryByRole("tab")).not.toBeInTheDocument();
    expect(screen.getByText(/No Stripe invoices are imported yet/)).toBeInTheDocument();
    expect(screen.queryByText("Subscription reconciliation table")).not.toBeInTheDocument();
  });
});

describe("reconciliation page, Payment plans tab", () => {
  useFakeClock(() => Date.parse("2026-05-20T16:00:00Z"));
  const retreat = (extra: Record<string, unknown> = {}) => ({
    items: { data: [{ quantity: 1, price: { product: "prod_retreat", unit_amount: 10500, recurring: { interval: "month", interval_count: 1 } } }] },
    start_date: Date.parse("2026-03-10T15:00:00Z") / 1000,
    metadata: { kjb_offer_id: "off_plan" },
    ...extra,
  });
  const planInvoice = (i: number, customer: string, subscription: string, at: string, extra: Record<string, unknown> = {}) => ({
    stripe_invoice_id: `in_${subscription}_${i}`, stripe_customer_id: customer, stripe_subscription_id: subscription, stripe_product_id: "prod_retreat",
    status: "paid", amount_due: 10500, amount_paid: 10500, attempt_count: 1, collection_method: "charge_automatically", created_at_stripe: at, ...extra,
  });
  const emailed = (i: number, customer: string, subscription: string, at: string, dueDate: string) =>
    planInvoice(i, customer, subscription, at, { status: "open", amount_paid: 0, amount_remaining: 10500, attempt_count: 0, collection_method: "send_invoice", due_date: dueDate });

  it("says per plan whether it is paid up or behind and by how much, owing plans first, and is guarded by the billing permission", async () => {
    const invoices = [
      // Ada paid March, April and May.
      planInvoice(1, "cus_ada", "sub_ada", "2026-03-10T15:00:00Z"),
      planInvoice(2, "cus_ada", "sub_ada", "2026-04-10T15:00:00Z"),
      planInvoice(3, "cus_ada", "sub_ada", "2026-05-10T15:00:00Z"),
      // Bea paid March; April's and May's emailed invoices are past their due dates.
      planInvoice(1, "cus_bea_2", "sub_bea", "2026-03-10T15:00:00Z"),
      emailed(2, "cus_bea_2", "sub_bea", "2026-04-10T15:00:00Z", "2026-04-13T15:00:00Z"),
      emailed(3, "cus_bea_2", "sub_bea", "2026-05-10T15:00:00Z", "2026-05-13T15:00:00Z"),
      // The stranger's plan has no invoice at all: three billing days have passed.
    ];
    repos = createInMemoryRepos(
      new InMemoryDataset({
        members: [
          { id: ADA, name: "Ada Example", displayName: "Ada E.", email: "ada@example.test", status: "active", stripeCustomerId: "cus_ada" },
          // Bea's plan is under a second Stripe customer with her email: still hers.
          { id: BEA, name: "Bea Example", email: "bea@example.test", status: "active" },
        ],
        stripeCustomers: [
          { stripe_customer_id: "cus_ada", email: "ada@example.test" },
          { stripe_customer_id: "cus_bea_2", email: "bea@example.test" },
          { stripe_customer_id: "cus_stranger", email: "stranger@example.test" },
        ],
        kajabiOffers: [{ kajabi_offer_id: "off_plan", name: "Example Retreat Offer", data: { attributes: { price_description: "4 monthly payments of $105.00 USD" } } }],
        stripeProducts: [
          { stripe_product_id: "prod_m", name: "Quill & Cup Membership" },
          { stripe_product_id: "prod_retreat", name: "Example Retreat Payment Plan" },
        ],
        stripeSubscriptions: [
          { stripe_subscription_id: "sub_ada", stripe_customer_id: "cus_ada", status: "active", created_at_stripe: "2026-03-10T15:00:00Z", pause_collection: null, data: retreat() },
          { stripe_subscription_id: "sub_bea", stripe_customer_id: "cus_bea_2", status: "past_due", created_at_stripe: "2026-03-10T15:00:00Z", pause_collection: null, data: retreat() },
          // A plan made in Stripe with no offer and no end, for a customer who matches no member.
          { stripe_subscription_id: "sub_x", stripe_customer_id: "cus_stranger", status: "active", created_at_stripe: "2026-03-10T15:00:00Z", pause_collection: null, data: retreat({ metadata: {} }) },
        ],
        stripeInvoices: invoices,
      } as never)
    );
    await renderServerRoute(PaymentPlansPage, {});
    expect(guard).toHaveBeenCalledWith("billing.reconciliation.read");
    expect(screen.getByRole("tab", { name: "Payment plans" })).toHaveAttribute("aria-selected", "true");

    const table = within(screen.getByTestId("payment-plan-rows"));
    expect(table.getAllByRole("columnheader").map((h) => h.textContent)).toEqual(["Member", "Status", "Plan", "A month", "Paid", "Due so far", "In all", "Started", "Expected to end"]);
    const cells = (rowName: string) => within(table.getByRole("rowheader", { name: rowName }).closest("tr") as HTMLElement).getAllByRole("cell").map((c) => c.textContent);
    // Paid, due so far and in all are three facts apart: the total is never read as what is due.
    expect(cells("Ada E.")).toEqual(["Paid up", "Example Retreat Payment Plan", "$105.00", "3", "3", "4", "3/10/2026", "6/10/2026"]);
    expect(cells("Bea Example")).toEqual([
      "Behind: 2 payments, $210.00due since 4/13/2026invoice emailed, not paid",
      "Example Retreat Payment Plan",
      "$105.00",
      "1",
      "3",
      "4",
      "3/10/2026",
      "6/10/2026",
    ]);
    expect(cells("No member matched")).toEqual([
      "No payment yet: 3 payments, $315.00due since 3/10/2026no invoice in Stripe yet",
      "Example Retreat Payment Plan",
      "$105.00",
      "0",
      "3",
      "Unknown",
      "3/10/2026",
      "Not set in Stripe or Kajabi",
    ]);
    expect(table.getByRole("link", { name: "Ada E." })).toHaveAttribute("href", `/admin/members/${ADA}`);
    expect(table.getByRole("link", { name: "Bea Example" })).toHaveAttribute("href", `/admin/members/${BEA}`);
    expect(screen.getByTestId("plans-standing")).toHaveTextContent("2 plans are behind: 5 payments, $525.00 owed. 1 is paid up.");
    // Plans that owe come first, the most owed first.
    expect(table.getAllByRole("rowheader").map((r) => r.textContent)).toEqual(["No member matched", "Bea Example", "Ada E."]);
  });

  it("says so when no plan is running, and links to the totals on Revenue & Churn", async () => {
    repos = createInMemoryRepos();
    await renderServerRoute(PaymentPlansPage, {});
    expect(screen.getByText("No payment plans are running.")).toBeInTheDocument();
    expect(screen.queryByTestId("plans-standing")).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Revenue & Churn" })).toHaveAttribute("href", "/admin/insights/revenue");
  });
});

describe("the old billing reconciliation address", () => {
  it("redirects to the Billing tab", async () => {
    await expectRedirect(OldBillingReconciliationPage, { searchParams: Promise.resolve({}) }, "/admin/hygiene/reconciliation");
  });

  it("keeps the query", async () => {
    await expectRedirect(
      OldBillingReconciliationPage,
      { searchParams: Promise.resolve({ filter: "collect", hub: "active", ack: "1", tag: ["a", "b"] }) },
      "/admin/hygiene/reconciliation?filter=collect&hub=active&ack=1&tag=a&tag=b"
    );
    expect(guard).toHaveBeenCalledWith("data.hygiene.manage");
  });
});
