import { describe, expect, it } from "vitest";
import { moneyAtStake, openBillingIssueTotals } from "@/lib/billing-issue-totals";
import type { BillingOverview } from "@/lib/billing-reconciliation-loader";

describe("moneyAtStake", () => {
  it("joins one figure per currency", () => {
    expect(moneyAtStake([{ currency: "usd", cents: 4700 }, { currency: "eur", cents: 2000 }])).toBe("$47.00 + €20.00");
  });

  it("says $0.00 when nothing is at stake", () => {
    expect(moneyAtStake([])).toBe("$0.00");
  });
});

describe("openBillingIssueTotals", () => {
  it("reports no rows and the invoice count for an overview with nothing to line up", () => {
    const overview = { schedules: [], members: new Map(), today: "2026-05-20", counts: { invoices: 0 } } as unknown as BillingOverview;
    expect(openBillingIssueTotals(overview)).toEqual({ invoices: 0, rows: 0, members: 0, money: "$0.00", pausePrograms: 0 });
  });
});
