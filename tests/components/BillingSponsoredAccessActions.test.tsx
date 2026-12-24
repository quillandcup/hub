// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import "@testing-library/jest-dom/vitest";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/admin/hygiene/reconciliation",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/app/(admin)/admin/hygiene/reconciliation/actions", () => ({ acknowledgeBillingRow: vi.fn(), revokeBillingAcknowledgement: vi.fn() }));
const actions = vi.hoisted(() => ({ add: vi.fn(async () => ({ ok: true })) }));
vi.mock("@/app/(admin)/admin/members/[id]/sponsored-access-actions", () => ({
  addSponsoredAccess: actions.add,
  updateSponsoredAccess: vi.fn(),
  endSponsoredAccess: vi.fn(),
  deleteSponsoredAccess: vi.fn(),
}));

import BillingSchedule, { sponsorPrefill } from "@/components/BillingSchedule";
import BillingOverview from "@/app/(admin)/admin/hygiene/reconciliation/BillingOverview";
import type { BillingOverview as Overview } from "@/lib/billing-reconciliation-loader";
import type { PurchaseSchedule, ScheduleRow } from "@/lib/billing-reconciliation";
import type { SponsorablePurchase } from "@/lib/sponsored-access";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const ADA = "mbr_AAAAAAAAAAA1";
const BEA = "mbr_AAAAAAAAAAA2";

const row = (key: string, status: ScheduleRow["status"], extra: Partial<ScheduleRow> = {}): ScheduleRow => ({
  key,
  expectedDate: "2026-03-09",
  expectedAmountCents: 4700,
  month: "2026-03",
  status,
  reason: `reason ${key}`,
  needsAttention: true,
  cause: null,
  transactions: [],
  currency: "usd",
  ...extra,
});
const membership = (rows: ScheduleRow[], memberId = ADA): PurchaseSchedule => ({ purchaseType: "membership", label: "Membership", key: `${memberId}:membership`, memberId, start: "2026-01-09", end: null, rows, notes: [] });
const course = (rows: ScheduleRow[]): PurchaseSchedule => ({
  purchaseType: "course",
  label: "Craft Course",
  key: `${ADA}:course:o_1:kp_2`,
  memberId: ADA,
  start: "2026-04-01",
  end: null,
  rows,
  notes: [],
  purchase: { purchaseId: "kp_2", offerName: "Craft Course", priceText: null, day: "2026-04-01", amountCents: 9900, quantity: 1, granted: false, status: "active" },
});
const PURCHASES: SponsorablePurchase[] = [{ covers: "course", kajabiPurchaseId: "kp_2", eventId: null, label: "Craft Course, bought 2026-04-01" }];
const support = { memberId: ADA, memberName: "Ada E.", purchases: PURCHASES };

describe("sponsorPrefill", () => {
  it("starts a membership period on the row's first unpaid day, open-ended", () => {
    expect(sponsorPrefill(membership([]), row("a", "unpaid_behind"), [])).toEqual({ covers: "membership", startsOn: "2026-03-09", endsOn: null });
    const noDay = row("b", "unexpected", { expectedDate: null, transactions: [{ invoiceId: "in_1", chargeIds: [], day: "2026-03-12", billedCents: 4700, keptCents: 4700, refundedCents: 0, invoiceStatus: "paid", failureCodes: [], attempts: 1 }] });
    expect(sponsorPrefill(membership([]), noDay, [])).toEqual({ covers: "membership", startsOn: "2026-03-12", endsOn: null });
    expect(sponsorPrefill(membership([]), row("c", "hub_stripe_disagree", { expectedDate: null }), [])).toBeNull();
  });

  it("starts a short pause on its skipped billing day and ends it the day before she resumes", () => {
    const paused = row("p", "paused_short", { expectedDate: null, needsAttention: false, coverFrom: "2026-12-12", coverTo: "2027-01-11" });
    expect(sponsorPrefill(membership([]), paused, [])).toEqual({ covers: "membership", startsOn: "2026-12-12", endsOn: "2027-01-11" });
  });

  it("picks the row's purchase, or nothing when the purchase is not one the form can cover", () => {
    expect(sponsorPrefill(course([]), row("a", "missing_payment"), PURCHASES)).toEqual({ covers: "course", kajabiPurchaseId: "kp_2", eventId: null });
    expect(sponsorPrefill(course([]), row("a", "missing_payment"), [])).toBeNull();
    const event: PurchaseSchedule = { purchaseType: "event", label: "Spring Retreat", memberId: ADA, start: null, end: null, rows: [], notes: [], event: { id: "evt_1", slug: "spring", title: "Spring Retreat" } };
    expect(sponsorPrefill(event, row("e", "missing_payment"), [{ covers: "event", kajabiPurchaseId: null, eventId: "evt_1", label: "Spring Retreat, no purchase on record" }])).toEqual({ covers: "event", kajabiPurchaseId: null, eventId: "evt_1" });
  });
});

