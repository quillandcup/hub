// @vitest-environment jsdom
import { describe, it, expect, afterEach } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import "@testing-library/jest-dom/vitest";
import BillingSchedule from "@/components/BillingSchedule";
import type { PurchaseSchedule, ScheduleRow } from "@/lib/billing-reconciliation";
import type { AckView } from "@/lib/billing-acknowledgements";

afterEach(cleanup);

const row = (key: string, expectedDate: string | null, status: ScheduleRow["status"], extra: Partial<ScheduleRow> = {}): ScheduleRow => ({
  key,
  expectedDate,
  expectedAmountCents: 4700,
  month: (expectedDate ?? "2026-03-20").slice(0, 7),
  status,
  reason: `reason ${key}`,
  needsAttention: false,
  cause: null,
  transactions: [],
  currency: "usd",
  ...extra,
});
const schedule = (rows: ScheduleRow[]): PurchaseSchedule => ({ purchaseType: "membership", label: "Membership", memberId: "mbr_AAAAAAAAAAA1", start: "2026-01-09", end: null, rows, notes: [] });
const tx = { invoiceId: "in_1", chargeIds: [], day: "2026-02-09", billedCents: 4700, keptCents: 4700, refundedCents: 0, invoiceStatus: "paid", failureCodes: [], attempts: 1, subscriptionId: "sub_1", collectionMethod: "charge_automatically" };

