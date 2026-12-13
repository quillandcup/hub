import { fetchAllRows } from "@/lib/supabase/paginate";
import { clock } from "@/lib/clock";
import type { Db, Row } from "./db";
import type { InMemoryDataset } from "./in-memory";
import { compareText } from "./query";

/** A link staff confirmed: the paid invoice made by hand `settlingInvoiceId` collected the unpaid invoice `settledInvoiceId`. */
export interface SettlementRecord {
  memberId: string;
  settlingInvoiceId: string;
  settledInvoiceId: string;
  /** What the hand-made invoice kept and what the settled invoice billed, in cents, when staff confirmed. */
  settlingAmountCents: number;
  settledAmountCents: number;
  confirmedBy: string | null;
  confirmedAt: string;
}

/** What staff confirm; the repository fills in who and when from the caller. */
export interface NewSettlement {
  memberId: string;
  settlingInvoiceId: string;
  settledInvoiceId: string;
  settlingAmountCents: number;
  settledAmountCents: number;
  confirmedBy: string | null;
}

/** One of the invoices already has an active link (one catch-up invoice at a time per settled invoice). */
export class SettlementConflict extends Error {}

/**
 * Links between a catch-up invoice and the invoices it collected (`billing_settlements`,
 * docs/architecture/BILLING_RECONCILIATION.md, "Catch-up invoices"): Stripe records none, the reconciliation only suggests
 * them, and a link staff confirmed here is what changes the schedule. Local data, admin only (row-level security): the
 * server's service role reads them for the overview, an admin's own client writes, so the audit log names the person.
 * Undone, never deleted: undoing sets `revoked_at` and `revoked_by`, and confirming again is a new row. Stripe ids are
 * soft references. Every method throws on a database error.
 */
export interface BillingSettlementRepository {
  /** Every active link, ordered by settled invoice. Paginated. */
  active(): Promise<SettlementRecord[]>;
  /** The active links of one member. */
  activeOfMember(memberId: string): Promise<SettlementRecord[]>;
  /** Confirms links, all or none (one insert). Throws `SettlementConflict` when a settled invoice already has an active one. */
  addAll(inputs: NewSettlement[]): Promise<void>;
  /** Undoes the active links of one catch-up invoice as `revokedBy`. Returns how many there were. */
  revokeCatchUp(settlingInvoiceId: string, revokedBy: string): Promise<number>;
}

type SettlementRow = Row<"billing_settlements">;

function toRecord(row: SettlementRow): SettlementRecord {
  return {
    memberId: row.member_id,
    settlingInvoiceId: row.settling_invoice_id,
    settledInvoiceId: row.settled_invoice_id,
    settlingAmountCents: row.settling_amount_cents,
    settledAmountCents: row.settled_amount_cents,
    confirmedBy: row.confirmed_by,
    confirmedAt: row.confirmed_at,
  };
}

const toInsert = (input: NewSettlement) => ({
  member_id: input.memberId,
  settling_invoice_id: input.settlingInvoiceId,
  settled_invoice_id: input.settledInvoiceId,
  settling_amount_cents: input.settlingAmountCents,
  settled_amount_cents: input.settledAmountCents,
  confirmed_by: input.confirmedBy,
});

export class SupabaseBillingSettlementRepository implements BillingSettlementRepository {
  constructor(private readonly db: Db) {}

  async active() {
    const rows = await fetchAllRows<SettlementRow>((from, to) => this.db.from("billing_settlements").select("*").is("revoked_at", null).order("settled_invoice_id").order("id").range(from, to));
    return rows.map(toRecord);
  }

  async activeOfMember(memberId: string) {
    const { data, error } = await this.db.from("billing_settlements").select("*").eq("member_id", memberId).is("revoked_at", null).order("settled_invoice_id").limit(1000);
    if (error) throw new Error(error.message);
    return (data ?? []).map(toRecord);
  }

  async addAll(inputs: NewSettlement[]) {
    if (inputs.length === 0) return;
    const { error } = await this.db.from("billing_settlements").insert(inputs.map(toInsert));
    // 23505: the partial unique index on the active settled invoice.
    if (error?.code === "23505") throw new SettlementConflict(error.message);
    if (error) throw new Error(error.message);
  }

  async revokeCatchUp(settlingInvoiceId: string, revokedBy: string) {
    const { data, error } = await this.db
      .from("billing_settlements")
      .update({ revoked_at: new Date(clock.now()).toISOString(), revoked_by: revokedBy })
      .eq("settling_invoice_id", settlingInvoiceId)
      .is("revoked_at", null)
      .select("id");
    if (error) throw new Error(error.message);
    return (data ?? []).length;
  }
}

/** In-memory twin over an `InMemoryDataset`; it holds the table's constraints. */
export class InMemoryBillingSettlementRepository implements BillingSettlementRepository {
  constructor(private readonly data: InMemoryDataset) {}

  private activeRows() {
    return this.data.billingSettlements.filter((r) => !r.revoked_at);
  }

  async active() {
    return this.activeRows()
      .sort((a, b) => compareText(a.settled_invoice_id, b.settled_invoice_id) || compareText(a.id, b.id))
      .map(toRecord);
  }

  async activeOfMember(memberId: string) {
    return (await this.active()).filter((r) => r.memberId === memberId);
  }

  async addAll(inputs: NewSettlement[]) {
    for (const input of inputs) {
      if (!this.data.members.some((m) => m.id === input.memberId)) throw new Error('insert or update on table "billing_settlements" violates foreign key constraint "billing_settlements_member_id_fkey"');
      if (input.settlingInvoiceId === input.settledInvoiceId) throw new Error('new row for relation "billing_settlements" violates check constraint "billing_settlements_distinct_invoices"');
    }
    const settled = inputs.map((i) => i.settledInvoiceId);
    if (new Set(settled).size !== settled.length || this.activeRows().some((r) => settled.includes(r.settled_invoice_id))) {
      throw new SettlementConflict('duplicate key value violates unique constraint "billing_settlements_one_active"');
    }
    for (const input of inputs) {
      this.data.billingSettlements.push({
        id: `bset_${String(this.data.billingSettlements.length + 1).padStart(12, "A")}`,
        member_id: input.memberId,
        settling_invoice_id: input.settlingInvoiceId,
        settled_invoice_id: input.settledInvoiceId,
        settling_amount_cents: input.settlingAmountCents,
        settled_amount_cents: input.settledAmountCents,
        confirmed_by: input.confirmedBy,
        confirmed_at: new Date(clock.now()).toISOString(),
        revoked_by: null,
        revoked_at: null,
      });
    }
  }

  async revokeCatchUp(settlingInvoiceId: string, revokedBy: string) {
    const rows = this.activeRows().filter((r) => r.settling_invoice_id === settlingInvoiceId);
    for (const row of rows) {
      row.revoked_at = new Date(clock.now()).toISOString();
      row.revoked_by = revokedBy;
    }
    return rows.length;
  }
}
