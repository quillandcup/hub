import { fetchAllRows } from "@/lib/supabase/paginate";
import { clock } from "@/lib/clock";
import { isNotMemberReason, type NotMemberReason, type StripeCustomerDecision } from "@/lib/stripe-customer-decisions";
import type { Db, Row } from "./db";
import type { InMemoryDataset } from "./in-memory";
import { compareText } from "./query";

/** What staff decide; the repository fills in the id and when. `member` carries the owner, `not_member` the reason. */
export type NewStripeCustomerDecision = { stripeCustomerId: string; decidedBy: string | null; note: string | null } & (
  | { kind: "member"; memberId: string }
  | { kind: "not_member"; reason: NotMemberReason }
);

/** The customer already has a decision (one per Stripe customer): undo it first. */
export class StripeCustomerDecisionConflict extends Error {}

/**
 * Staff decisions about Stripe customers no member matched (`stripe_customer_decisions`,
 * docs/architecture/REVENUE_INSIGHT.md, "Unmatched Stripe customers"): the customer belongs to a member, or is not a
 * member. Local data, admin and assistant only (row-level security): the matcher's callers read it with the service role
 * after their own permission check, while a decision or an undo goes through the signed-in person's own `getRepos()` so the
 * audit log names them. A decision is made or undone, never edited. Every method throws on a database error.
 */
export interface StripeCustomerDecisionRepository {
  /** Every decision, ordered by Stripe customer id. Paginated. */
  all(): Promise<StripeCustomerDecision[]>;
  /** Records a decision. Throws `StripeCustomerDecisionConflict` when the customer already has one. */
  add(input: NewStripeCustomerDecision): Promise<void>;
  /** Undoes the customer's decision. Returns whether there was one. */
  remove(stripeCustomerId: string): Promise<boolean>;
  /** A member merge: moves the source's decisions (customers it owns) to the target. Returns how many changed. */
  moveMember(fromMemberId: string, toMemberId: string): Promise<number>;
}

type DecisionRow = Row<"stripe_customer_decisions">;

function toRecord(row: DecisionRow): StripeCustomerDecision {
  const base = { id: row.id, stripeCustomerId: row.stripe_customer_id, memberId: row.member_id, note: row.note, decidedBy: row.decided_by, decidedAt: row.decided_at };
  // The check constraints hold kind and reason to these sets.
  return row.kind === "member" ? { ...base, kind: "member", reason: null } : { ...base, kind: "not_member", reason: isNotMemberReason(row.reason) ? row.reason : "other" };
}

const columns = (input: NewStripeCustomerDecision) => ({
  stripe_customer_id: input.stripeCustomerId,
  kind: input.kind,
  member_id: input.kind === "member" ? input.memberId : null,
  reason: input.kind === "not_member" ? input.reason : null,
  note: input.note,
  decided_by: input.decidedBy,
});

export class SupabaseStripeCustomerDecisionRepository implements StripeCustomerDecisionRepository {
  constructor(private readonly db: Db) {}

  async all() {
    const rows = await fetchAllRows<DecisionRow>((from, to) => this.db.from("stripe_customer_decisions").select("*").order("stripe_customer_id").range(from, to));
    return rows.map(toRecord);
  }

  async add(input: NewStripeCustomerDecision) {
    const { error } = await this.db.from("stripe_customer_decisions").insert(columns(input));
    // 23505: the unique constraint on the Stripe customer id.
    if (error?.code === "23505") throw new StripeCustomerDecisionConflict(error.message);
    if (error) throw new Error(error.message);
  }

  async remove(stripeCustomerId: string) {
    const { data, error } = await this.db.from("stripe_customer_decisions").delete().eq("stripe_customer_id", stripeCustomerId).select("id");
    if (error) throw new Error(error.message);
    return (data ?? []).length > 0;
  }

  async moveMember(fromMemberId: string, toMemberId: string) {
    const { data, error } = await this.db.from("stripe_customer_decisions").update({ member_id: toMemberId }).eq("member_id", fromMemberId).select("id");
    if (error) throw new Error(error.message);
    return (data ?? []).length;
  }
}

/** In-memory twin over an `InMemoryDataset`, holding the table's constraints so a test sees the same refusals. */
export class InMemoryStripeCustomerDecisionRepository implements StripeCustomerDecisionRepository {
  constructor(private readonly data: InMemoryDataset) {}

  async all() {
    return [...this.data.stripeCustomerDecisions].sort((a, b) => compareText(a.stripe_customer_id, b.stripe_customer_id)).map(toRecord);
  }

  async add(input: NewStripeCustomerDecision) {
    const check = (constraint: string): never => {
      throw new Error(`new row for relation "stripe_customer_decisions" violates check constraint "${constraint}"`);
    };
    if (input.stripeCustomerId.trim() === "") check("stripe_customer_decisions_stripe_customer_id_check");
    if (input.kind === "member" && !this.data.members.some((m) => m.id === input.memberId)) {
      throw new Error('insert or update on table "stripe_customer_decisions" violates foreign key constraint "stripe_customer_decisions_member_id_fkey"');
    }
    if (input.kind === "not_member" && !isNotMemberReason(input.reason)) check("stripe_customer_decisions_reason_check");
    if (input.kind === "not_member" && input.reason === "other" && !input.note?.trim()) check("stripe_customer_decisions_other_needs_note");
    if (input.note && input.note.length > 500) check("stripe_customer_decisions_note_check");
    if (this.data.stripeCustomerDecisions.some((r) => r.stripe_customer_id === input.stripeCustomerId)) {
      throw new StripeCustomerDecisionConflict('duplicate key value violates unique constraint "stripe_customer_decisions_one_per_customer"');
    }
    this.data.stripeCustomerDecisions.push({
      id: `scdc_${String(this.data.stripeCustomerDecisions.length + 1).padStart(12, "A")}`,
      ...columns(input),
      decided_at: new Date(clock.now()).toISOString(),
    });
  }

  async remove(stripeCustomerId: string) {
    const before = this.data.stripeCustomerDecisions.length;
    this.data.stripeCustomerDecisions = this.data.stripeCustomerDecisions.filter((r) => r.stripe_customer_id !== stripeCustomerId);
    return this.data.stripeCustomerDecisions.length < before;
  }

  async moveMember(fromMemberId: string, toMemberId: string) {
    let changed = 0;
    this.data.stripeCustomerDecisions = this.data.stripeCustomerDecisions.map((row) => {
      if (row.member_id !== fromMemberId) return row;
      changed++;
      return { ...row, member_id: toMemberId };
    });
    return changed;
  }
}
