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
const state = vi.hoisted(() => ({ repos: null as unknown }));
const getServiceRepos = vi.hoisted(() => vi.fn(() => state.repos));
vi.mock("@/lib/data/server", () => ({ getServiceRepos }));
// The chart is a recharts canvas; its numbers are covered by breaksByMonth's tests.
vi.mock("@/app/(admin)/admin/insights/breaks/BreaksChart", () => ({ default: () => <div data-testid="chart" /> }));

import CancellationsTabPage from "@/app/(admin)/admin/insights/breaks/page";
import HiatusesTabPage from "@/app/(admin)/admin/insights/breaks/hiatuses/page";
import ResubscriptionsRedirect from "@/app/(admin)/admin/insights/resubscriptions/page";
import BreaksPage from "@/app/(admin)/admin/insights/breaks/BreaksPage";

const ADA = "mbr_AAAAAAAAAAA1";
const BEA = "mbr_AAAAAAAAAAA2";
const CORA = "mbr_AAAAAAAAAAA3";
const DOT = "mbr_AAAAAAAAAAA4";
const EVE = "mbr_AAAAAAAAAAA5";
const purchase = (id: string, customer: string, start: string, end: string | null) => ({
  kajabi_purchase_id: id,
  kajabi_customer_id: customer,
  kajabi_offer_id: "off_m",
  status: end ? "deactivated" : "active",
  created_at_kajabi: start,
  deactivated_at: end,
});
const member = (id: string, name: string, email: string, extra: Record<string, unknown> = {}) => ({ id, name, email, status: "active", ...extra });

function seed() {
  state.repos = createInMemoryRepos(
    new InMemoryDataset({
      members: [
        // Cancelled, came back under a second email (an alias), still here.
        member(ADA, "Ada Example", "ada@example.test", { displayName: "Ada E." }),
        // Cancelled and gone.
        member(BEA, "Bea Example", "bea@example.test", { status: "cancelled" }),
        // Hiatus with the subscription cancelled, bought again after: one hiatus, not a resubscription.
        member(CORA, "Cora Example", "cora@example.test"),
        // Never left.
        member(DOT, "Dot Example", "dot@example.test"),
        // On hiatus now.
        member(EVE, "Eve Example", "eve@example.test", { status: "on_hiatus" }),
        // Staff are left out whatever their subscription says.
        member("mbr_AAAAAAAAAAA6", "Fay Staff", "fay@example.test", { staffRole: "admin" }),
        // A lead with no membership is not a member at all.
        member("mbr_AAAAAAAAAAA7", "Gil Lead", "gil@example.test", { status: "lead" }),
      ],
      emailAliases: [{ id: "ea1", memberId: ADA, alias_email: "ada.new@example.test", canonical_email: "ada@example.test", active: true }],
      kajabiCustomers: [
        { kajabi_customer_id: "kc_ada", email: "ada@example.test" },
        { kajabi_customer_id: "kc_ada2", email: "ada.new@example.test" },
        { kajabi_customer_id: "kc_bea", email: "bea@example.test" },
        { kajabi_customer_id: "kc_cora", email: "cora@example.test" },
        { kajabi_customer_id: "kc_dot", email: "dot@example.test" },
        { kajabi_customer_id: "kc_eve", email: "eve@example.test" },
        { kajabi_customer_id: "kc_fay", email: "fay@example.test" },
      ],
      kajabiOffers: [{ kajabi_offer_id: "off_m", name: "Quill & Cup Membership", data: { attributes: { subscription: true } } }],
      kajabiPurchases: [
        purchase("p_ada1", "kc_ada", "2024-01-09T15:00:00Z", "2024-06-09T15:00:00Z"),
        purchase("p_ada2", "kc_ada2", "2024-09-09T15:00:00Z", null),
        purchase("p_bea", "kc_bea", "2024-01-09T15:00:00Z", "2025-01-09T15:00:00Z"),
        purchase("p_cora1", "kc_cora", "2024-01-09T15:00:00Z", "2025-02-01T15:00:00Z"),
        purchase("p_cora2", "kc_cora", "2025-05-06T15:00:00Z", null),
        purchase("p_dot", "kc_dot", "2024-01-09T15:00:00Z", null),
        purchase("p_eve", "kc_eve", "2024-01-09T15:00:00Z", null),
        purchase("p_fay", "kc_fay", "2024-01-09T15:00:00Z", "2024-03-09T15:00:00Z"),
      ],
      memberHiatuses: [
        { id: "h_cora", member_id: CORA, start_date: "2025-02-01", end_date: "2025-05-01" },
        { id: "h_eve", member_id: EVE, start_date: "2026-09-01", end_date: null },
      ],
    } as never)
  );
}

