// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { cleanup, screen, within } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { expectRedirect, redirect, renderServerRoute, resetServerPageMocks, notFound } from "@/tests/helpers/server-page";
import { InMemoryDataset } from "@/lib/data/in-memory";
import { createInMemoryRepos } from "@/lib/data/repos";
import { useFakeClock } from "@/tests/helpers/fake-clock";

vi.mock("next/navigation", () => import("@/tests/helpers/server-page").then((m) => m.nextNavigationModule));
const guard = vi.hoisted(() => vi.fn(async (_permission: string): Promise<unknown> => ({ id: "admin", email: "a@example.test", role: "admin", roles: ["admin"] })));
vi.mock("@/lib/admin-auth", () => ({ requirePermission: guard }));
let repos = createInMemoryRepos();
const getServiceRepos = vi.hoisted(() => vi.fn());
vi.mock("@/lib/data/server", () => ({ getServiceRepos }));

import MembersIndexPage from "@/app/(admin)/admin/hygiene/reconciliation/members/page";
import MemberGroupPage from "@/app/(admin)/admin/hygiene/reconciliation/members/[group]/page";

const ADA = "mbr_AAAAAAAAAAA1";
const BEA = "mbr_AAAAAAAAAAA2";
const CORA = "mbr_AAAAAAAAAAA3";
const DOT = "mbr_AAAAAAAAAAA4";
const EVE = "mbr_AAAAAAAAAAA5";
const FAY = "mbr_AAAAAAAAAAA6";
const GIA = "mbr_AAAAAAAAAAA7";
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
const member = (id: string, name: string, extra: Record<string, unknown> = {}) => ({ id, name, email: `${name.split(" ")[0].toLowerCase()}@example.test`, status: "active", ...extra });

function seed() {
  repos = createInMemoryRepos(
    new InMemoryDataset({
      members: [
        member(ADA, "Ada Example", { displayName: "Ada E.", stripeCustomerId: "cus_ada" }),
        member(BEA, "Bea Example", { stripeCustomerId: "cus_bea", staffRole: "assistant" }),
        member(CORA, "Cora Example", { stripeCustomerId: "cus_cora" }),
        member(DOT, "Dot Example", { status: "on_hiatus" }),
        member(EVE, "Eve Example", { stripeCustomerId: "cus_eve" }),
        member(FAY, "Fay Example", { staffRole: "admin" }),
        member(GIA, "Gia Example", { status: "cancelled" }),
      ],
      staff: [{ id: "stf_1", name: "Fay Example", email: "fay@example.test", member_id: FAY }],
      stripeProducts: [{ stripe_product_id: "prod_m", name: "Quill & Cup Membership" }],
      stripeSubscriptions: [
        sub("sub_ada", "cus_ada"),
        sub("sub_bea", "cus_bea"),
        sub("sub_cora", "cus_cora", { pause_collection: { behavior: "keep_as_draft" } }),
        sub("sub_eve", "cus_eve", { pause_collection: { behavior: "keep_as_draft", resumes_at: Date.parse("2026-07-01T12:00:00Z") / 1000 } }),
      ],
      memberHiatuses: [
        { id: "h_dot", member_id: DOT, start_date: "2026-03-01", end_date: "2026-06-15" },
        { id: "h_eve", member_id: EVE, start_date: "2025-01-01", end_date: "2025-02-01" },
      ],
      programs: [{ id: "prog_rw", name: "The Ready Writer", includes_membership: true }],
      programCohorts: [{ id: "coh_1", program_id: "prog_rw", name: "Spring", starts_at: "2026-02-01", expires_at: "2026-08-01" }],
      programEnrollments: [{ id: "enr_1", member_id: CORA, cohort_id: "coh_1", created_at: "2026-01-20T00:00:00Z" }],
    } as never)
  );
}

beforeEach(() => {
  resetServerPageMocks();
  guard.mockClear();
  getServiceRepos.mockReset();
  getServiceRepos.mockImplementation(() => repos);
  seed();
});
afterEach(cleanup);