describe("BillingSchedule: covering a row with sponsored access", () => {
  it("offers it only on rows that need a look, and only to who may write sponsored access", () => {
    const schedules = [membership([row("a", "unpaid_behind"), row("b", "paid", { needsAttention: false, expectedDate: "2026-02-09" })]), course([row("c", "missing_payment", { expectedDate: "2026-04-01" })])];
    const { rerender } = render(<BillingSchedule schedules={schedules} problemsFirst={false} />);
    expect(screen.queryByRole("button", { name: /sponsored access|comped or gifted/ })).not.toBeInTheDocument();
    rerender(<BillingSchedule schedules={schedules} problemsFirst={false} support={support} />);
    expect(screen.getAllByRole("button", { name: "Cover with sponsored access…" })).toHaveLength(1);
    expect(screen.getAllByRole("button", { name: "Record as comped or gifted…" })).toHaveLength(1);
  });

  it("opens the form prefilled with the member and the row's first unpaid day, and reads the tab again once saved", async () => {
    const onChange = vi.fn();
    render(<BillingSchedule schedules={[membership([row("a", "unpaid_behind")])]} support={support} onAcknowledgementChange={onChange} />);
    await userEvent.click(screen.getByRole("button", { name: "Cover with sponsored access…" }));
    const dialog = screen.getByRole("dialog", { name: "Add sponsored access" });
    expect(dialog).toHaveTextContent("For Ada E.");
    expect(within(dialog).getByLabelText("First day covered")).toHaveValue("2026-03-09");
    await userEvent.click(within(dialog).getByRole("button", { name: /Save/ }));
    expect(actions.add).toHaveBeenCalledWith(ADA, expect.objectContaining({ covers: "membership", startsOn: "2026-03-09", endsOn: null, kind: "comped" }));
    expect(onChange).toHaveBeenCalled();
  });

  it("offers it on a short pause, which needs no look, and opens the form with the pause's days", async () => {
    const paused = row("p", "paused_short", { expectedDate: null, needsAttention: false, coverFrom: "2026-12-12", coverTo: "2027-01-11" });
    render(<BillingSchedule schedules={[membership([paused])]} problemsFirst={false} support={support} />);
    await userEvent.click(screen.getByRole("button", { name: "Cover with sponsored access…" }));
    const dialog = screen.getByRole("dialog", { name: "Add sponsored access" });
    expect(within(dialog).getByLabelText("First day covered")).toHaveValue("2026-12-12");
    expect(within(dialog).getByLabelText("Last day covered")).toHaveValue("2027-01-11");
  });

  it("shows a Comped row as it is, needing no look", () => {
    render(<BillingSchedule schedules={[membership([row("s", "comped", { needsAttention: false, reason: "No payment, and none expected: Comped, open-ended." })])]} support={support} />);
    expect(screen.getByText("Comped: 1")).toBeInTheDocument();
    expect(screen.getByText("No payment, and none expected: Comped, open-ended.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /sponsored access|comped or gifted/ })).not.toBeInTheDocument();
  });
});

describe("the reconciliation overview: covering a membership row", () => {
  const overview = (): Overview => ({
    schedules: [membership([row(`${BEA}:membership:2026-03`, "unpaid_behind")], BEA), { ...course([row(`${ADA}:course:o_1:kp_2:1`, "missing_payment", { expectedDate: "2026-04-01" })]) }],
    members: new Map([
      [ADA, { id: ADA, name: "Ada Example", displayName: null, status: "active" }],
      [BEA, { id: BEA, name: "Bea Example", displayName: "Bea E.", status: "active" }],
    ]),
    today: "2026-06-01",
    counts: { linkedMembers: 2, invoices: 3, charges: 0, subscriptions: 2, purchases: 1, unrecognisedKajabiCharges: 0 },
  });
  const rowOf = (name: string) => within(screen.getAllByRole("table")[0]).getAllByRole("row").slice(1).find((r) => within(r).queryByRole("link", { name })) as HTMLElement;

  it("offers it in a membership row's details to who may write sponsored access, prefilled with the member and the day", async () => {
    render(<BillingOverview overview={overview()} canSponsor />);
    await userEvent.click(within(rowOf("Bea E.")).getByRole("button", { name: /Show details/ }));
    await userEvent.click(screen.getByRole("button", { name: "Cover with sponsored access…" }));
    const dialog = screen.getByRole("dialog", { name: "Add sponsored access" });
    expect(dialog).toHaveTextContent("For Bea E.");
    expect(within(dialog).getByLabelText("First day covered")).toHaveValue("2026-03-09");
    await userEvent.click(within(dialog).getByRole("button", { name: /Save/ }));
    expect(actions.add).toHaveBeenCalledWith(BEA, expect.objectContaining({ covers: "membership", startsOn: "2026-03-09" }));
  });

  it("does not offer it on a purchase row, nor to who may not write sponsored access", async () => {
    const { unmount } = render(<BillingOverview overview={overview()} canSponsor />);
    await userEvent.click(within(rowOf("Ada Example")).getByRole("button", { name: /Show details/ }));
    expect(screen.queryByRole("button", { name: "Cover with sponsored access…" })).not.toBeInTheDocument();
    unmount();
    render(<BillingOverview overview={overview()} />);
    await userEvent.click(within(rowOf("Bea E.")).getByRole("button", { name: /Show details/ }));
    expect(screen.queryByRole("button", { name: "Cover with sponsored access…" })).not.toBeInTheDocument();
  });
});
