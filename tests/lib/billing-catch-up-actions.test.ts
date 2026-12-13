import { beforeEach, describe, expect, it, vi } from "vitest";
import { InMemoryDataset } from "@/lib/data/in-memory";
import { createInMemoryRepos } from "@/lib/data/repos";
import type { BillingOverview } from "@/lib/billing-reconciliation-loader";
import type { PurchaseSchedule, ScheduleRow } from "@/lib/billing-reconciliation";

const MEMBER = "mbr_AAAAAAAAAAA1";
const STAFF = "user-dana";

const admin = vi.hoisted(() => ({ result: null as unknown, permission: "" }));
vi.mock("@/lib/admin-auth", () => ({
  requireActionPermission: async (permission: string) => {
    admin.permission = permission;
    return admin.result;
  },
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/analytics/server", () => ({ withAction: async (_action: string, run: () => Promise<unknown>) => run() }));

const overviewNow = vi.hoisted(() => ({ value: null as unknown }));
vi.mock("@/lib/billing-reconciliation-loader", () => ({ loadBillingOverview: async () => overviewNow.value }));

// The signed-in person's own repositories (the write) and the service ones (the overview's read) are different datasets.
let own: InMemoryDataset;
let service: InMemoryDataset;
vi.mock("@/lib/data/server", () => ({
  getRepos: async () => createInMemoryRepos(own),
  getServiceRepos: () => createInMemoryRepos(service),
}));

const { confirmCatchUp, removeCatchUpLink } = await import("@/app/(admin)/admin/hygiene/reconciliation/actions");

const suggestion = {
  settlingInvoiceId: "in_catch",
  settlingDay: "2026-07-16",
  settlingCents: 9400,
  invoices: [
    { invoiceId: "in_may", day: "2026-05-11", billedCents: 4700, status: "open" },
    { invoiceId: "in_jun", day: "2026-06-11", billedCents: 4700, status: "open" },
  ],
};
const row = (extra: Partial<ScheduleRow> = {}): ScheduleRow => ({
  key: `${MEMBER}:membership:2026-07`,
  expectedDate: null,
  expectedAmountCents: null,
  month: "2026-07",
  status: "unexpected",
  reason: "$94.00 was paid on 2026-07-16 and matches no billing day.",
  needsAttention: true,
  cause: null,
  transactions: [],
  currency: "usd",
  catchUpSuggestion: suggestion,
  ...extra,
});
const setOverview = (rows: ScheduleRow[], purchaseType: PurchaseSchedule["purchaseType"] = "membership") => {
  const schedule: PurchaseSchedule = { purchaseType, label: "Membership", memberId: MEMBER, start: null, end: null, notes: [], rows };
  overviewNow.value = {
    schedules: [schedule],
    members: new Map([[MEMBER, { id: MEMBER, name: "Ada Example", displayName: null, status: "active" }]]),
    today: "2026-08-01",
    counts: { linkedMembers: 1, invoices: 1, charges: 0, subscriptions: 0, purchases: 0, unrecognisedKajabiCharges: 0 },
  } satisfies BillingOverview;
};
const stored = () => own.billingSettlements;

beforeEach(() => {
  admin.result = { ok: true, user: { id: STAFF }, roles: ["admin"] };
  admin.permission = "";
  own = new InMemoryDataset({ members: [{ id: MEMBER, name: "Ada Example" }] } as never);
  service = new InMemoryDataset({ members: [{ id: MEMBER, name: "Ada Example" }] } as never);
  setOverview([row()]);
});

describe("confirmCatchUp", () => {
  it("asks for the acknowledge permission and refuses without it, writing nothing", async () => {
    admin.result = { ok: false, error: "Not authorized" };
    expect(await confirmCatchUp({ memberId: MEMBER, settlingInvoiceId: "in_catch" })).toEqual({ ok: false, error: "Not authorized" });
    expect(admin.permission).toBe("billing.reconciliation.acknowledge");
    expect(stored()).toEqual([]);
  });

  it("records one link per collected invoice, with who and the amounts, as the signed-in person's own client", async () => {
    expect(await confirmCatchUp({ memberId: MEMBER, settlingInvoiceId: "in_catch" })).toEqual({ ok: true });
    expect(stored().map((r) => [r.settling_invoice_id, r.settled_invoice_id, r.settling_amount_cents, r.settled_amount_cents, r.confirmed_by, r.member_id, r.revoked_at])).toEqual([
      ["in_catch", "in_may", 9400, 4700, STAFF, MEMBER, null],
      ["in_catch", "in_jun", 9400, 4700, STAFF, MEMBER, null],
    ]);
    expect(service.billingSettlements).toEqual([]);
  });

  it("takes the invoices from the server's suggestion, never from the request", async () => {
    const forged = { memberId: MEMBER, settlingInvoiceId: "in_catch", invoices: ["in_other"], settledInvoiceId: "in_other" } as unknown as Parameters<typeof confirmCatchUp>[0];
    expect(await confirmCatchUp(forged)).toEqual({ ok: true });
    expect(stored().map((r) => r.settled_invoice_id)).toEqual(["in_may", "in_jun"]);
  });

  it("refuses an invoice the Hub does not suggest, another member's, or a non-membership schedule, writing nothing", async () => {
    expect(await confirmCatchUp({ memberId: MEMBER, settlingInvoiceId: "in_other" })).toMatchObject({ ok: false, error: expect.stringContaining("no longer suggests") });
    expect(await confirmCatchUp({ memberId: "mbr_AAAAAAAAAAA2", settlingInvoiceId: "in_catch" })).toMatchObject({ ok: false });
    setOverview([row()], "event");
    expect(await confirmCatchUp({ memberId: MEMBER, settlingInvoiceId: "in_catch" })).toMatchObject({ ok: false });
    setOverview([row({ catchUpSuggestion: undefined })]);
    expect(await confirmCatchUp({ memberId: MEMBER, settlingInvoiceId: "in_catch" })).toMatchObject({ ok: false });
    expect(stored()).toEqual([]);
  });

  it("rejects an empty, odd or too long invoice id or member", async () => {
    expect(await confirmCatchUp({ memberId: MEMBER, settlingInvoiceId: "" })).toEqual({ ok: false, error: "Invoice not found." });
    expect(await confirmCatchUp({ memberId: MEMBER, settlingInvoiceId: "i".repeat(101) })).toEqual({ ok: false, error: "Invoice not found." });
    expect(await confirmCatchUp({ memberId: "", settlingInvoiceId: "in_catch" })).toEqual({ ok: false, error: "Invoice not found." });
    expect(stored()).toEqual([]);
  });

  it("says so when someone confirmed one of the invoices in the meantime", async () => {
    createInMemoryRepos(own).billingSettlements.addAll([{ memberId: MEMBER, settlingInvoiceId: "in_other", settledInvoiceId: "in_jun", settlingAmountCents: 4700, settledAmountCents: 4700, confirmedBy: "user-eve" }]);
    expect(await confirmCatchUp({ memberId: MEMBER, settlingInvoiceId: "in_catch" })).toEqual({ ok: false, error: expect.stringContaining("Someone just confirmed") });
    expect(stored()).toHaveLength(1);
  });

  it("says so when the save fails, without the database's words", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    own.members = [];
    expect(await confirmCatchUp({ memberId: MEMBER, settlingInvoiceId: "in_catch" })).toEqual({ ok: false, error: "Couldn't save." });
    spy.mockRestore();
  });
});

describe("removeCatchUpLink", () => {
  it("asks for the acknowledge permission and refuses without it, changing nothing", async () => {
    await confirmCatchUp({ memberId: MEMBER, settlingInvoiceId: "in_catch" });
    admin.result = { ok: false, error: "Not authorized" };
    expect(await removeCatchUpLink({ settlingInvoiceId: "in_catch" })).toEqual({ ok: false, error: "Not authorized" });
    expect(admin.permission).toBe("billing.reconciliation.acknowledge");
    expect(stored().every((r) => r.revoked_at === null)).toBe(true);
  });

  it("undoes every link of the catch-up invoice, keeping who and when, and it can be confirmed again", async () => {
    await confirmCatchUp({ memberId: MEMBER, settlingInvoiceId: "in_catch" });
    admin.result = { ok: true, user: { id: "user-eve" }, roles: ["admin"] };
    expect(await removeCatchUpLink({ settlingInvoiceId: "in_catch" })).toEqual({ ok: true });
    expect(stored().map((r) => [r.confirmed_by, r.revoked_by])).toEqual([
      [STAFF, "user-eve"],
      [STAFF, "user-eve"],
    ]);
    expect(await confirmCatchUp({ memberId: MEMBER, settlingInvoiceId: "in_catch" })).toEqual({ ok: true });
    expect(stored()).toHaveLength(4);
  });

  it("treats nothing to remove as done, and rejects an empty id", async () => {
    expect(await removeCatchUpLink({ settlingInvoiceId: "in_catch" })).toEqual({ ok: true });
    expect(await removeCatchUpLink({ settlingInvoiceId: "" })).toEqual({ ok: false, error: "Invoice not found." });
  });

  it("says so when the undo fails", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    own.billingSettlements = null as never;
    expect(await removeCatchUpLink({ settlingInvoiceId: "in_catch" })).toEqual({ ok: false, error: "Couldn't remove the link." });
    spy.mockRestore();
  });
});
