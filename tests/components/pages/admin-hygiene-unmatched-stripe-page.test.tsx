// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { expectRedirect, redirect, renderServerPage, resetServerPageMocks } from "@/tests/helpers/server-page";
import { InMemoryDataset } from "@/lib/data/in-memory";
import { createInMemoryRepos } from "@/lib/data/repos";
import type { UnmatchedStripeCustomer } from "@/lib/unmatched-stripe-customers";

vi.mock("next/navigation", () => import("@/tests/helpers/server-page").then((m) => m.nextNavigationModule));
const guard = vi.hoisted(() => vi.fn(async (_permission: string): Promise<unknown> => ({ id: "admin", email: "a@example.test", role: "admin", roles: ["admin"] })));
vi.mock("@/lib/admin-auth", () => ({ requirePermission: guard }));
let repos = createInMemoryRepos();
const getServiceRepos = vi.hoisted(() => vi.fn());
vi.mock("@/lib/data/server", () => ({ getServiceRepos }));
const mapStripeCustomerToMember = vi.hoisted(() => vi.fn(async (_customer: string, _member: string): Promise<{ error: string } | { success: true }> => ({ success: true })));
vi.mock("@/app/(admin)/admin/hygiene/unmatched-stripe/actions", () => ({ mapStripeCustomerToMember }));

import UnmatchedStripePage from "@/app/(admin)/admin/hygiene/unmatched-stripe/page";
import UnmatchedStripeTable from "@/app/(admin)/admin/hygiene/unmatched-stripe/UnmatchedStripeTable";

const ADA = "mbr_AAAAAAAAAAA1";
const BEA = "mbr_AAAAAAAAAAA2";

beforeEach(() => {
  resetServerPageMocks();
  guard.mockClear();
  mapStripeCustomerToMember.mockClear();
  getServiceRepos.mockReset();
  getServiceRepos.mockImplementation(() => repos);
});
afterEach(cleanup);