describe("reconciliation page, Members tab", () => {
  useFakeClock(() => Date.parse("2026-05-20T16:00:00Z"));

  it("sends someone without the permission away before reading any payment data", async () => {
    guard.mockImplementationOnce(async () => redirect("/no-access"));
    await expectRedirect(MembersIndexPage, undefined, "/no-access");
    expect(guard).toHaveBeenCalledWith("billing.reconciliation.read");
    expect(getServiceRepos).not.toHaveBeenCalled();
    guard.mockImplementationOnce(async () => redirect("/no-access"));
    await expectRedirect(MemberGroupPage, { params: Promise.resolve({ group: "paying" }) }, "/no-access");
    expect(getServiceRepos).not.toHaveBeenCalled();
  });

  it("accounts for every active and on-hiatus member in one sentence with a link per group", async () => {
    await renderServerRoute(MembersIndexPage, undefined);
    const sentence = screen.getByTestId("member-breakdown");
    // Ada pays, Bea (an assistant who also pays) is paying; Cora is in the program, Dot is on hiatus, Eve is unexplained, Fay is staff; Gia is cancelled and left out.
    expect(sentence).toHaveTextContent("6 members = 5 active (2 paying + 1 through a program + 1 staff + 1 unexplained) + 1 on hiatus");
    expect(within(sentence).getByRole("link", { name: "2 paying" })).toHaveAttribute("href", "/admin/hygiene/reconciliation/members/paying");
    expect(within(sentence).getByRole("link", { name: "1 through a program" })).toHaveAttribute("href", "/admin/hygiene/reconciliation/members/program");
    expect(within(sentence).getByRole("link", { name: "1 staff" })).toHaveAttribute("href", "/admin/hygiene/reconciliation/members/staff");
    expect(within(sentence).getByRole("link", { name: "1 unexplained" })).toHaveAttribute("href", "/admin/hygiene/reconciliation/members/unexplained");
    expect(within(sentence).getByRole("link", { name: "1 on hiatus" })).toHaveAttribute("href", "/admin/hygiene/reconciliation/members/hiatus");
    expect(within(sentence).queryByRole("link", { name: /sponsored/ })).not.toBeInTheDocument();
  });

  it("shows the Unexplained group at the base path, with what Stripe shows, and points to the Billing tab", async () => {
    await renderServerRoute(MembersIndexPage, undefined);
    expect(screen.getByRole("heading", { name: "Unexplained: 1" })).toBeInTheDocument();
    const row = within(screen.getByRole("link", { name: "Eve Example" }).closest("tr") as HTMLElement);
    expect(row.getByText("Stripe membership paused ($47.00 a month listed, resumes 2026-07-01); last hiatus ended 2025-02-01")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Eve Example" })).toHaveAttribute("href", `/admin/members/${EVE}`);
    expect(within(screen.getByTestId("unexplained-billing-link")).getByRole("link", { name: "Billing tab" })).toHaveAttribute("href", "/admin/hygiene/reconciliation");
  });

  it("lists the Paying group by display name with the price, and staff who pay are in it", async () => {
    await renderServerRoute(MemberGroupPage, { params: Promise.resolve({ group: "paying" }) });
    expect(guard).toHaveBeenCalledWith("billing.reconciliation.read");
    expect(screen.getByRole("heading", { name: "Paying: 2" })).toBeInTheDocument();
    expect(screen.getByTestId("member-group-meaning")).toHaveTextContent("running Stripe membership that is being charged");
    const rows = within(screen.getByTestId("member-group-rows")).getAllByRole("row").slice(1);
    expect(rows.map((r) => r.textContent)).toEqual(["Ada E.Pays $47.00 a month—", "Bea ExamplePays $47.00 a month—"]);
    expect(screen.getByRole("link", { name: "Ada E." })).toHaveAttribute("href", `/admin/members/${ADA}`);
    expect(screen.queryByText(/@example/)).not.toBeInTheDocument();
  });

  it("lists the Program group with the program and cohort end", async () => {
    await renderServerRoute(MemberGroupPage, { params: Promise.resolve({ group: "program" }) });
    expect(screen.getByText("The Ready Writer, cohort ends 2026-08-01")).toBeInTheDocument();
  });

  it("lists the Staff group with the role and that they are not paying", async () => {
    await renderServerRoute(MemberGroupPage, { params: Promise.resolve({ group: "staff" }) });
    expect(screen.getByText("Team role: admin, not paying")).toBeInTheDocument();
  });

  it("lists the On hiatus group with the hiatus dates", async () => {
    await renderServerRoute(MemberGroupPage, { params: Promise.resolve({ group: "hiatus" }) });
    expect(screen.getByRole("heading", { name: "On hiatus: 1" })).toBeInTheDocument();
    expect(screen.getByText("On hiatus since 2026-03-01, expected back 2026-06-15")).toBeInTheDocument();
  });

  it("says so when a group is empty", async () => {
    await renderServerRoute(MemberGroupPage, { params: Promise.resolve({ group: "sponsored" }) });
    expect(screen.getByRole("heading", { name: "Sponsored access: 0" })).toBeInTheDocument();
    expect(screen.getByText("Nobody is in this group.")).toBeInTheDocument();
  });

  it("is not found for a group that does not exist", async () => {
    await expect(renderServerRoute(MemberGroupPage, { params: Promise.resolve({ group: "nope" }) })).rejects.toThrow();
    expect(notFound).toHaveBeenCalled();
  });
});
