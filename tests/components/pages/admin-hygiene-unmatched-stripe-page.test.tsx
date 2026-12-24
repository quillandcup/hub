// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { expectRedirect, redirect, renderServerPage, resetServerPageMocks } from "@/tests/helpers/server-page";
import { InMemoryDataset } from "@/lib/data/in-memory";
import { createInMemoryRepos } from "@/lib/data/repos";
import type { HandledStripeCustomer, UnmatchedStripeCustomer } from "@/lib/unmatched-stripe-customers";

vi.mock("next/navigation", () => import("@/tests/helpers/server-page").then((m) => m.nextNavigationModule));
const guard = vi.hoisted(() => vi.fn(async (_permission: string): Promise<unknown> => ({ id: "admin", email: "a@example.test", role: "admin", roles: ["admin"] })));
vi.mock("@/lib/admin-auth", () => ({ requirePermission: guard }));
let repos = createInMemoryRepos();
const getServiceRepos = vi.hoisted(() => vi.fn());
vi.mock("@/lib/data/server", () => ({ getServiceRepos }));
const mapStripeCustomerToMember = vi.hoisted(() => vi.fn(async (_customer: string, _member: string): Promise<{ error: string } | { success: true }> => ({ success: true })));
const markStripeCustomerNotMember = vi.hoisted(() => vi.fn(async (_input: unknown): Promise<{ error: string } | { success: true }> => ({ success: true })));
const undoStripeCustomerDecision = vi.hoisted(() => vi.fn(async (_customer: string): Promise<{ error: string } | { success: true }> => ({ success: true })));
vi.mock("@/app/(admin)/admin/hygiene/unmatched-stripe/actions", () => ({ mapStripeCustomerToMember, markStripeCustomerNotMember, undoStripeCustomerDecision }));

import UnmatchedStripePage from "@/app/(admin)/admin/hygiene/unmatched-stripe/page";
import UnmatchedStripeTable from "@/app/(admin)/admin/hygiene/unmatched-stripe/UnmatchedStripeTable";

const ADA = "mbr_AAAAAAAAAAA1";
const BEA = "mbr_AAAAAAAAAAA2";

