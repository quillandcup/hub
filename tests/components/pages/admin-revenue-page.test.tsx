// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { cleanup, screen, within } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { expectRedirect, redirect, renderServerPage, resetServerPageMocks } from "@/tests/helpers/server-page";
import { InMemoryDataset } from "@/lib/data/in-memory";
import { createInMemoryRepos } from "@/lib/data/repos";
import { useFakeClock } from "@/tests/helpers/fake-clock";

vi.mock("next/navigation", () => import("@/tests/helpers/server-page").then((m) => m.nextNavigationModule));
const guard = vi.hoisted(() => vi.fn(async (_permission: string): Promise<unknown> => ({ id: "admin", email: "a@example.test", role: "admin", roles: ["admin"] })));
vi.mock("@/lib/admin-auth", () => ({ requirePermission: guard }));
let repos = createInMemoryRepos();
const getServiceRepos = vi.hoisted(() => vi.fn());
vi.mock("@/lib/data/server", () => ({ getServiceRepos }));

import RevenuePage from "@/app/(admin)/admin/insights/revenue/page";

const ADA = "mbr_AAAAAAAAAAA1";
const item = (product: string, unit: number) => ({ items: { data: [{ quantity: 1, price: { product, unit_amount: unit, recurring: { interval: "month", interval_count: 1 } } }] } });
const sub = (id: string, customer: string, extra: Record<string, unknown> = {}) => ({
  stripe_subscription_id: id,
  stripe_customer_id: customer,
  status: "active",
  created_at_stripe: "2026-01-09T15:00:00Z",
  pause_collection: null,
  data: item("prod_m", 4700),
  ...extra,
});
const paid = (id: string, subscription: string, customer: string, createdAt: string, status = "paid", amount = 4700) => ({
  stripe_invoice_id: id,
  stripe_customer_id: customer,
  stripe_subscription_id: subscription,
  stripe_product_id: "prod_m",
  status,
  amount_paid: amount,
  amount_due: 4700,
  created_at_stripe: createdAt,
});

beforeEach(() => {
  resetServerPageMocks();
  guard.mockClear();
  getServiceRepos.mockReset();
  getServiceRepos.mockImplementation(() => repos);
});
afterEach(cleanup);

describe("Revenue & Churn page", () => {
  useFakeClock(() => Date.parse("2026-05-20T16:00:00Z"));

  it("sends someone without the permission away before reading any payment data", async () => {
    guard.mockImplementationOnce(async () => redirect("/no-access"));
    await expectRedirect(RevenuePage, undefined, "/no-access");
    expect(guard).toHaveBeenCalledWith("analytics.revenue.read");
    expect(getServiceRepos).not.toHaveBeenCalled();
  });

  it("shows zeros and says nobody left when nothing is imported", async () => {
    repos = createInMemoryRepos();
    await renderServerPage(RevenuePage, undefined);
    expect(guard).toHaveBeenCalledWith("analytics.revenue.read");
    expect(screen.getByRole("heading", { name: "Revenue & Churn" })).toBeInTheDocument();
    expect(screen.getByText("Nobody left in these months.")).toBeInTheDocument();
    expect(screen.getByText(/before fees and expenses/)).toBeInTheDocument();
  });

  it("shows paying members apart from hiatus and payment plans, the monthly churn, and who left, linked to her page", async () => {
    repos = createInMemoryRepos(
      new InMemoryDataset({
        members: [{ id: ADA, name: "Ada Example", displayName: "Ada E.", email: "ada@example.test", status: "cancelled", stripeCustomerId: "cus_ada" }],
        stripeProducts: [
          { stripe_product_id: "prod_m", name: "Quill & Cup Membership" },
          { stripe_product_id: "prod_retreat", name: "Retreat payment plan" },
        ],
        stripeCustomers: [{ stripe_customer_id: "cus_cara", name: "Cara Example" }],
        stripeSubscriptions: [
          sub("sub_bea", "cus_bea"),
          sub("sub_dot", "cus_dot", { pause_collection: { behavior: "keep_as_draft" } }),
          sub("sub_plan", "cus_eve", { data: item("prod_retreat", 10500) }),
          sub("sub_ada", "cus_ada", { status: "canceled", canceled_at: "2026-04-01T00:00:00Z", data: { ...item("prod_m", 4700), ended_at: Date.parse("2026-04-09T15:00:00Z") / 1000 } }),
          sub("sub_cara", "cus_cara", { status: "canceled", canceled_at: "2026-03-09T15:00:00Z" }),
        ],
        stripeInvoices: [
          paid("in_b1", "sub_bea", "cus_bea", "2026-03-09T15:00:00Z"),
          paid("in_b2", "sub_bea", "cus_bea", "2026-04-09T15:00:00Z"),
          paid("in_b3", "sub_bea", "cus_bea", "2026-05-09T15:00:00Z"),
          paid("in_d1", "sub_dot", "cus_dot", "2026-03-09T15:00:00Z"),
          paid("in_d2", "sub_dot", "cus_dot", "2026-04-09T15:00:00Z", "draft", 0),
          paid("in_a1", "sub_ada", "cus_ada", "2026-03-09T15:00:00Z"),
          paid("in_c1", "sub_cara", "cus_cara", "2026-02-09T15:00:00Z", "draft", 0),
        ],
      } as never)
    );
    await renderServerPage(RevenuePage, undefined);

    expect(screen.getByText("Paying members").previousElementSibling).toHaveTextContent("1");
    expect(screen.getByText("Paying membership revenue").previousElementSibling).toHaveTextContent("$47.00");
    expect(screen.getByText("On hiatus").previousElementSibling).toHaveTextContent("1");
    expect(screen.getByText("What Stripe shows as MRR").previousElementSibling).toHaveTextContent("$199.00");
    expect(screen.getByTestId("stripe-difference")).toHaveTextContent(
      "Stripe counts every active subscription, so its figure also includes the 1 member on hiatus ($47.00), whose payments are paused, and 1 event or program payment plan ($105.00), which end on their own."
    );

    const april = screen.getByRole("rowheader", { name: "April 2026" }).closest("tr") as HTMLElement;
    // On April 1: Bea, Dot and Ada were paying (Dot's April invoice is the first draft); Ada left while paying.
    expect(within(april).getAllByRole("cell").map((c) => c.textContent)).toEqual(["3", "0", "1", "0", "0", "0", "33.3% (1 of 3)"]);
    expect(screen.getByRole("rowheader", { name: /^May 2026/ })).toHaveTextContent("May 2026 (to date)");

    expect(screen.getByText("April 2026: 1 member left")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Ada E." })).toHaveAttribute("href", `/admin/members/${ADA}`);
    // Cara, on hiatus since February, has no member linked: Stripe's name stands in.
    expect(screen.getByText("March 2026: 1 member left")).toBeInTheDocument();
    expect(screen.getByText(/Cara Example/).closest("li")).toHaveTextContent("Cara Example (not linked to a member) left from hiatus on 3/9/2026");
  });
});