describe("Unmatched Stripe Customers page", () => {
  it("sends someone without the permission away before reading any payment data", async () => {
    guard.mockImplementationOnce(async () => redirect("/no-access"));
    await expectRedirect(UnmatchedStripePage, undefined, "/no-access");
    expect(guard).toHaveBeenCalledWith("data.hygiene.manage");
    expect(getServiceRepos).not.toHaveBeenCalled();
  });

  it("lists the customers who paid but match no member, with the total, what they paid and when (Eastern days)", async () => {
    repos = createInMemoryRepos(
      new InMemoryDataset({
        members: [
          { id: ADA, name: "Ada Example", email: "ada@example.test", status: "active", stripeCustomerId: "cus_ada" },
          { id: BEA, name: "Beatrice Example", displayName: "Bea Pen", email: "bea@example.test", status: "active" },
        ],
        stripeCustomers: [
          { stripe_customer_id: "cus_ada", email: "ada@example.test" },
          { stripe_customer_id: "cus_s", email: "bea@elsewhere.test", name: "Beatrice Exampel" },
        ],
        stripeCharges: [
          { stripe_charge_id: "ch_a", stripe_customer_id: "cus_ada", status: "succeeded", amount: 4700, amount_refunded: 0, created_at_stripe: "2026-01-01T16:00:00Z" },
          // 00:30 UTC on Feb 2 is still Feb 1 in the east.
          { stripe_charge_id: "ch_s1", stripe_customer_id: "cus_s", status: "succeeded", amount: 60000, amount_refunded: 10000, created_at_stripe: "2026-02-02T00:30:00Z" },
          { stripe_charge_id: "ch_s2", stripe_customer_id: "cus_s", status: "succeeded", amount: 4700, amount_refunded: 0, created_at_stripe: "2026-03-01T16:00:00Z" },
        ],
      } as never)
    );
    await renderServerPage(UnmatchedStripePage, undefined);
    expect(screen.getByRole("heading", { name: "Unmatched Stripe Customers" })).toBeInTheDocument();
    expect(screen.getByTestId("unmatched-stripe-total")).toHaveTextContent("1 · $547.00");
    const row = screen.getByText("Beatrice Exampel").closest("tr") as HTMLElement;
    expect(row).toHaveTextContent("bea@elsewhere.test");
    expect(row).toHaveTextContent("$547.00");
    expect(row).toHaveTextContent("2 payments");
    expect(row).toHaveTextContent("2/1/2026");
    expect(row).toHaveTextContent("3/1/2026");
    expect(within(row).getByRole("button", { name: "Bea Pen" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Revenue & Churn" })).toHaveAttribute("href", "/admin/insights/revenue");
  });

  it("says all is well when every payer is a member", async () => {
    repos = createInMemoryRepos(new InMemoryDataset({} as never));
    await renderServerPage(UnmatchedStripePage, undefined);
    expect(screen.getByTestId("unmatched-stripe-total")).toHaveTextContent("0 · $0.00");
    expect(screen.getByText("Every Stripe customer who paid matches a member.")).toBeInTheDocument();
  });
});

const customer = (over: Partial<UnmatchedStripeCustomer>): UnmatchedStripeCustomer => ({
  stripeCustomerId: "cus_s",
  email: "sam@elsewhere.test",
  name: "Sam Stranger",
  paidCents: 2500,
  payments: 1,
  firstPaidAt: "2026-01-01T16:00:00Z",
  lastPaidAt: "2026-01-01T16:00:00Z",
  bought: ["Example Retreat"],
  suggestions: [{ memberId: BEA, displayName: "Bea Pen", email: "bea@example.test" }],
  ...over,
});
const MEMBERS = [
  { id: ADA, name: "Ada Example", displayName: null, email: "ada@example.test" },
  { id: BEA, name: "Beatrice Example", displayName: "Bea Pen", email: "bea@example.test" },
];

describe("Unmatched Stripe table", () => {
  it("maps a row to a suggested member, then takes it off the list", async () => {
    render(<UnmatchedStripeTable rows={[customer({}), customer({ stripeCustomerId: "cus_t", name: "Tia Trial", payments: 0, paidCents: 0, firstPaidAt: null, lastPaidAt: null, bought: [], suggestions: [] })]} members={MEMBERS} />);
    expect(screen.getByText("Tia Trial").closest("tr")).toHaveTextContent("subscription, no payment yet");
    const row = screen.getByText("Sam Stranger").closest("tr") as HTMLElement;
    expect(row).toHaveTextContent("Example Retreat");
    fireEvent.click(within(row).getByRole("button", { name: "Bea Pen" }));
    fireEvent.click(within(row).getByRole("button", { name: "Map to Bea Pen" }));
    await waitFor(() => expect(screen.queryByText("Sam Stranger")).not.toBeInTheDocument());
    expect(mapStripeCustomerToMember).toHaveBeenCalledWith("cus_s", BEA);
    expect(screen.getByText("Tia Trial")).toBeInTheDocument();
  });

  it("shows why a mapping was refused and keeps the row", async () => {
    mapStripeCustomerToMember.mockResolvedValueOnce({ error: "This email is already an alias of another member." });
    render(<UnmatchedStripeTable rows={[customer({})]} members={MEMBERS} />);
    fireEvent.click(screen.getByRole("button", { name: "Bea Pen" }));
    fireEvent.click(screen.getByRole("button", { name: "Map to Bea Pen" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("already an alias of another member");
    expect(screen.getByText("Sam Stranger")).toBeInTheDocument();
  });

  it("can't map a customer with no email, and says why", () => {
    render(<UnmatchedStripeTable rows={[customer({ email: null, name: null })]} members={MEMBERS} />);
    expect(screen.getByText("No name in Stripe")).toBeInTheDocument();
    expect(screen.getByText("No email in Stripe")).toBeInTheDocument();
    expect(screen.getByText(/Add an email to the customer in Stripe first/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Bea Pen" })).not.toBeInTheDocument();
  });

  it("sorts by what was paid, most first, and by name", () => {
    render(<UnmatchedStripeTable rows={[customer({ stripeCustomerId: "a", name: "Zed Low", paidCents: 100 }), customer({ stripeCustomerId: "b", name: "Amy High", paidCents: 9000 })]} members={MEMBERS} />);
    const names = () => screen.getAllByRole("row").slice(1).map((r) => within(r).getAllByRole("cell")[0].textContent);
    expect(names()[0]).toContain("Amy High");
    fireEvent.click(screen.getByRole("button", { name: /Stripe customer/ }));
    expect(names()[0]).toContain("Amy High");
    fireEvent.click(screen.getByRole("button", { name: /Stripe customer/ }));
    expect(names()[0]).toContain("Zed Low");
  });
});
