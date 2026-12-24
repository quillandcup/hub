// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import type { ReactNode } from "react";
import { resetServerPageMocks } from "@/tests/helpers/server-page";
import { InMemoryDataset } from "@/lib/data/in-memory";
import { createInMemoryRepos } from "@/lib/data/repos";
import { MEMBERSHIP_PRODUCT_NAMES } from "@/lib/membership";
import { useFakeClock } from "@/tests/helpers/fake-clock";

vi.mock("@/lib/supabase/server", () => import("@/tests/helpers/server-page").then((m) => m.supabaseServerModule));
let repos = createInMemoryRepos();
vi.mock("@/lib/data/repos", async () => ({
  ...(await vi.importActual<typeof import("@/lib/data/repos")>("@/lib/data/repos")),
  createRepos: () => repos,
}));
vi.mock("@/lib/data/server", () => ({ getServiceRepos: () => repos }));

import { BillingIssuesCard, ReconciliationCardPlaceholder, SubscriptionMismatchCard, UnmatchedStripeCard } from "@/app/(admin)/admin/hygiene/ReconciliationCards";

const ADMIN = { roles: ["admin"] };
const COMMUNITY_MANAGER = { roles: ["community_manager"] };

const ADA = "mbr_AAAAAAAAAAA1";
const BEA = "mbr_AAAAAAAAAAA2";
const sub = (id: string, customer: string) => ({ stripe_subscription_id: id, stripe_customer_id: customer, status: "active", created_at_stripe: "2026-03-09T15:00:00Z", data: {} });
const invoice = (id: string, customer: string, createdAt: string) => ({
  stripe_invoice_id: id, stripe_customer_id: customer, stripe_product_id: "prod_m", status: "paid", amount_paid: 4700, amount_due: 4700, created_at_stripe: createdAt,
});
// Ada pays every month; Bea paid in March and missed April and May: two issues for one member, $94.00.
const billingData = (extra: Record<string, unknown> = {}) =>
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
    ...extra,
  } as never);

const renderCard = async (card: Promise<ReactNode>) => render(<>{await card}</>);
const cardLink = () => screen.getByRole("link");

beforeEach(() => {
  resetServerPageMocks();
});
afterEach(cleanup);

