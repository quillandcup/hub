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

import BillingOverview from "@/app/(admin)/admin/hygiene/reconciliation/BillingOverview";
import type { BillingOverview as Overview } from "@/lib/billing-reconciliation-loader";
import type { PurchaseSchedule, ScheduleRow } from "@/lib/billing-reconciliation";

afterEach(cleanup);

const ids = ["mbr_AAAAAAAAAAA1", "mbr_AAAAAAAAAAA2", "mbr_AAAAAAAAAAA3", "mbr_AAAAAAAAAAA4", "mbr_AAAAAAAAAAA5"];
const names = ["Ada", "Bea", "Cy", "Di", "Ed"];
const row = (key: string, status: ScheduleRow["status"], expectedDate: string | null): ScheduleRow => ({
  key,
  expectedDate,
  expectedAmountCents: 4700,
  month: "2026-12",
  status,
  reason: `reason ${key}`,
  needsAttention: true,
  cause: "program",
  transactions: [],
  currency: "usd",
});
const schedule = (memberId: string, r: ScheduleRow): PurchaseSchedule => ({ purchaseType: "membership", label: "Membership", key: `${memberId}:m`, memberId, start: null, end: null, notes: [], rows: [r] });

const overview = (rows: ScheduleRow[]): Overview => ({
  schedules: rows.map((r, i) => schedule(ids[i], r)),
  members: new Map(rows.map((_, i) => [ids[i], { id: ids[i], name: `${names[i]} Example`, displayName: null, status: "active" }])),
  today: "2026-12-01",
  counts: { linkedMembers: 5, invoices: 9, charges: 0, subscriptions: 5, purchases: 0, unrecognisedKajabiCharges: 0 },
});

const table = () => screen.getAllByRole("table")[0];
const bodyRows = () => within(table()).getAllByRole("row").slice(1);
const ageCells = () => bodyRows().map((r) => within(r).getAllByRole("cell")[5].textContent);

describe("Age / when column for the pause and program rows", () => {
  it("shows when each status matters, never Today or a since date for a date that is ahead", () => {
    render(
      <BillingOverview
        overview={overview([
          row("early", "pause_resumes_early", "2026-12-07"),
          row("late", "pause_resumes_late", "2026-12-14"),
          row("none", "pause_no_resume", null),
          row("ended", "pause_program_ended", "2026-11-21"),
          row("far", "pause_resumes_early", "2027-10-26"),
        ])}
      />
    );
    expect(within(table()).getByRole("columnheader", { name: /^Age \/ when/ })).toBeInTheDocument();
    expect([...ageCells()].sort()).toEqual(
      ["Billing resumes in 329 days (10/26)", "Billing resumes in 6 days (12/7)", "No resume date", "Program ended 10 days ago (11/21)", "Program ends in 13 days (12/14)"].sort()
    );
    for (const cell of ageCells()) {
      expect(cell).not.toContain("Today");
      expect(cell).not.toContain("since");
    }
  });

  it("starts with the closest date first, past dates before it, and no date last", () => {
    render(
      <BillingOverview
        overview={overview([
          row("far", "pause_resumes_early", "2027-03-01"),
          row("none", "pause_no_resume", null),
          row("ended", "pause_program_ended", "2026-11-01"),
          row("soon", "pause_resumes_early", "2026-12-03"),
          row("mid", "pause_resumes_late", "2026-12-20"),
        ])}
      />
    );
    expect(ageCells()).toEqual(["Program ended 30 days ago (11/1)", "Billing resumes in 2 days (12/3)", "Program ends in 19 days (12/20)", "Billing resumes in 90 days (3/1)", "No resume date"]);
  });

  it("sorts the column by that number, so the future rows do not tie", async () => {
    const user = userEvent.setup();
    render(
      <BillingOverview
        overview={overview([row("far", "pause_resumes_early", "2027-03-01"), row("soon", "pause_resumes_early", "2026-12-03"), row("mid", "pause_resumes_late", "2026-12-20"), row("ended", "pause_program_ended", "2026-11-01")])}
      />
    );
    const header = within(table()).getByRole("columnheader", { name: /^Age/ });
    await user.click(within(header).getByRole("button"));
    expect(ageCells()).toEqual(["Billing resumes in 90 days (3/1)", "Program ends in 19 days (12/20)", "Billing resumes in 2 days (12/3)", "Program ended 30 days ago (11/1)"]);
  });

  it("leaves another status as its age with the since date", () => {
    render(<BillingOverview overview={overview([row("k", "missed", "2026-11-21")])} />);
    expect(ageCells()).toEqual(["10 dayssince 2026-11-21"]);
  });
});
