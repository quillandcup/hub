// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import "@testing-library/jest-dom/vitest";

const actions = vi.hoisted(() => ({
  confirm: vi.fn(async (_input: unknown): Promise<{ ok: true } | { ok: false; error: string }> => ({ ok: true })),
  remove: vi.fn(async (_input: unknown): Promise<{ ok: true } | { ok: false; error: string }> => ({ ok: true })),
}));
const refresh = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh }),
  usePathname: () => "/admin/hygiene/reconciliation",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/app/(admin)/admin/hygiene/reconciliation/actions", () => ({
  acknowledgeBillingRow: vi.fn(),
  revokeBillingAcknowledgement: vi.fn(),
  confirmCatchUp: actions.confirm,
  removeCatchUpLink: actions.remove,
}));

import CatchUpLink from "@/components/CatchUpLink";
import BillingSchedule from "@/components/BillingSchedule";
import BillingOverview from "@/app/(admin)/admin/hygiene/reconciliation/BillingOverview";
import type { BillingOverview as Overview } from "@/lib/billing-reconciliation-loader";
import type { CatchUpLinkInfo, CatchUpSuggestion, PurchaseSchedule, ScheduleRow } from "@/lib/billing-reconciliation";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const ADA = "mbr_AAAAAAAAAAA1";
const invoices = [
  { invoiceId: "in_may", day: "2026-05-11", billedCents: 4700, status: "open" },
  { invoiceId: "in_jun", day: "2026-06-11", billedCents: 4700, status: "open" },
];
const suggestion: CatchUpSuggestion = { settlingInvoiceId: "in_catch", settlingDay: "2026-07-16", settlingCents: 9400, invoices };
const link: CatchUpLinkInfo = { settlingInvoiceId: "in_catch", invoices };