describe("Hiatus & Billing card", () => {
  useFakeClock(() => Date.parse("2026-05-20T16:00:00Z"));

  it("shows the open issues, the members and the money at stake, linking to the Billing tab", async () => {
    repos = createInMemoryRepos(billingData());
    await renderCard(BillingIssuesCard({ viewer: ADMIN }));
    expect(cardLink()).toHaveAttribute("href", "/admin/hygiene/reconciliation");
    expect(cardLink()).toHaveTextContent("Hiatus & Billing");
    expect(screen.getByText("2")).toBeInTheDocument();
    expect(screen.getByText("issues for 1 member, $94.00 at stake")).toBeInTheDocument();
    expect(screen.getByText("Review billing →")).toHaveClass("text-orange-600");
  });

  it("leaves acknowledged rows out, like the Billing tab", async () => {
    const ack = {
      id: "brak_AAAAAAAAAAA1", row_key: `${BEA}:membership:2026-04`, member_id: BEA, purchase_type: "membership", reason: "dismissed", note: null,
      status_at_ack: "missed", amount_cents_at_ack: 4700, acknowledged_by: null, acknowledged_at: "2026-05-18T16:00:00Z", revoked_by: null, revoked_at: null,
    };
    repos = createInMemoryRepos(billingData({ billingAcknowledgements: [ack] }));
    await renderCard(BillingIssuesCard({ viewer: ADMIN }));
    expect(screen.getByText("1")).toBeInTheDocument();
    expect(screen.getByText("issue for 1 member, $47.00 at stake")).toBeInTheDocument();
  });

  it("says how many of the issues are program members whose paused membership resumes at the wrong time", async () => {
    repos = createInMemoryRepos(
      billingData({
        members: [{ id: ADA, name: "Ada Example", email: "ada@example.test", status: "active", stripeCustomerId: "cus_ada" }],
        stripeSubscriptions: [{ ...sub("sub_a", "cus_ada"), created_at_stripe: "2026-01-09T15:00:00Z", data: { pause_collection: { behavior: "keep_as_draft", resumes_at: Date.parse("2026-08-10T16:00:00Z") / 1000 } } }],
        stripeInvoices: [invoice("in_a1", "cus_ada", "2026-01-09T15:00:00Z")],
        programs: [{ id: "prog_rw", name: "The Ready Writer", includes_membership: true }],
        programCohorts: [{ id: "coh_1", program_id: "prog_rw", name: "Spring", starts_at: "2026-02-01", expires_at: "2026-08-01" }],
        programEnrollments: [{ id: "enr_1", member_id: ADA, cohort_id: "coh_1", created_at: "2026-01-20T00:00:00Z" }],
      })
    );
    await renderCard(BillingIssuesCard({ viewer: ADMIN }));
    expect(screen.getByText("issue for 1 member, $14.10 at stake")).toBeInTheDocument();
    expect(screen.getByText("1 program member's paused membership resumes at the wrong time")).toBeInTheDocument();
  });

  it("says all is lined up when nothing needs a look", async () => {
    repos = createInMemoryRepos(
      billingData({ stripeInvoices: [invoice("in_a1", "cus_ada", "2026-03-09T15:00:00Z"), invoice("in_a2", "cus_ada", "2026-04-09T15:00:00Z"), invoice("in_a3", "cus_ada", "2026-05-09T15:00:00Z")], stripeSubscriptions: [sub("sub_a", "cus_ada")] })
    );
    await renderCard(BillingIssuesCard({ viewer: ADMIN }));
    expect(screen.getByText("0")).toBeInTheDocument();
    expect(screen.getByText("issues for 0 members, $0.00 at stake")).toBeInTheDocument();
    expect(screen.getByText("All lined up ✓")).toHaveClass("text-green-700");
    expect(screen.queryByText("Review billing →")).not.toBeInTheDocument();
  });

  it("says so when no invoices are imported", async () => {
    repos = createInMemoryRepos();
    await renderCard(BillingIssuesCard({ viewer: ADMIN }));
    expect(cardLink()).toHaveTextContent("No Stripe invoices are imported yet");
    expect(screen.queryByText("All lined up ✓")).not.toBeInTheDocument();
  });

  it("shows no figure, and reads no payment data, without the billing permission", async () => {
    repos = createInMemoryRepos(billingData());
    const read = vi.spyOn(repos.billing, "stripeSubscriptionRows");
    await renderCard(BillingIssuesCard({ viewer: COMMUNITY_MANAGER }));
    expect(cardLink()).toHaveAttribute("href", "/admin/hygiene/reconciliation");
    expect(cardLink()).toHaveTextContent("Charged during a hiatus, not billed after one");
    expect(screen.queryByText(/at stake/)).not.toBeInTheDocument();
    expect(read).not.toHaveBeenCalled();
  });

  it("still renders when the count fails", async () => {
    repos = createInMemoryRepos(billingData());
    vi.spyOn(repos.billingAcknowledgements, "active").mockRejectedValue(new Error("boom"));
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    await renderCard(BillingIssuesCard({ viewer: ADMIN }));
    expect(cardLink()).toHaveTextContent("Couldn't count the billing issues right now");
    expect(error).toHaveBeenCalled();
    error.mockRestore();
  });
});

describe("Subscription Reconciliation card", () => {
  const MEMBERS = [
    { id: ADA, name: "Ada Example", email: "ada@example.test" }, // active in Kajabi, nothing in Stripe: a mismatch
    { id: BEA, name: "Bea Example", email: "bea@example.test" }, // deactivated in Kajabi, nothing in Stripe: as expected
  ];
  const purchase = (id: string, customer: string, deactivatedAt: string | null) => ({ kajabi_purchase_id: id, kajabi_customer_id: customer, kajabi_offer_id: "off-1", deactivated_at: deactivatedAt, imported_at: "2026-10-01T00:00:00Z" });
  const data = (purchases: unknown[]) =>
    new InMemoryDataset({
      members: MEMBERS,
      kajabiOffers: [{ kajabi_offer_id: "off-1", name: MEMBERSHIP_PRODUCT_NAMES[0] }],
      kajabiCustomers: [{ kajabi_customer_id: "kc-ada", email: "ada@example.test" }, { kajabi_customer_id: "kc-bea", email: "bea@example.test" }],
      kajabiPurchases: purchases,
    } as never);

  it("shows the Discrepancies count the Subscriptions tab shows, linking to that tab", async () => {
    repos = createInMemoryRepos(data([purchase("p1", "kc-ada", null), purchase("p2", "kc-bea", "2026-09-01T00:00:00Z")]));
    await renderCard(SubscriptionMismatchCard({ viewer: ADMIN }));
    expect(cardLink()).toHaveAttribute("href", "/admin/hygiene/reconciliation/subscriptions");
    expect(screen.getByText("1")).toBeInTheDocument();
    expect(screen.getByText("members whose Kajabi access doesn't match Stripe")).toBeInTheDocument();
    expect(screen.getByText("Review mismatches →")).toHaveClass("text-orange-600");
  });

  it("says all is matched when nothing disagrees", async () => {
    repos = createInMemoryRepos(data([purchase("p2", "kc-bea", "2026-09-01T00:00:00Z")]));
    await renderCard(SubscriptionMismatchCard({ viewer: ADMIN }));
    expect(screen.getByText("0")).toBeInTheDocument();
    expect(screen.getByText("All matched ✓")).toHaveClass("text-green-700");
  });

  it("shows no figure, and runs no analysis, without the pipeline permission", async () => {
    repos = createInMemoryRepos(data([purchase("p1", "kc-ada", null)]));
    const offers = vi.spyOn(repos.billing, "kajabiOffersByName");
    await renderCard(SubscriptionMismatchCard({ viewer: COMMUNITY_MANAGER }));
    expect(cardLink()).toHaveTextContent("Kajabi access against the Stripe subscription");
    expect(screen.queryByText("Review mismatches →")).not.toBeInTheDocument();
    expect(offers).not.toHaveBeenCalled();
  });

  it("still renders when the analysis fails", async () => {
    repos = createInMemoryRepos(data([]));
    vi.spyOn(repos.billing, "kajabiOffersByName").mockRejectedValue(new Error("offers read failed"));
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    await renderCard(SubscriptionMismatchCard({ viewer: ADMIN }));
    expect(cardLink()).toHaveTextContent("Couldn't count the mismatches right now");
    error.mockRestore();
  });
});