describe("BillingSchedule", () => {
  it("says so when there is nothing to line up", () => {
    render(<BillingSchedule schedules={[]} />);
    expect(screen.getByText(/No membership billing to line up/)).toBeInTheDocument();
  });

  it("shows the summary and starts on the rows that need a look, with a switch to all rows", async () => {
    const rows = [
      row("a", "2026-02-09", "paid", { transactions: [tx] }),
      row("b", "2026-03-09", "missed", { needsAttention: true }),
      row("c", null, "unexpected", { needsAttention: true, expectedAmountCents: null }),
    ];
    render(<BillingSchedule schedules={[schedule(rows)]} />);
    const summary = screen.getByLabelText("Summary");
    expect(within(summary).getByText("Paid: 1")).toBeInTheDocument();
    expect(within(summary).getByText("Missed: 1")).toBeInTheDocument();
    expect(screen.getByText("reason b")).toBeInTheDocument();
    expect(screen.getByText("reason c")).toBeInTheDocument();
    expect(screen.queryByText("reason a")).not.toBeInTheDocument();

    await userEvent.click(screen.getByLabelText(/Only rows that need a look \(2\)/));
    expect(screen.getByText("reason a")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "in_1" })).toHaveAttribute("href", "https://dashboard.stripe.com/invoices/in_1");
    expect(screen.getByText("from 2026-01-09")).toBeInTheDocument();
  });

  it("explains a paused membership that resumes at the wrong time for the member's program, and that the date is changed in Stripe", () => {
    const rows = [row("p", null, "pause_resumes_late", { needsAttention: true, cause: "program", reason: "Billing resumes 56 days after the program ends." })];
    render(<BillingSchedule schedules={[schedule(rows)]} />);
    expect(within(screen.getByLabelText("Summary")).getByText("Resumes after the program ends: 1")).toBeInTheDocument();
    expect(screen.getByText("Billing resumes 56 days after the program ends.")).toBeInTheDocument();
    expect(screen.getByText(/should resume on the day the program ends.*changed there: the Hub only reports it/)).toBeInTheDocument();
  });

  it("says what the schedule leaves out", () => {
    render(<BillingSchedule schedules={[{ ...schedule([row("a", "2026-02-09", "paid")]), notes: ["2 draft or void invoices billed nothing and are not listed."] }]} />);
    expect(screen.getByText("2 draft or void invoices billed nothing and are not listed.")).toBeInTheDocument();
  });

  it("shows an event purchase the way Kajabi lists it, linked to the event, with a one-off charge linked to Stripe's payments", () => {
    const charge = { ...tx, invoiceId: "ch_1", kind: "charge" as const };
    const event: PurchaseSchedule = {
      ...schedule([row("a", null, "paid", { transactions: [charge] })]),
      purchaseType: "event",
      label: "Spring Retreat",
      key: "k1",
      event: { id: "evt_1", slug: "spring-retreat", title: "Spring Retreat" },
      purchase: { purchaseId: "p1", offerName: "Spring Retreat ticket", priceText: "$500.00 one time", day: "2026-02-01", amountCents: 50000, quantity: 2, granted: false, status: "active" },
    };
    render(<BillingSchedule schedules={[event]} />);
    expect(screen.getByRole("link", { name: "Spring Retreat" })).toHaveAttribute("href", "/admin/events/spring-retreat");
    expect(screen.getByText("Spring Retreat ticket")).toBeInTheDocument();
    expect(screen.getByText("Bought 2026-02-01 · $500.00 one time · quantity 2 · active")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "ch_1" })).toHaveAttribute("href", "https://dashboard.stripe.com/payments/ch_1");
    expect(screen.getByText("2026-02-09")).toBeInTheDocument();
  });

  it("says granted for a purchase with no price", () => {
    const granted: PurchaseSchedule = { ...schedule([row("a", "2026-02-09", "granted_not_recorded", { cause: "granted", needsAttention: true })]), key: "k2", purchase: { purchaseId: "p2", offerName: "Craft Course", priceText: null, day: "2026-02-09", amountCents: 0, quantity: null, granted: true, status: "active" } };
    render(<BillingSchedule schedules={[granted]} />);
    expect(screen.getByText("Granted 2026-02-09 · active")).toBeInTheDocument();
    expect(screen.getByText("Granted, nobody recorded as paying: 1")).toBeInTheDocument();
  });

  it("shows everything when nothing needs a look, and says nothing needs one when filtered to none", async () => {
    render(<BillingSchedule schedules={[schedule([row("a", "2026-02-09", "paid")])]} />);
    expect(screen.getByText("reason a")).toBeInTheDocument();
    cleanup();
    render(<BillingSchedule schedules={[schedule([row("a", "2026-02-09", "paid")])]} problemsFirst />);
    expect(screen.getByLabelText(/Only rows that need a look \(0\)/)).not.toBeChecked();
  });

  it("shows another Stripe product's overdue invoices as their own section that needs a look, beside a membership with nothing to look at", () => {
    const overdue = { ...tx, invoiceId: "in_plan1", day: "2026-08-20", billedCents: 15400, keptCents: 0, invoiceStatus: "open", collectionMethod: "send_invoice" };
    const other: PurchaseSchedule = {
      ...schedule([
        row("o", "2026-09-19", "invoice_overdue", {
          needsAttention: true,
          expectedAmountCents: 61600,
          reason: "4 invoices are overdue, $616.00 owed in all. Stripe emails these invoices and never charges a card, so nothing collects them unless the member pays.",
          transactions: [overdue, { ...overdue, invoiceId: "in_plan2", day: "2026-09-19" }, { ...overdue, invoiceId: "in_plan3", day: "2026-10-19" }, { ...overdue, invoiceId: "in_plan4", day: "2026-11-18" }],
        }),
      ]),
      purchaseType: "other",
      label: "Autumn Retreat Balance",
      key: "k3",
      notes: ["A Stripe subscription that is not membership billing and no Kajabi purchase claims. Its paid invoices are in the flat list."],
      purchase: { purchaseId: null, offerName: "Autumn Retreat Balance", priceText: "$154.00 per invoice, invoices emailed", day: "2026-08-20", amountCents: 15400, quantity: null, granted: false, status: "past due" },
    };
    render(<BillingSchedule schedules={[schedule([row("a", "2026-02-09", "paid", { transactions: [tx] })]), other]} />);
    expect(screen.getByLabelText(/Only rows that need a look \(1\)/)).toBeChecked();
    expect(within(screen.getByLabelText("Summary")).getByText("Invoice overdue: 1")).toBeInTheDocument();
    const section = screen.getByRole("region", { name: "Autumn Retreat Balance" });
    expect(within(section).getByText("Since 2026-08-20 · $154.00 per invoice, invoices emailed · past due")).toBeInTheDocument();
    expect(within(section).getByText("Invoice overdue")).toBeInTheDocument();
    expect(within(section).getByText("$616.00")).toBeInTheDocument();
    expect(within(section).getByText(/never charges a card/)).toBeInTheDocument();
    expect(within(section).getByRole("link", { name: "in_plan1" })).toHaveAttribute("href", "https://dashboard.stripe.com/invoices/in_plan1");
    expect(within(screen.getByRole("region", { name: "Membership" })).getByText("Nothing here needs a look.")).toBeInTheDocument();
  });

  it("says how much is at stake: the whole unpaid run, not one month, and only the rows still to look at", () => {
    const unpaid = (id: string, day: string) => ({ ...tx, invoiceId: id, day, keptCents: 0, invoiceStatus: "uncollectible" });
    const rows = [
      row("a", "2026-02-09", "paid", { transactions: [tx] }),
      row("b", "2026-03-09", "unpaid_behind", { needsAttention: true, transactions: [unpaid("in_2", "2026-03-09"), unpaid("in_3", "2026-04-09")] }),
      row("c", null, "unexpected", { needsAttention: true, expectedAmountCents: null, transactions: [{ ...tx, invoiceId: "in_4", billedCents: 23500, keptCents: 23500 }] }),
    ];
    const { rerender } = render(<BillingSchedule schedules={[schedule(rows)]} />);
    expect(screen.getByLabelText("At stake")).toHaveTextContent("2 rows need a look, $329.00 at stake");
    const table = screen.getByRole("region", { name: "Membership" });
    expect(within(table).getByText("$94.00")).toBeInTheDocument();
    expect(within(table).getByText("$235.00")).toBeInTheDocument();

    const ack: AckView = { reason: "dismissed", note: null, by: null, day: "2026-11-30", statusAtAck: "unpaid_behind", amountCentsAtAck: 9400, state: "applies" };
    rerender(<BillingSchedule schedules={[schedule(rows)]} acknowledgements={{ b: ack }} />);
    expect(screen.getByLabelText("At stake")).toHaveTextContent("1 row needs a look, $235.00 at stake");
  });

  it("gives each purchase its own figure when there are several, and none when nothing needs a look", () => {
    const event: PurchaseSchedule = { ...schedule([row("e", "2026-05-01", "missing_payment", { needsAttention: true, expectedAmountCents: 15000 })]), purchaseType: "event", label: "Spring Retreat", key: "k-ev" };
    render(<BillingSchedule schedules={[schedule([row("m", "2026-03-09", "missed", { needsAttention: true })]), event]} />);
    expect(screen.getByLabelText("At stake")).toHaveTextContent("2 rows need a look, $197.00 at stake");
    expect(within(screen.getByRole("region", { name: "Spring Retreat" })).getByText("1 row needs a look, $150.00 at stake")).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "Membership" })).getByText("1 row needs a look, $47.00 at stake")).toBeInTheDocument();
    cleanup();
    render(<BillingSchedule schedules={[schedule([row("a", "2026-02-09", "paid", { transactions: [tx] })])]} />);
    expect(screen.queryByLabelText("At stake")).not.toBeInTheDocument();
  });

  it("notes a purchase that has ended", () => {
    render(<BillingSchedule schedules={[{ ...schedule([row("a", "2026-02-09", "paid")]), end: "2026-03-20" }]} />);
    expect(screen.getByText("from 2026-01-09 to 2026-03-20")).toBeInTheDocument();
  });
});
