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
const BEA = "mbr_AAAAAAAAAAA2";
const CORA = "mbr_AAAAAAAAAAA3";
const DOT = "mbr_AAAAAAAAAAA4";
const item = (product: string, unit: number) => ({ items: { data: [{ quantity: 1, price: { product, unit_amount: unit, recurring: { interval: "month", interval_count: 1 } } }] } });
const sub = (id: string, customer: string, extra: Record<string, unknown> = {}) => ({
  stripe_subscription_id: id,
  stripe_customer_id: customer,
  status: "active",
  created_at_stripe: "2025-01-09T15:00:00Z",
  pause_collection: null,
  data: item("prod_m", 4700),
  ...extra,
});
const purchase = (id: string, customer: string, start: string, end: string | null) => ({
  kajabi_purchase_id: id,
  kajabi_customer_id: customer,
  kajabi_offer_id: "off_m",
  status: end ? "deactivated" : "active",
  created_at_kajabi: start,
  deactivated_at: end,
});
const member = (id: string, name: string, email: string, extra: Record<string, unknown> = {}) => ({ id, name, email, status: "active", ...extra });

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
    expect(screen.getByTestId("trailing-churn")).toHaveTextContent("—");
    expect(screen.getByText("Nobody left or came back in these months.")).toBeInTheDocument();
    expect(screen.getByText(/before fees and expenses/)).toBeInTheDocument();
  });

  it("splits paused memberships into hiatus and program coverage, and shows the months and who left, linked to her page", async () => {
    repos = createInMemoryRepos(
      new InMemoryDataset({
        members: [
          member(ADA, "Ada Example", "ada@example.test", { displayName: "Ada E.", status: "cancelled" }),
          member(BEA, "Bea Example", "bea@example.test", { stripeCustomerId: "cus_bea" }),
          member(CORA, "Cora Example", "cora@example.test", { stripeCustomerId: "cus_cora" }),
          member(DOT, "Dot Example", "dot@example.test", { stripeCustomerId: "cus_dot", status: "on_hiatus" }),
          // Paused in Stripe, but neither a hiatus nor a program in the Hub.
          member("mbr_AAAAAAAAAAA5", "Eve Example", "eve@example.test", { stripeCustomerId: "cus_eve" }),
        ],
        kajabiCustomers: [
          { kajabi_customer_id: "kc_ada", email: "ada@example.test" },
          { kajabi_customer_id: "kc_bea", email: "bea@example.test" },
          { kajabi_customer_id: "kc_cora", email: "cora@example.test" },
          { kajabi_customer_id: "kc_dot", email: "dot@example.test" },
        ],
        kajabiOffers: [{ kajabi_offer_id: "off_m", name: "Quill & Cup Membership", data: { attributes: { subscription: true } } }],
        kajabiPurchases: [
          purchase("p_ada", "kc_ada", "2025-01-09T15:00:00Z", "2026-04-09T15:00:00Z"),
          purchase("p_bea", "kc_bea", "2025-01-09T15:00:00Z", null),
          purchase("p_cora", "kc_cora", "2025-01-09T15:00:00Z", null),
          purchase("p_dot", "kc_dot", "2025-01-09T15:00:00Z", null),
        ],
        memberHiatuses: [{ id: "h_dot", member_id: DOT, start_date: "2026-03-01", end_date: null }],
        programs: [{ id: "prog_rw", name: "The Ready Writer", includes_membership: true }],
        programCohorts: [{ id: "coh_1", program_id: "prog_rw", name: "Spring", starts_at: "2026-02-01", expires_at: "2026-08-01" }],
        programEnrollments: [{ id: "enr_1", member_id: CORA, cohort_id: "coh_1", created_at: "2026-01-20T00:00:00Z" }],
        stripeProducts: [
          { stripe_product_id: "prod_m", name: "Quill & Cup Membership" },
          { stripe_product_id: "prod_retreat", name: "3 Month Payment Plan for Example Retreat" },
        ],
        stripeSubscriptions: [
          sub("sub_bea", "cus_bea"),
          sub("sub_cora", "cus_cora", { pause_collection: { behavior: "keep_as_draft" } }),
          sub("sub_dot", "cus_dot", { pause_collection: { behavior: "keep_as_draft" } }),
          sub("sub_eve", "cus_eve", { pause_collection: { behavior: "void" } }),
          sub("sub_plan", "cus_bea", { data: item("prod_retreat", 10500) }),
        ],
      } as never)
    );
    await renderServerPage(RevenuePage, undefined);

    const card = (label: string) => screen.getByText(label).parentElement as HTMLElement;
    expect(card("Paying for the membership")).toHaveTextContent("1Paying for the membership$47.00 a month");
    expect(card("Membership paused for a hiatus")).toHaveTextContent("1Membership paused for a hiatus$47.00 a month listed, not collected");
    expect(card("Membership included in a program")).toHaveTextContent("1Membership included in a program1 Stripe membership paused meanwhile");
    expect(card("Payment plans running")).toHaveTextContent("1Payment plans running$105.00 a month in instalments that end");
    expect(card("What Stripe shows as MRR")).toHaveTextContent("$293.00What Stripe shows as MRR5 active subscriptions");
    expect(screen.getByTestId("stripe-difference")).toHaveTextContent("paused memberships ($141.00), which are not charged, and the retreat, course and program payment plans ($105.00)");
    expect(screen.getByTestId("unexplained-pauses")).toHaveTextContent("1 Stripe membership is paused with neither a hiatus nor a program recorded in the Hub ($47.00 a month listed).");

    const april = screen.getByRole("rowheader", { name: "April 2026" }).closest("tr") as HTMLElement;
    // On April 1: Ada, Bea and Cora (in the program) active, Dot on hiatus; Ada left.
    expect(within(april).getAllByRole("cell").map((c) => c.textContent)).toEqual(["3", "1", "0", "1", "0", "0", "0"]);
    const march = screen.getByRole("rowheader", { name: "March 2026" }).closest("tr") as HTMLElement;
    expect(within(march).getAllByRole("cell").map((c) => c.textContent)).toEqual(["3", "1", "0", "0", "0", "1", "0"]);
    expect(screen.getByRole("rowheader", { name: "May 2026 (to date)" })).toBeInTheDocument();

    // One left over the 12 complete months (May 2025 to April 2026).
    expect(screen.getByText(/1 member left from May 2025 to April 2026/)).toBeInTheDocument();
    expect(screen.getByText("April 2026: 1 left, 0 came back")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Ada E." })).toHaveAttribute("href", `/admin/members/${ADA}`);
  });
});