beforeEach(() => {
  resetServerPageMocks();
  guard.mockClear();
  mapStripeCustomerToMember.mockClear();
  markStripeCustomerNotMember.mockClear();
  undoStripeCustomerDecision.mockClear();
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

  it("shows the total at zero and the customers staff set aside under Handled customers", async () => {
    repos = createInMemoryRepos(
      new InMemoryDataset({
        stripeCustomers: [{ stripe_customer_id: "cus_TEST_gone", email: null }],
        stripeSubscriptions: [{ stripe_subscription_id: "sub_1", stripe_customer_id: "cus_TEST_gone", status: "canceled" }],
        stripeCustomerDecisions: [
          { id: "scdc_AAAAAAAAAAA1", stripe_customer_id: "cus_TEST_gone", kind: "not_member", member_id: null, reason: "deleted_no_activity", note: null, decided_by: null, decided_at: "2026-03-05T15:00:00Z" },
        ],
      } as never)
    );
    await renderServerPage(UnmatchedStripePage, undefined);
    expect(screen.getByTestId("unmatched-stripe-total")).toHaveTextContent("0 · $0.00");
    expect(screen.getByTestId("handled-customers")).toHaveTextContent("Handled customers (1)");
    expect(screen.getByText("cus_TEST_gone").closest("tr")).toHaveTextContent("Not a member: Deleted in Stripe, no activity");
  });

  it("says all is well when every payer is a member", async () => {
    repos = createInMemoryRepos(new InMemoryDataset({} as never));
    await renderServerPage(UnmatchedStripePage, undefined);
    expect(screen.getByTestId("unmatched-stripe-total")).toHaveTextContent("0 · $0.00");
    expect(screen.getByText("Every Stripe customer who paid matches a member or was set aside.")).toBeInTheDocument();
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
  activity: "1 payment totalling $25.00",
  ...over,
});
const MEMBERS = [
  { id: ADA, name: "Ada Example", displayName: null, email: "ada@example.test" },
  { id: BEA, name: "Beatrice Example", displayName: "Bea Pen", email: "bea@example.test" },
];

describe("Unmatched Stripe table", () => {
  it("maps a row to a suggested member, then takes it off the list", async () => {
    render(<UnmatchedStripeTable rows={[customer({}), customer({ stripeCustomerId: "cus_t", name: "Tia Trial", payments: 0, paidCents: 0, firstPaidAt: null, lastPaidAt: null, bought: [], suggestions: [], activity: "Subscription only, nothing ever charged" })]} members={MEMBERS} />);
    expect(screen.getByText("Tia Trial").closest("tr")).toHaveTextContent("Subscription only, nothing ever charged");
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

  it("says what a customer with no email is, and maps it to a member all the same", async () => {
    render(<UnmatchedStripeTable rows={[customer({ email: null, name: null, payments: 0, paidCents: 0, activity: "No payments and no payment attempts" })]} members={MEMBERS} />);
    expect(screen.getByText("No name in Stripe")).toBeInTheDocument();
    expect(screen.getByText("No email in Stripe (deleted customer)")).toBeInTheDocument();
    expect(screen.getByTestId("customer-activity")).toHaveTextContent("No payments and no payment attempts");
    expect(screen.getByText(/links the Stripe customer itself to the member/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Bea Pen" }));
    fireEvent.click(screen.getByRole("button", { name: "Map to Bea Pen" }));
    await waitFor(() => expect(mapStripeCustomerToMember).toHaveBeenCalledWith("cus_s", BEA));
    await waitFor(() => expect(screen.queryByText("No name in Stripe")).not.toBeInTheDocument());
  });

  it("sets a customer aside as not a member, with a reason and a note, then takes it off the list", async () => {
    render(<UnmatchedStripeTable rows={[customer({}), customer({ stripeCustomerId: "cus_t", name: "Tia Trial" })]} members={MEMBERS} />);
    fireEvent.click(within(screen.getByText("Sam Stranger").closest("tr") as HTMLElement).getByRole("button", { name: "Not a member" }));
    expect(screen.getByRole("heading", { name: "Mark as not a member?" })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Why is it not a member?"), { target: { value: "test" } });
    fireEvent.change(screen.getByLabelText("Note"), { target: { value: "A checkout trial" } });
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Not a member" }));
    await waitFor(() => expect(screen.queryByText("Sam Stranger")).not.toBeInTheDocument());
    expect(markStripeCustomerNotMember).toHaveBeenCalledWith({ stripeCustomerId: "cus_s", reason: "test", note: "A checkout trial" });
    expect(screen.getByText("Tia Trial")).toBeInTheDocument();
  });

  it("keeps the dialog open with the reason when it was refused, and can be cancelled", async () => {
    markStripeCustomerNotMember.mockResolvedValueOnce({ error: "Say in the note why this customer is not a member." });
    render(<UnmatchedStripeTable rows={[customer({})]} members={MEMBERS} />);
    fireEvent.click(screen.getByRole("button", { name: "Not a member" }));
    fireEvent.change(screen.getByLabelText("Why is it not a member?"), { target: { value: "other" } });
    expect(screen.getByPlaceholderText(/A note is needed/)).toBeInTheDocument();
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Not a member" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Say in the note");
    expect(screen.getByText("Sam Stranger")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("starts the reason as 'deleted, no activity' for a customer that never paid", () => {
    render(<UnmatchedStripeTable rows={[customer({ payments: 0, paidCents: 0 })]} members={MEMBERS} />);
    fireEvent.click(screen.getByRole("button", { name: "Not a member" }));
    expect(screen.getByLabelText("Why is it not a member?")).toHaveValue("deleted_no_activity");
  });

  it("lists the handled customers collapsed, with who, when and why, and undoes one", async () => {
    const handled: HandledStripeCustomer[] = [
      { stripeCustomerId: "cus_h1", email: null, name: null, activity: "No payments and no payment attempts", kind: "not_member", memberId: null, memberName: null, reason: "deleted_no_activity", note: "Never used", decidedBy: "admin@example.test", decidedAt: "2026-03-05T15:00:00Z" },
      { stripeCustomerId: "cus_h2", email: null, name: null, activity: "2 payments totalling $140.00", kind: "member", memberId: BEA, memberName: "Bea Pen", reason: null, note: null, decidedBy: null, decidedAt: "2026-03-06T15:00:00Z" },
    ];
    render(<UnmatchedStripeTable rows={[customer({})]} members={MEMBERS} handled={handled} />);
    const section = screen.getByTestId("handled-customers");
    expect(section).not.toHaveAttribute("open");
    expect(section).toHaveTextContent("Handled customers (2)");
    const first = screen.getByText("cus_h1").closest("tr") as HTMLElement;
    expect(first).toHaveTextContent("Not a member: Deleted in Stripe, no activity");
    expect(first).toHaveTextContent("Never used");
    expect(first).toHaveTextContent("admin@example.test");
    expect(first).toHaveTextContent("3/5/2026");
    expect(screen.getByText("cus_h2").closest("tr")).toHaveTextContent("Linked to Bea Pen");
    expect(screen.getByText("cus_h2").closest("tr")).toHaveTextContent("Staff");

    fireEvent.click(within(first).getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(screen.queryByText("cus_h1")).not.toBeInTheDocument());
    expect(undoStripeCustomerDecision).toHaveBeenCalledWith("cus_h1");
    expect(section).toHaveTextContent("Handled customers (1)");
  });

  it("shows why an undo was refused and keeps the row", async () => {
    undoStripeCustomerDecision.mockResolvedValueOnce({ error: "That customer has no decision to undo." });
    const handled: HandledStripeCustomer[] = [
      { stripeCustomerId: "cus_h1", email: "x@elsewhere.test", name: "Xi Example", activity: "1 payment totalling $25.00", kind: "not_member", memberId: null, memberName: null, reason: "test", note: null, decidedBy: null, decidedAt: "2026-03-05T15:00:00Z" },
    ];
    render(<UnmatchedStripeTable rows={[]} members={MEMBERS} handled={handled} />);
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("no decision to undo");
    expect(screen.getByText("cus_h1")).toBeInTheDocument();
  });

  it("says all is well, and still shows what was handled, when nothing is left to decide", () => {
    const handled: HandledStripeCustomer[] = [
      { stripeCustomerId: "cus_h1", email: null, name: null, activity: "No payments and no payment attempts", kind: "not_member", memberId: null, memberName: null, reason: "other", note: null, decidedBy: null, decidedAt: "2026-03-05T15:00:00Z" },
    ];
    render(<UnmatchedStripeTable rows={[]} members={MEMBERS} handled={handled} />);
    expect(screen.getByText(/Every Stripe customer who paid matches a member or was set aside/)).toBeInTheDocument();
    expect(screen.getByTestId("handled-customers")).toHaveTextContent("Handled customers (1)");
    expect(screen.getByText("cus_h1").closest("tr")).toHaveTextContent("Not a member: Something else");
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