describe("card placeholders", () => {
  it("show each card's title while its figure loads", () => {
    render(
      <>
        <ReconciliationCardPlaceholder which="billing" />
        <ReconciliationCardPlaceholder which="subscriptions" />
        <ReconciliationCardPlaceholder which="unmatched-stripe" />
      </>
    );
    const links = screen.getAllByRole("link");
    expect(links[0]).toHaveTextContent("Hiatus & Billing");
    expect(links[0]).toHaveAttribute("href", "/admin/hygiene/reconciliation");
    expect(links[1]).toHaveTextContent("Subscription Reconciliation");
    expect(links[1]).toHaveAttribute("href", "/admin/hygiene/reconciliation/subscriptions");
    expect(links[2]).toHaveTextContent("Unmatched Stripe Customers");
    expect(links[2]).toHaveAttribute("href", "/admin/hygiene/unmatched-stripe");
  });
});

describe("Unmatched Stripe Customers card", () => {
  const charge = (id: string, customer: string, amount: number) => ({
    stripe_charge_id: id, stripe_customer_id: customer, status: "succeeded", amount, amount_refunded: 0, created_at_stripe: "2026-04-01T16:00:00Z",
  });
  const data = (charges: unknown[]) =>
    new InMemoryDataset({
      members: [{ id: ADA, name: "Ada Example", email: "ada@example.test", status: "active", stripeCustomerId: "cus_ada" }],
      stripeCustomers: [
        { stripe_customer_id: "cus_ada", email: "ada@example.test" },
        { stripe_customer_id: "cus_x", email: "x@example.test" },
        { stripe_customer_id: "cus_y", email: "y@example.test" },
      ],
      stripeCharges: charges,
    } as never);

  it("counts the customers matching no member and what they paid, linking to the page", async () => {
    repos = createInMemoryRepos(data([charge("ch_a", "cus_ada", 4700), charge("ch_x", "cus_x", 2500), charge("ch_y", "cus_y", 10000)]));
    await renderCard(UnmatchedStripeCard());
    expect(cardLink()).toHaveAttribute("href", "/admin/hygiene/unmatched-stripe");
    expect(screen.getByText("2")).toBeInTheDocument();
    expect(screen.getByText("customers matching no member, $125.00 paid")).toBeInTheDocument();
    expect(screen.getByText("Map them to members →")).toHaveClass("text-orange-600");
  });

  it("is green when every payer is a member", async () => {
    repos = createInMemoryRepos(data([charge("ch_a", "cus_ada", 4700)]));
    await renderCard(UnmatchedStripeCard());
    expect(screen.getByText("0")).toBeInTheDocument();
    expect(screen.getByText("Every payer is a member ✓")).toHaveClass("text-green-700");
  });

  it("says so when the count fails", async () => {
    repos = createInMemoryRepos(data([]));
    vi.spyOn(repos.billing, "succeededStripePayments").mockRejectedValueOnce(new Error("down"));
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    await renderCard(UnmatchedStripeCard());
    expect(cardLink()).toHaveTextContent("Couldn't count the unmatched Stripe customers right now");
    error.mockRestore();
  });
});