beforeEach(() => {
  resetServerPageMocks();
  guard.mockClear();
  getServiceRepos.mockClear();
  seed();
});
afterEach(cleanup);

const card = (label: string) => screen.getAllByText(label)[0].parentElement as HTMLElement;

describe("Breaks & Returns page", () => {
  useFakeClock(() => Date.parse("2026-11-30T17:00:00Z"));

  it("sends someone without the permission away", async () => {
    guard.mockImplementationOnce(async () => redirect("/no-access"));
    await expectRedirect(CancellationsTabPage, undefined, "/no-access");
    expect(guard).toHaveBeenCalledWith("analytics.resubscriptions.read");
    guard.mockImplementationOnce(async () => redirect("/no-access"));
    await expectRedirect(BreaksPage, { tab: "hiatuses" }, "/no-access");
    expect(getServiceRepos).not.toHaveBeenCalled();
  });

  it("shows the overall rates against everyone who was ever a member, and the cancellations tab", async () => {
    await renderServerPage(BreaksPage, { tab: "cancellations" });
    expect(screen.getByRole("heading", { name: "Breaks & Returns" })).toBeInTheDocument();

    // Five members ever (staff and the lead left out), four today.
    expect(card("Members ever")).toHaveTextContent("5Members ever4 today");
    // Ada, Bea, Cora and Eve took a break.
    expect(card("Took a break")).toHaveTextContent("80.0%Took a break4 of 5 members ever");
    // Ada and Cora came back; Bea is gone; Eve's hiatus isn't over.
    expect(card("Came back")).toHaveTextContent("66.7%Came back2 of 3 whose break is over");

    const tab = screen.getByRole("tabpanel");
    // Cancellations: Ada and Bea only (Cora's was a hiatus).
    expect(within(tab).getByText("Of all members ever").parentElement).toHaveTextContent("40.0%Of all members ever2 of 5 cancelled at least once");
    expect(within(tab).getByText("Of current members").parentElement).toHaveTextContent("25.0%Of current members1 of 4 cancelled at least once");
    expect(within(tab).getByText("Came back").parentElement).toHaveTextContent("50.0%Came back1 of 2 whose cancellation is over");

    const links = within(tab).getAllByRole("link").map((l) => l.textContent);
    expect(links.sort()).toEqual(["Ada E.", "Bea Example"]);
    // The legal name sits under the display name.
    expect(within(tab).getByText("Ada Example")).toBeInTheDocument();
    expect(within(tab).getByText("Cancelled Jun 9, 2024 → back Sep 9, 2024 (3 months)")).toBeInTheDocument();
    expect(within(tab).getByText("Cancelled Jan 9, 2025, not back")).toBeInTheDocument();
  });

  it("shows the hiatuses tab, counting a hiatus with the subscription cancelled as one hiatus", async () => {
    await renderServerPage(BreaksPage, { tab: "hiatuses" });
    const tab = screen.getByRole("tabpanel");
    expect(within(tab).getByText("Of all members ever").parentElement).toHaveTextContent("40.0%Of all members ever2 of 5 went on hiatus at least once");
    expect(within(tab).getByText("Came back").parentElement).toHaveTextContent("100.0%Came back1 of 1 whose hiatus is over");
    expect(within(tab).getByText("On hiatus now").parentElement).toHaveTextContent("1On hiatus now");
    expect(within(tab).getByText("Hiatus from Feb 1, 2025 → back May 6, 2025 (3 months)")).toBeInTheDocument();
    expect(within(tab).getByText("On hiatus since Sep 1, 2026 (3 months so far)")).toBeInTheDocument();
  });

  it("says so when there is nothing yet", async () => {
    state.repos = createInMemoryRepos();
    await renderServerPage(BreaksPage, { tab: "hiatuses" });
    expect(screen.getByText("No hiatuses yet.")).toBeInTheDocument();
    expect(card("Took a break")).toHaveTextContent("—Took a break0 of 0 members ever");
  });

  it("guards each tab's route and opens it on its own tab", async () => {
    expect(((await CancellationsTabPage()) as { props: { tab: string } }).props.tab).toBe("cancellations");
    expect(((await HiatusesTabPage()) as { props: { tab: string } }).props.tab).toBe("hiatuses");
    expect(guard).toHaveBeenCalledTimes(2);
  });

  it("sends the old Resubscriptions address to the new page", async () => {
    await expectRedirect(ResubscriptionsRedirect, undefined, "/admin/insights/breaks");
    expect(guard).toHaveBeenCalledWith("analytics.resubscriptions.read");
  });
});
