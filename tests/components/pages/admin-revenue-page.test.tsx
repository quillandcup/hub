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
          // Made by Kajabi (its metadata): not a membership paid directly in Stripe.
          sub("sub_eve", "cus_eve", { pause_collection: { behavior: "void" }, data: { ...item("prod_m", 4700), metadata: { kjb_offer_id: "off_m" } } }),
          sub("sub_plan", "cus_bea", { data: item("prod_retreat", 10500) }),
        ],
      } as never)
    );
    await renderServerPage(RevenuePage, undefined);

    // Every member the Hub counts, accounted for: Bea pays, Cora is in the program, Eve is unexplained, Dot is on hiatus. Each number links to its group.
    const sentence = screen.getByTestId("member-breakdown");
    expect(sentence).toHaveTextContent("4 members = 3 active (1 paying + 1 through a program + 1 unexplained) + 1 on hiatus");
    expect(within(sentence).getByRole("link", { name: "1 paying" })).toHaveAttribute("href", "/admin/hygiene/reconciliation/members/paying");
    expect(within(sentence).getByRole("link", { name: "1 unexplained" })).toHaveAttribute("href", "/admin/hygiene/reconciliation/members/unexplained");
    expect(within(sentence).getByRole("link", { name: "1 on hiatus" })).toHaveAttribute("href", "/admin/hygiene/reconciliation/members/hiatus");
    expect(within(sentence).getByRole("link", { name: "4 members" })).toHaveAttribute("href", "/admin/hygiene/reconciliation/members");
    const card = (label: string) => screen.getByText(label).parentElement as HTMLElement;
    expect(card("Paying for the membership")).toHaveTextContent("1Paying for the membership$47.00 a month");
    expect(card("Membership paused for a hiatus")).toHaveTextContent("1Membership paused for a hiatus$47.00 a month listed, not collected");
    expect(card("Membership included in a program")).toHaveTextContent("1Membership included in a program1 Stripe membership paused meanwhile");
    expect(card("Payment plans running")).toHaveTextContent("1Payment plans running$105.00 a month in instalments that end");
    expect(card("What Stripe shows as MRR")).toHaveTextContent("$293.00What Stripe shows as MRR5 active subscriptions");
    expect(screen.getByTestId("stripe-difference")).toHaveTextContent("paused memberships ($141.00: on hiatus, covered by a program, or comped), which are not charged, and the retreat, course and program payment plans ($105.00)");
    // Eve's pause has no reason in the Hub: a count and a link to the billing reconciliation, which lists who; never her name here.
    expect(screen.getByTestId("unexplained-pauses")).toHaveTextContent("The membership figures above leave out 1 paused membership ($47.00 a month listed) with no hiatus, program or comp recorded.");
    expect(within(screen.getByTestId("unexplained-pauses")).getByRole("link", { name: "See who in the billing reconciliation →" })).toHaveAttribute("href", "/admin/hygiene/reconciliation");
    expect(screen.queryByText(/Eve Example/)).not.toBeInTheDocument();
    // A plan made in Stripe with no end and no Kajabi offer: counted, but nothing known still to come. No plan or person is named here.
    const plans = within(screen.getByTestId("payment-plans"));
    expect(screen.getByTestId("payment-plans")).toHaveTextContent("1 payment plan running, $105.00 a month, with $0.00 still to come (not counting 1 plan with no known number of instalments).");
    // No invoice since it started in January 2025: every monthly billing day to May 9, 2026 is owed by the calendar.
    expect(screen.getByTestId("payment-plans-standing")).toHaveTextContent("1 plan is behind: 17 payments, $1,785.00 owed.");
    expect(within(plans.getByRole("rowheader", { name: "Not set in Stripe or Kajabi" }).closest("tr") as HTMLElement).getAllByRole("cell").map((c) => c.textContent)).toEqual(["1", "$105.00", "—"]);
    expect(plans.getByRole("link", { name: "See each plan →" })).toHaveAttribute("href", "/admin/hygiene/reconciliation/payment-plans");
    expect(screen.queryByText(/3 Month Payment Plan for Example Retreat/)).not.toBeInTheDocument();

    const monthByMonth = within(screen.getByRole("region", { name: "Month by month" }));
    const april = monthByMonth.getByRole("rowheader", { name: "April 2026" }).closest("tr") as HTMLElement;
    // On April 1: Ada, Bea and Cora (in the program) active, Dot on hiatus; Ada left.
    expect(within(april).getAllByRole("cell").map((c) => c.textContent)).toEqual(["3", "1", "0", "1", "0", "0", "0"]);
    const march = monthByMonth.getByRole("rowheader", { name: "March 2026" }).closest("tr") as HTMLElement;
    expect(within(march).getAllByRole("cell").map((c) => c.textContent)).toEqual(["3", "1", "0", "0", "0", "1", "0"]);
    expect(monthByMonth.getByRole("rowheader", { name: "May 2026 (to date)" })).toBeInTheDocument();

    // One left over the 12 complete months (May 2025 to April 2026), of the four active on May 1, 2025.
    expect(screen.getByTestId("member-gross")).toHaveTextContent("25.0%1 member left, of 4 active on May 1, 2025");
    expect(screen.getByTestId("trailing-churn").parentElement).toHaveTextContent("26.1%, 1 member who left out of 3.8 active on an average month");
    expect(screen.getByText("April 2026: 1 left, 0 came back")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Ada E." })).toHaveAttribute("href", `/admin/members/${ADA}`);
  });

  it("shows gross and net churn in members and dollars, names nobody for a pause, and sums payment plans by the month they end", async () => {
    const EVE = "mbr_AAAAAAAAAAA5";
    // Monthly membership charges on the 9th, each through an invoice of the subscription.
    const monthly = (subscription: string, customer: string, from: string, count: number) =>
      Array.from({ length: count }, (_, i) => {
        const d = new Date(from);
        const at = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + i, d.getUTCDate(), 15)).toISOString();
        return { invoice: { stripe_invoice_id: `in_${subscription}_${i}`, stripe_customer_id: customer, stripe_subscription_id: subscription, status: "paid", created_at_stripe: at }, charge: { stripe_charge_id: `ch_${subscription}_${i}`, stripe_customer_id: customer, stripe_invoice_id: `in_${subscription}_${i}`, status: "succeeded", amount: 4700, amount_refunded: 0, created_at_stripe: at, data: {} } };
      });
    const plan = (i: number, at: string) => ({
      invoice: { stripe_invoice_id: `in_plan_${i}`, stripe_customer_id: "cus_ada", stripe_subscription_id: "sub_plan", status: "paid", created_at_stripe: at },
      charge: { stripe_charge_id: `ch_plan_${i}`, stripe_customer_id: "cus_ada", stripe_invoice_id: `in_plan_${i}`, status: "succeeded", amount: 10500, amount_refunded: 0, created_at_stripe: at, data: {} },
    });
    const billed = [...monthly("sub_ada", "cus_ada", "2025-01-09T15:00:00Z", 17), ...monthly("sub_bea", "cus_bea", "2025-01-09T15:00:00Z", 13), ...monthly("sub_cora", "cus_cora", "2025-01-09T15:00:00Z", 12), plan(1, "2026-03-10T15:00:00Z"), plan(2, "2026-04-10T15:00:00Z")];
    repos = createInMemoryRepos(
      new InMemoryDataset({
        members: [
          member(ADA, "Ada Example", "ada@example.test", { stripeCustomerId: "cus_ada" }),
          member(BEA, "Bea Example", "bea@example.test", { stripeCustomerId: "cus_bea", status: "cancelled" }),
          member(CORA, "Cora Example", "cora@example.test", { stripeCustomerId: "cus_cora" }),
          member(DOT, "Dot Example", "dot@example.test", { stripeCustomerId: "cus_dot" }),
          member(EVE, "Eve Example", "eve@example.test", { stripeCustomerId: "cus_eve" }),
        ],
        kajabiCustomers: [
          { kajabi_customer_id: "kc_ada", email: "ada@example.test" },
          { kajabi_customer_id: "kc_bea", email: "bea@example.test" },
          { kajabi_customer_id: "kc_cora", email: "cora@example.test" },
        ],
        kajabiOffers: [
          { kajabi_offer_id: "off_m", name: "Quill & Cup Membership", data: { attributes: { subscription: true } } },
          { kajabi_offer_id: "off_rw", name: "Example Ready Writer Offer", data: { attributes: { subscription: false } } },
          { kajabi_offer_id: "off_plan", name: "Example Retreat Offer", data: { attributes: { subscription: false, price_description: "4 monthly payments of $105.00 USD" } } },
        ],
        kajabiPurchases: [
          purchase("p_ada", "kc_ada", "2025-01-09T15:00:00Z", null),
          purchase("p_bea", "kc_bea", "2025-01-09T15:00:00Z", "2026-02-09T15:00:00Z"),
          purchase("p_cora", "kc_cora", "2025-01-09T15:00:00Z", null),
        ],
        // Dot had a hiatus once, long ago.
        memberHiatuses: [{ id: "h_dot", member_id: DOT, start_date: "2024-07-01", end_date: "2024-10-01" }],
        programs: [{ id: "prog_rw", name: "The Ready Writer", includes_membership: true, kajabi_offer_names: ["Example Ready Writer Offer"] }],
        programCohorts: [{ id: "coh_1", program_id: "prog_rw", name: "Spring", starts_at: "2026-02-01", expires_at: "2026-08-01" }],
        programEnrollments: [{ id: "enr_1", member_id: CORA, cohort_id: "coh_1", created_at: "2026-01-20T00:00:00Z" }],
        // An old Complimentary mark is only a dismissal now: it no longer explains Eve's pause (sponsored access, a hiatus or a program does).
        billingAcknowledgements: [
          { id: "ack_1", row_key: "eve:membership", member_id: EVE, purchase_type: "membership", reason: "dismissed", note: null, status_at_ack: "paused", amount_cents_at_ack: null, acknowledged_by: null, acknowledged_at: "2026-05-01T00:00:00Z", revoked_at: null, revoked_by: null },
        ],
        stripeProducts: [
          { stripe_product_id: "prod_m", name: "Quill & Cup Membership" },
          { stripe_product_id: "prod_retreat", name: "Example Retreat Payment Plan" },
        ],
        stripeSubscriptions: [
          sub("sub_ada", "cus_ada"),
          sub("sub_bea", "cus_bea", { status: "canceled" }),
          sub("sub_cora", "cus_cora", { pause_collection: { behavior: "keep_as_draft" } }),
          sub("sub_dot", "cus_dot", { pause_collection: { behavior: "void" } }),
          sub("sub_eve", "cus_eve", { pause_collection: { behavior: "void" } }),
          sub("sub_plan", "cus_ada", { data: { ...item("prod_retreat", 10500), start_date: Date.parse("2026-03-10T15:00:00Z") / 1000, metadata: { kjb_offer_id: "off_plan" } } }),
          // Cora bought the same retreat plan the same day: two plans, no names.
          sub("sub_plan_cora", "cus_cora", { data: { ...item("prod_retreat", 10500), start_date: Date.parse("2026-03-10T18:00:00Z") / 1000, metadata: { kjb_offer_id: "off_plan" } } }),
        ],
        stripeInvoices: billed.map((b) => b.invoice),
        stripeCharges: [
          ...billed.map((b) => b.charge),
          // Cora paid The Ready Writer in full: $1,200 over its six months is $200 a month.
          { stripe_charge_id: "ch_rw", stripe_customer_id: "cus_cora", stripe_invoice_id: null, status: "succeeded", amount: 120000, amount_refunded: 0, created_at_stripe: "2026-01-20T15:00:00Z", data: { metadata: { kjb_offer_id: "off_rw" } } },
        ],
      } as never)
    );
    await renderServerPage(RevenuePage, undefined);

    // Members, May 2025 to April 2026: Ada, Bea and Cora active on May 1, 2025; Bea left in February; nobody came back.
    expect(screen.getByTestId("member-gross")).toHaveTextContent("33.3%1 member left, of 3 active on May 1, 2025");
    expect(screen.getByTestId("member-net")).toHaveTextContent("33.3%1 left, less 0 who came back");
    // Dollars: $141 a month on May 1, 2025; Bea's $47 lost; Cora's upgrade from $47 to $200 is $153 expansion.
    expect(screen.getByTestId("dollar-gross")).toHaveTextContent("33.3%$47.00 lost and $0.00 contraction a month, of $141.00 a month on May 1, 2025");
    expect(screen.getByTestId("dollar-net")).toHaveTextContent("−75.2%Less $153.00 expansion and $0.00 reactivation a month");
    expect(screen.getByTestId("dollar-net-negative")).toHaveTextContent("Net dollar churn is below zero");
    expect(screen.queryByTestId("member-net-negative")).not.toBeInTheDocument();
    expect(screen.getByTestId("churn-growth")).toHaveTextContent("0 members joined, bringing $0.00 a month. Members were worth $247.00 a month on May 1, 2026.");

    const months = within(screen.getByTestId("churn-months"));
    const cells = (label: string) => within(months.getByRole("rowheader", { name: label }).closest("tr") as HTMLElement).getAllByRole("cell").map((c) => c.textContent);
    expect(cells("January 2026")).toEqual(["3", "0", "0", "0.0%", "0.0%", "$141.00", "$0.00", "$153.00", "$0.00", "$0.00", "$0.00", "$294.00", "0.0%", "−108.5%"]);
    expect(cells("February 2026")).toEqual(["3", "1", "0", "33.3%", "33.3%", "$294.00", "$0.00", "$0.00", "$0.00", "$47.00", "$0.00", "$247.00", "16.0%", "16.0%"]);
    expect(cells("Last 12 months")).toEqual(["3", "1", "0", "33.3%", "33.3%", "$141.00", "$0.00", "$153.00", "$0.00", "$47.00", "$0.00", "$247.00", "33.3%", "−75.2%"]);

    // Eve's old Complimentary mark explains nothing now, so her pause is unexplained like Dot's: both counted, and listed on the billing reconciliation, not here.
    expect(screen.getByTestId("stripe-difference")).toHaveTextContent("paused memberships ($141.00: on hiatus, covered by a program, or comped)");
    expect(screen.getByTestId("unexplained-pauses")).toHaveTextContent("leave out 2 paused memberships ($94.00 a month listed)");
    expect(screen.queryByText(/Dot Example/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Eve Example/)).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Dot Example|Eve Example/ })).not.toBeInTheDocument();

    // The retreat plan, held by two people: $210 a month; two and none of four instalments paid, so six ($630) still to come, the last in June.
    const plans = within(screen.getByTestId("payment-plans"));
    expect(screen.getByTestId("payment-plans")).toHaveTextContent("2 payment plans running, $210.00 a month, with $630.00 still to come.");
    // The same calculation as the Payment plans tab: Ada's May instalment has no invoice (1), Cora has paid none of March to May (3).
    expect(screen.getByTestId("payment-plans-standing")).toHaveTextContent("2 plans are behind: 4 payments, $420.00 owed.");
    expect(plans.getAllByRole("rowheader")).toHaveLength(1);
    expect(within(plans.getByRole("rowheader", { name: "June 2026" }).closest("tr") as HTMLElement).getAllByRole("cell").map((c) => c.textContent)).toEqual(["2", "$210.00", "$630.00"]);
    expect(screen.queryByText(/Example Retreat Payment Plan/)).not.toBeInTheDocument();
  });

  it("shows net revenue retention, lifetime value and whether payments are all in Stripe, from what members paid", async () => {
    const charge = (id: string, customer: string, at: string, amount: number, extra: Record<string, unknown> = {}) => ({
      stripe_charge_id: id,
      stripe_customer_id: customer,
      status: "succeeded",
      amount,
      amount_refunded: 0,
      created_at_stripe: at,
      data: {},
      ...extra,
    });
    repos = createInMemoryRepos(
      new InMemoryDataset({
        members: [
          member(ADA, "Ada Example", "ada@example.test", { stripeCustomerId: "cus_ada" }),
          member(BEA, "Bea Example", "bea@example.test"),
        ],
        kajabiCustomers: [
          { kajabi_customer_id: "kc_ada", email: "ada@example.test" },
          { kajabi_customer_id: "kc_bea", email: "bea@example.test" },
        ],
        kajabiOffers: [
          { kajabi_offer_id: "off_m", name: "Quill & Cup Membership", data: { attributes: { subscription: true } } },
          { kajabi_offer_id: "off_retreat", name: "Example Retreat", data: { attributes: { subscription: false } } },
        ],
        kajabiPurchases: [
          purchase("p_ada", "kc_ada", "2024-03-09T15:00:00Z", null),
          purchase("p_bea", "kc_bea", "2024-03-09T15:00:00Z", null),
          { kajabi_purchase_id: "p_retreat", kajabi_customer_id: "kc_bea", kajabi_offer_id: "off_retreat", status: "active", amount_in_cents: 60000, created_at_kajabi: "2026-02-01T15:00:00Z", data: { attributes: { payment_type: "single" } } },
          { kajabi_purchase_id: "p_cash", kajabi_customer_id: "kc_ada", kajabi_offer_id: "off_retreat", status: "active", amount_in_cents: 60000, created_at_kajabi: "2026-03-20T15:00:00Z", data: { attributes: { payment_type: "single" } } },
        ],
        stripeCustomers: [
          { stripe_customer_id: "cus_ada", email: "ada@example.test" },
          // Bea's retreat went through a second Stripe customer under her own email: matched by email.
          { stripe_customer_id: "cus_bea_retreat", email: "bea@example.test" },
          { stripe_customer_id: "cus_stranger", email: "stranger@example.test" },
        ],
        stripeCharges: [
          charge("ch_a1", "cus_ada", "2024-06-15T16:00:00Z", 4700),
          charge("ch_a2", "cus_ada", "2025-06-15T16:00:00Z", 4700),
          charge("ch_b1", "cus_bea_retreat", "2026-02-01T15:00:10Z", 60000, { amount_refunded: 10000, data: { metadata: { kjb_offer_id: "off_retreat" } } }),
          charge("ch_x", "cus_stranger", "2026-01-01T16:00:00Z", 2500),
          charge("ch_failed", "cus_ada", "2026-01-01T16:00:00Z", 4700, { status: "failed" }),
        ],
      } as never)
    );
    await renderServerPage(RevenuePage, undefined);

    // Both were members on May 1, 2025: $47 the year before, $547 ($47 + $600 - $100 refunded) since.
    expect(screen.getByTestId("nrr")).toHaveTextContent("1163.8%");
    expect(screen.getByTestId("nrr")).toHaveTextContent("The 2 members on May 2025 1 paid $547.00 in the 12 months since, against $47.00 in the 12 before.");
    const row2024 = screen.getByRole("rowheader", { name: "2024" }).closest("tr") as HTMLElement;
    expect(within(row2024).getAllByRole("cell").map((c) => c.textContent)).toEqual(["2", "2", "$297.00"]);
    // Nobody left, so there is no estimate.
    expect(screen.getByTestId("ltv-estimate")).toHaveTextContent("—");
    expect(screen.getByTestId("payment-coverage")).toHaveTextContent(
      "$594.00 of payments are matched to a member; $25.00 from 1 Stripe customer matches no member and is left out. 1 of 2 priced Kajabi one-time purchases in the last two years have no Stripe payment"
    );
    expect(screen.getByRole("link", { name: "Map the unmatched customers to members →" })).toHaveAttribute("href", "/admin/hygiene/unmatched-stripe");

    // Cash collected per Eastern month: every payment that went through, matched or not, less refunds; the failed one is not cash.
    const cash = within(screen.getByTestId("cash-by-month"));
    const collected = (label: string) => within(cash.getByRole("rowheader", { name: label }).closest("tr") as HTMLElement).getByRole("cell").textContent;
    expect(cash.getAllByRole("rowheader")).toHaveLength(13);
    expect(collected("May 2026 (to date)")).toBe("$0.00");
    expect(collected("February 2026")).toBe("$500.00");
    expect(collected("January 2026")).toBe("$25.00");
    expect(collected("June 2025")).toBe("$47.00");
  });

  it("labels each figure by its basis, spreads a program plan's full price with missed instalments, and counts plans of unknown length", async () => {
    const invoiceAndCharge = (sub: string, customer: string, i: number, at: string, amount: number) => ({
      invoice: { stripe_invoice_id: `in_${sub}_${i}`, stripe_customer_id: customer, stripe_subscription_id: sub, status: "paid", created_at_stripe: at },
      charge: { stripe_charge_id: `ch_${sub}_${i}`, stripe_customer_id: customer, stripe_invoice_id: `in_${sub}_${i}`, status: "succeeded", amount, amount_refunded: 0, created_at_stripe: at, data: {} },
    });
    // Ada pays The Ready Writer by a six-payment plan and has paid only the first; Bea's plan says neither its length nor its end.
    const billed = [invoiceAndCharge("sub_rw_ada", "cus_ada", 1, "2026-01-20T15:00:00Z", 20000), invoiceAndCharge("sub_rw_bea", "cus_bea", 1, "2026-01-20T15:00:00Z", 20000)];
    const rwPlan = (id: string, customer: string, offer: string) => sub(id, customer, { data: { ...item("prod_rw", 20000), metadata: { kjb_offer_id: offer } } });
    repos = createInMemoryRepos(
      new InMemoryDataset({
        members: [member(ADA, "Ada Example", "ada@example.test", { stripeCustomerId: "cus_ada" }), member(BEA, "Bea Example", "bea@example.test", { stripeCustomerId: "cus_bea" })],
        kajabiOffers: [
          { kajabi_offer_id: "off_rw_plan", name: "Example Ready Writer Plan", data: { attributes: { subscription: false, price_description: "6 monthly payments of $200.00 USD" } } },
          { kajabi_offer_id: "off_rw_other", name: "Example Ready Writer Other Plan", data: { attributes: { subscription: false } } },
        ],
        programs: [{ id: "prog_rw", name: "The Ready Writer", includes_membership: true, kajabi_offer_names: ["Example Ready Writer Plan", "Example Ready Writer Other Plan"] }],
        programCohorts: [{ id: "coh_1", program_id: "prog_rw", name: "Spring", starts_at: "2026-02-01", expires_at: "2026-08-01" }],
        programEnrollments: [
          { id: "enr_1", member_id: ADA, cohort_id: "coh_1", created_at: "2026-01-20T00:00:00Z" },
          { id: "enr_2", member_id: BEA, cohort_id: "coh_1", created_at: "2026-01-20T00:00:00Z" },
        ],
        stripeProducts: [
          { stripe_product_id: "prod_m", name: "Quill & Cup Membership" },
          { stripe_product_id: "prod_rw", name: "Example Ready Writer Payment Plan" },
        ],
        stripeSubscriptions: [rwPlan("sub_rw_ada", "cus_ada", "off_rw_plan"), rwPlan("sub_rw_bea", "cus_bea", "off_rw_other")],
        stripeInvoices: billed.map((b) => b.invoice),
        stripeCharges: billed.map((b) => b.charge),
      } as never)
    );
    await renderServerPage(RevenuePage, undefined);

    // Ada: $1,200 over six months, $200 a month, though four instalments are missed. Bea: only the $200 paid, over six months.
    const months = within(screen.getByTestId("churn-months"));
    const cells = (label: string) => within(months.getByRole("rowheader", { name: label }).closest("tr") as HTMLElement).getAllByRole("cell").map((c) => c.textContent);
    expect(cells("April 2026").slice(5, 12)).toEqual(["$233.33", "$0.00", "$0.00", "$0.00", "$0.00", "$0.00", "$233.33"]);

    const basis = "Spread over the time the service is delivered, not cash received";
    expect(screen.getByTestId("spread-basis")).toHaveTextContent(`Dollar figures: ${basis}`);
    expect(screen.getByTestId("spread-basis")).toHaveTextContent("The books are kept on cash, so these won't match them.");
    expect(screen.getByTestId("spread-basis-months")).toHaveTextContent(`Dollar columns: ${basis}`);
    expect(screen.getByTestId("cash-basis")).toHaveTextContent("From payments received (cash)");
    expect(screen.getByTestId("spread-explained")).toHaveTextContent("1 program payment plan has no known number of instalments, so only what has been paid on it is counted.");
    expect(screen.queryByText(/Ada Example|Bea Example/)).not.toBeInTheDocument();
  });
});