describe("CatchUpLink, a suggestion", () => {
  it("says what the payment possibly collects, with Stripe links, and why the Hub thinks so", () => {
    render(<CatchUpLink memberId={ADA} currency="usd" suggestion={suggestion} canConfirm />);
    expect(screen.getByText("Possibly collects the invoices of 2026-05-11 and 2026-06-11, $94.00 in total.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "in_may" })).toHaveAttribute("href", "https://dashboard.stripe.com/invoices/in_may");
    expect(screen.getByRole("link", { name: "in_jun" })).toBeInTheDocument();
    expect(screen.getByText(/the total matches exactly/)).toBeInTheDocument();
  });

  it("offers nothing to confirm to someone who may not", () => {
    render(<CatchUpLink memberId={ADA} currency="usd" suggestion={suggestion} canConfirm={false} />);
    expect(screen.getByText(/Possibly collects/)).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("renders nothing without a suggestion or a link", () => {
    const { container } = render(<CatchUpLink memberId={ADA} currency="usd" canConfirm />);
    expect(container).toBeEmptyDOMElement();
  });

  it("asks first, saying it is recorded in the Hub only and the originals should be voided, then confirms and refreshes", async () => {
    const onChanged = vi.fn();
    render(<CatchUpLink memberId={ADA} currency="usd" suggestion={suggestion} canConfirm onChanged={onChanged} />);
    await userEvent.click(screen.getByRole("button", { name: "Confirm…" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("Link this payment to the unpaid invoices?")).toBeInTheDocument();
    expect(dialog).toHaveTextContent("recorded in the Hub only");
    expect(dialog).toHaveTextContent("void the original invoices there too");
    expect(actions.confirm).not.toHaveBeenCalled();
    await userEvent.click(within(dialog).getByRole("button", { name: "Confirm link" }));
    expect(actions.confirm).toHaveBeenCalledWith({ memberId: ADA, settlingInvoiceId: "in_catch" });
    expect(refresh).toHaveBeenCalled();
    expect(onChanged).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("changes nothing when the person cancels", async () => {
    render(<CatchUpLink memberId={ADA} currency="usd" suggestion={suggestion} canConfirm />);
    await userEvent.click(screen.getByRole("button", { name: "Confirm…" }));
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(actions.confirm).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("keeps the dialog open and shows why when the action refuses", async () => {
    actions.confirm.mockResolvedValueOnce({ ok: false, error: "Reload the page." });
    render(<CatchUpLink memberId={ADA} currency="usd" suggestion={suggestion} canConfirm />);
    await userEvent.click(screen.getByRole("button", { name: "Confirm…" }));
    await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Confirm link" }));
    expect(await screen.findByText("Reload the page.")).toBeInTheDocument();
    expect(refresh).not.toHaveBeenCalled();
  });

  it("says invoice in the singular for one", () => {
    render(<CatchUpLink memberId={ADA} currency="usd" suggestion={{ ...suggestion, settlingCents: 4700, invoices: [invoices[0]] }} canConfirm />);
    expect(screen.getByText("Possibly collects the invoice of 2026-05-11, $47.00 in total.")).toBeInTheDocument();
  });
});

describe("CatchUpLink, a confirmed link", () => {
  it("says staff confirmed it and offers to remove it, after asking", async () => {
    render(<CatchUpLink memberId={ADA} currency="usd" link={link} canConfirm />);
    expect(screen.getByText("Confirmed by staff: collects the invoices of 2026-05-11 and 2026-06-11, $94.00 in total.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Remove link…" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("Remove this link?")).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: "Remove link" }));
    expect(actions.remove).toHaveBeenCalledWith({ settlingInvoiceId: "in_catch" });
    expect(refresh).toHaveBeenCalled();
  });

  it("only shows it to someone who may not remove it", () => {
    render(<CatchUpLink memberId={ADA} currency="usd" link={link} canConfirm={false} />);
    expect(screen.getByText(/Confirmed by staff/)).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });
});

const row = (extra: Partial<ScheduleRow> = {}): ScheduleRow => ({
  key: `${ADA}:membership:2026-07`,
  expectedDate: null,
  expectedAmountCents: null,
  month: "2026-07",
  status: "unexpected",
  reason: "$94.00 was paid on 2026-07-16 and matches no billing day.",
  needsAttention: true,
  cause: null,
  transactions: [],
  currency: "usd",
  ...extra,
});
const membership = (rows: ScheduleRow[]): PurchaseSchedule => ({ purchaseType: "membership", label: "Membership", key: `${ADA}:membership`, memberId: ADA, start: null, end: null, notes: [], rows });

describe("the member's schedule", () => {
  it("shows the suggestion under the unexpected payment, and Confirm only to who may", () => {
    const schedules = [membership([row({ catchUpSuggestion: suggestion })])];
    const { rerender } = render(<BillingSchedule schedules={schedules} />);
    expect(screen.getByText(/Possibly collects the invoices of 2026-05-11 and 2026-06-11/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Confirm…" })).not.toBeInTheDocument();
    rerender(<BillingSchedule schedules={schedules} canAcknowledge />);
    expect(screen.getByRole("button", { name: "Confirm…" })).toBeInTheDocument();
  });

  it("shows the confirmed link on the paid row of the catch-up invoice, with a way to remove it, and tells the page to read again", async () => {
    const onChange = vi.fn();
    const paid = row({ status: "paid", needsAttention: false, reason: "$94.00 paid on 2026-07-16: an invoice made by hand that collects what was invoiced on 2026-05-11 and 2026-06-11.", catchUpLink: link });
    render(<BillingSchedule schedules={[membership([paid])]} problemsFirst={false} canAcknowledge onAcknowledgementChange={onChange} />);
    expect(screen.getByText(/Confirmed by staff/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Remove link…" }));
    await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Remove link" }));
    expect(onChange).toHaveBeenCalledTimes(1);
  });
});

describe("the overview", () => {
  const overview: Overview = {
    schedules: [membership([row({ catchUpSuggestion: suggestion })])],
    members: new Map([[ADA, { id: ADA, name: "Ada Example", displayName: null, status: "active" }]]),
    today: "2026-08-01",
    counts: { linkedMembers: 1, invoices: 3, charges: 0, subscriptions: 1, purchases: 0, unrecognisedKajabiCharges: 0 },
  };

  it("shows the suggestion in the unexpected payment's details, and Confirm to who may acknowledge", async () => {
    render(<BillingOverview overview={overview} canAcknowledge />);
    await userEvent.click(screen.getByRole("button", { name: /Show details/ }));
    expect(screen.getByText("Possibly collects the invoices of 2026-05-11 and 2026-06-11, $94.00 in total.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Confirm…" }));
    await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Confirm link" }));
    expect(actions.confirm).toHaveBeenCalledWith({ memberId: ADA, settlingInvoiceId: "in_catch" });
  });

  it("shows no Confirm without the permission", async () => {
    render(<BillingOverview overview={overview} />);
    await userEvent.click(screen.getByRole("button", { name: /Show details/ }));
    expect(screen.getByText(/Possibly collects/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Confirm…" })).not.toBeInTheDocument();
  });
});
