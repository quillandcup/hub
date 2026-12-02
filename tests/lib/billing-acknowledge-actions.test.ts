import { beforeEach, describe, expect, it, vi } from "vitest";
import { InMemoryDataset } from "@/lib/data/in-memory";
import { createInMemoryRepos } from "@/lib/data/repos";
import type { BillingOverview } from "@/lib/billing-reconciliation-loader";
import type { PurchaseSchedule, ScheduleRow } from "@/lib/billing-reconciliation";

const MEMBER = "mbr_AAAAAAAAAAA1";
const STAFF = "user-dana";
const NOTE = "Looked at Stripe and Kajabi, nothing fits";
const KEY = `${MEMBER}:event:evt_1:kp_1:1`;

const admin = vi.hoisted(() => ({ result: null as unknown, permission: "" }));
vi.mock("@/lib/admin-auth", () => ({
  requireActionPermission: async (permission: string) => {
    admin.permission = permission;
    return admin.result;
  },
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/analytics/server", () => ({ withAction: async (_action: string, run: () => Promise<unknown>) => run() }));

// What the overview says right now; each test sets it.
const overviewNow = vi.hoisted(() => ({ value: null as unknown }));
vi.mock("@/lib/billing-reconciliation-loader", () => ({ loadBillingOverview: async () => overviewNow.value }));

// The signed-in person's own repositories (the write) and the service ones (the overview's read) are different datasets, so the test can tell them apart.
let own: InMemoryDataset;
let service: InMemoryDataset;
vi.mock("@/lib/data/server", () => ({
  getRepos: async () => createInMemoryRepos(own),
  getServiceRepos: () => createInMemoryRepos(service),
}));

const { acknowledgeBillingRow, revokeBillingAcknowledgement } = await import("@/app/(admin)/admin/hygiene/reconciliation/actions");

const row = (extra: Partial<ScheduleRow> = {}): ScheduleRow => ({
  key: KEY,
  expectedDate: "2026-05-01",
  expectedAmountCents: 69700,
  month: "2026-05",
  status: "missing_payment",
  reason: "Bought, no Stripe payment",
  needsAttention: true,
  cause: null,
  transactions: [],
  currency: "usd",
  ...extra,
});
const schedule = (rows: ScheduleRow[]): PurchaseSchedule => ({ purchaseType: "event", label: "Seed Launch", memberId: MEMBER, start: null, end: null, notes: [], rows });
const setOverview = (rows: ScheduleRow[]) => {
  overviewNow.value = {
    schedules: [schedule(rows)],
    members: new Map([[MEMBER, { id: MEMBER, name: "Ada Example", displayName: null, status: "active" }]]),
    today: "2026-06-01",
    counts: { linkedMembers: 1, invoices: 1, charges: 0, subscriptions: 0, purchases: 1, unrecognisedKajabiCharges: 0 },
  } satisfies BillingOverview;
};
const stored = async () => (await createInMemoryRepos(own).billingAcknowledgements.activeFor(KEY));
const everyRow = () => own.billingAcknowledgements;

beforeEach(() => {
  admin.result = { ok: true, user: { id: STAFF }, roles: ["admin"] };
  admin.permission = "";
  own = new InMemoryDataset({ members: [{ id: MEMBER, name: "Ada Example" }] } as never);
  service = new InMemoryDataset({ members: [{ id: MEMBER, name: "Ada Example" }] } as never);
  setOverview([row()]);
});

describe("acknowledgeBillingRow", () => {
  it("asks for its own permission and refuses without it, writing nothing", async () => {
    admin.result = { ok: false, error: "Not authorized" };
    expect(await acknowledgeBillingRow({ rowKey: KEY, note: NOTE })).toEqual({ ok: false, error: "Not authorized" });
    expect(admin.permission).toBe("billing.reconciliation.acknowledge");
    expect(everyRow()).toEqual([]);
  });

  it("records a dismissal with its note, with the status, amount, member and kind of purchase taken from the server's row", async () => {
    expect(await acknowledgeBillingRow({ rowKey: KEY, note: "  Seed launch, promised  " })).toEqual({ ok: true });
    expect(await stored()).toMatchObject({
      rowKey: KEY,
      memberId: MEMBER,
      purchaseType: "event",
      reason: "other",
      note: "Seed launch, promised",
      statusAtAck: "missing_payment",
      amountCentsAtAck: 69700,
      acknowledgedBy: STAFF,
      revokedAt: null,
    });
  });

  it("never trusts a status, amount or member the client sends along", async () => {
    const forged = { rowKey: KEY, note: "n", status: "paid", amountCents: 1, memberId: "mbr_ZZZZZZZZZZZ9", statusAtAck: "paid" } as unknown as Parameters<typeof acknowledgeBillingRow>[0];
    expect(await acknowledgeBillingRow(forged)).toEqual({ ok: true });
    expect(await stored()).toMatchObject({ memberId: MEMBER, statusAtAck: "missing_payment", amountCentsAtAck: 69700 });
  });

  it("writes as the signed-in person's own client, not the service role", async () => {
    await acknowledgeBillingRow({ rowKey: KEY, note: NOTE });
    expect(own.billingAcknowledgements).toHaveLength(1);
    expect(service.billingAcknowledgements).toEqual([]);
  });

  it("rejects a row the overview does not list as needing a look", async () => {
    expect(await acknowledgeBillingRow({ rowKey: "mbr_AAAAAAAAAAA1:event:evt_1:other:1", note: NOTE })).toMatchObject({ ok: false, error: expect.stringContaining("not on the billing reconciliation page") });
    setOverview([row({ needsAttention: false, status: "paid" })]);
    expect(await acknowledgeBillingRow({ rowKey: KEY, note: NOTE })).toMatchObject({ ok: false });
    expect(everyRow()).toEqual([]);
  });

  it("refuses a row of another Stripe product, which the table cannot store yet, writing nothing", async () => {
    const otherKey = `${MEMBER}:other:sub_plan:2026-09`;
    overviewNow.value = { ...(overviewNow.value as BillingOverview), schedules: [{ ...schedule([row({ key: otherKey, status: "invoice_overdue" })]), purchaseType: "other" }] };
    expect(await acknowledgeBillingRow({ rowKey: otherKey, note: NOTE })).toEqual({ ok: false, error: expect.stringContaining("can't be dismissed yet") });
    expect(everyRow()).toEqual([]);
  });

  it("rejects a missing or odd key, a long note, and an empty or whitespace-only note", async () => {
    expect(await acknowledgeBillingRow({ rowKey: "", note: NOTE })).toEqual({ ok: false, error: "Row not found." });
    expect(await acknowledgeBillingRow({ rowKey: "k".repeat(301), note: NOTE })).toEqual({ ok: false, error: "Row not found." });
    expect(await acknowledgeBillingRow({ rowKey: KEY, note: "x".repeat(501) })).toMatchObject({ ok: false, error: expect.stringContaining("500") });
    const noNote = { error: "Add a note saying why nothing fits.", ok: false };
    expect(await acknowledgeBillingRow({ rowKey: KEY, note: "   " })).toEqual(noNote);
    expect(await acknowledgeBillingRow({ rowKey: KEY, note: "" })).toEqual(noNote);
    expect(await acknowledgeBillingRow({ rowKey: KEY, note: null })).toEqual(noNote);
    expect(await acknowledgeBillingRow({ rowKey: KEY })).toEqual(noNote);
    expect(everyRow()).toEqual([]);
    expect(await acknowledgeBillingRow({ rowKey: KEY, note: "Cash at the retreat" })).toEqual({ ok: true });
  });

  it("ignores a reason sent along: a dismissal is always stored as one, whatever the client says", async () => {
    const sneaky = { rowKey: KEY, note: NOTE, reason: "comp" } as unknown as Parameters<typeof acknowledgeBillingRow>[0];
    expect(await acknowledgeBillingRow(sneaky)).toEqual({ ok: true });
    expect(await stored()).toMatchObject({ reason: "other" });
  });

  it("is idempotent: marking the same thing again changes nothing", async () => {
    await acknowledgeBillingRow({ rowKey: KEY, note: "n" });
    const before = structuredClone(everyRow());
    expect(await acknowledgeBillingRow({ rowKey: KEY, note: "n" })).toEqual({ ok: true });
    expect(everyRow()).toEqual(before);
  });

  it("replaces a dismissal with another note: the old one is kept as revoked, with who", async () => {
    await acknowledgeBillingRow({ rowKey: KEY, note: "first" });
    expect(await acknowledgeBillingRow({ rowKey: KEY, note: "second" })).toEqual({ ok: true });
    expect(everyRow().map((r) => [r.note, r.revoked_at !== null, r.revoked_by])).toEqual([
      ["first", true, STAFF],
      ["second", false, null],
    ]);
    expect(await stored()).toMatchObject({ note: "second" });
  });

  it("dismissing again over a mark made with an old reason replaces it with a plain dismissal, the old one kept as revoked", async () => {
    own.billingAcknowledgements.push({
      id: "brak_old", row_key: KEY, member_id: MEMBER, purchase_type: "event", reason: "comp", note: NOTE, status_at_ack: "missing_payment", amount_cents_at_ack: 69700,
      acknowledged_by: STAFF, acknowledged_at: "2026-11-27T15:00:00Z", revoked_by: null, revoked_at: null,
    } as never);
    expect(await acknowledgeBillingRow({ rowKey: KEY, note: NOTE })).toEqual({ ok: true });
    expect(everyRow().map((r) => [r.reason, r.revoked_at !== null])).toEqual([["comp", true], ["other", false]]);
  });

  it("dismisses again a row whose amount grew since, recording what it is now", async () => {
    await acknowledgeBillingRow({ rowKey: KEY, note: NOTE });
    setOverview([row({ expectedAmountCents: 99700 })]);
    expect(await acknowledgeBillingRow({ rowKey: KEY, note: NOTE })).toEqual({ ok: true });
    expect(everyRow()).toHaveLength(2);
    expect(await stored()).toMatchObject({ statusAtAck: "missing_payment", amountCentsAtAck: 99700 });
  });

  it("says so when the save fails, without the database's words", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    own.members = [];
    expect(await acknowledgeBillingRow({ rowKey: KEY, note: NOTE })).toEqual({ ok: false, error: "Couldn't save." });
    spy.mockRestore();
  });
});

describe("revokeBillingAcknowledgement", () => {
  it("asks for its own permission and refuses without it, changing nothing", async () => {
    await acknowledgeBillingRow({ rowKey: KEY, note: NOTE });
    admin.result = { ok: false, error: "Not authorized" };
    expect(await revokeBillingAcknowledgement({ rowKey: KEY })).toEqual({ ok: false, error: "Not authorized" });
    expect(admin.permission).toBe("billing.reconciliation.acknowledge");
    expect(await stored()).not.toBeNull();
  });

  it("revokes, keeping who and when, and the row can be marked again", async () => {
    await acknowledgeBillingRow({ rowKey: KEY, note: NOTE });
    admin.result = { ok: true, user: { id: "user-eve" }, roles: ["admin"] };
    expect(await revokeBillingAcknowledgement({ rowKey: KEY })).toEqual({ ok: true });
    expect(await stored()).toBeNull();
    expect(everyRow()).toHaveLength(1);
    expect(everyRow()[0]).toMatchObject({ acknowledged_by: STAFF, revoked_by: "user-eve" });
    expect(everyRow()[0].revoked_at).toBeTruthy();
    expect(await acknowledgeBillingRow({ rowKey: KEY, note: NOTE })).toEqual({ ok: true });
    expect(await stored()).toMatchObject({ reason: "other" });
  });

  it("treats nothing to undo as done, and rejects an empty key", async () => {
    expect(await revokeBillingAcknowledgement({ rowKey: KEY })).toEqual({ ok: true });
    expect(await revokeBillingAcknowledgement({ rowKey: "" })).toEqual({ ok: false, error: "Row not found." });
    expect(everyRow()).toEqual([]);
  });
});
