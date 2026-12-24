import { fetchAllRows } from "@/lib/supabase/paginate";
import { clock } from "@/lib/clock";
import { isSponsorKind, isSponsoredCovers, type SponsoredAccess, type SponsoredAccessInput } from "@/lib/sponsored-access";
import type { Db, Row } from "./db";
import type { InMemoryDataset } from "./in-memory";
import { compareText } from "./query";

/**
 * Who paid for a member's access when the member did not (`sponsored_access`, docs/architecture/BILLING_RECONCILIATION.md,
 * "Sponsored access"). Local data, admin and assistant only (row-level security): the server's service role reads it for the billing
 * reconciliation, an admin's own client writes, so the audit log names the person. Every method throws on a database error.
 */
export interface SponsoredAccessRepository {
  /** Every row, ordered by member, then the first day covered (purchases, with no day, last), then id. Paginated. */
  all(): Promise<SponsoredAccess[]>;
  /** One member's rows, newest period first (purchases after the periods). */
  ofMember(memberId: string): Promise<SponsoredAccess[]>;
  byId(id: string): Promise<SponsoredAccess | null>;
  /** The rows that cover one event (`covers = 'event'` with this `event_id`), every member's: the comped and gifted tickets. Oldest first. */
  ofEvent(eventId: string): Promise<SponsoredAccess[]>;
  /** Every row that covers an event (with an `event_id`), every event's and member's. Paginated. For the billing reconciliation and the event rosters. */
  allEventRows(): Promise<SponsoredAccess[]>;
  /** Records a row for the member as `createdBy`; returns its id. */
  add(memberId: string, input: SponsoredAccessInput, createdBy: string | null): Promise<string>;
  /** Replaces what staff entered. Returns whether the row exists. */
  update(id: string, input: SponsoredAccessInput): Promise<boolean>;
  /** Sets the last day a membership period covers. Returns whether the row exists. */
  end(id: string, endsOn: string): Promise<boolean>;
  /** Removes a row. Returns whether there was one. */
  remove(id: string): Promise<boolean>;
  /**
   * A member merge: moves the source's rows to the target and makes the target the giver of what the source gave.
   * A gift between the two (one gave the other) would make the target its own giver, which the database refuses, so
   * those rows keep their kind and lose the giver link, as deleting the giver would have done. Returns how many rows changed.
   */
  moveMember(fromMemberId: string, toMemberId: string): Promise<number>;
}

type SponsoredRow = Row<"sponsored_access">;

function toRecord(row: SponsoredRow): SponsoredAccess {
  return {
    id: row.id,
    memberId: row.member_id,
    // The check constraints hold these to the sets below.
    covers: isSponsoredCovers(row.covers) ? row.covers : "membership",
    startsOn: row.starts_on,
    endsOn: row.ends_on,
    kajabiPurchaseId: row.kajabi_purchase_id,
    eventId: row.event_id,
    kind: isSponsorKind(row.kind) ? row.kind : "comped",
    giverMemberId: row.giver_member_id,
    inExchangeFor: row.in_exchange_for,
    note: row.note,
    createdBy: row.created_by,
    createdAt: row.created_at,
  };
}

const columns = (input: SponsoredAccessInput) => ({
  covers: input.covers,
  starts_on: input.startsOn,
  ends_on: input.endsOn,
  kajabi_purchase_id: input.kajabiPurchaseId,
  event_id: input.eventId,
  kind: input.kind,
  giver_member_id: input.giverMemberId,
  in_exchange_for: input.inExchangeFor,
  note: input.note,
});

/** Newest period first, then purchases, then id: one member's list. */
const byNewest = (a: SponsoredAccess, b: SponsoredAccess) =>
  compareText(b.startsOn ?? "", a.startsOn ?? "") || compareText(a.id, b.id);

export class SupabaseSponsoredAccessRepository implements SponsoredAccessRepository {
  constructor(private readonly db: Db) {}

  async all() {
    const rows = await fetchAllRows<SponsoredRow>((from, to) =>
      this.db.from("sponsored_access").select("*").order("member_id").order("starts_on", { nullsFirst: false }).order("id").range(from, to)
    );
    return rows.map(toRecord);
  }

  async ofMember(memberId: string) {
    const rows = await fetchAllRows<SponsoredRow>((from, to) => this.db.from("sponsored_access").select("*").eq("member_id", memberId).order("id").range(from, to));
    return rows.map(toRecord).sort(byNewest);
  }

  async byId(id: string) {
    const { data, error } = await this.db.from("sponsored_access").select("*").eq("id", id).maybeSingle();
    if (error) throw new Error(error.message);
    return data ? toRecord(data) : null;
  }

  async ofEvent(eventId: string) {
    const rows = await fetchAllRows<SponsoredRow>((from, to) => this.db.from("sponsored_access").select("*").eq("covers", "event").eq("event_id", eventId).order("created_at").order("id").range(from, to));
    return rows.map(toRecord);
  }

  async allEventRows() {
    const rows = await fetchAllRows<SponsoredRow>((from, to) => this.db.from("sponsored_access").select("*").eq("covers", "event").not("event_id", "is", null).order("id").range(from, to));
    return rows.map(toRecord);
  }

  async add(memberId: string, input: SponsoredAccessInput, createdBy: string | null) {
    const { data, error } = await this.db
      .from("sponsored_access")
      .insert({ member_id: memberId, created_by: createdBy, ...columns(input) })
      .select("id")
      .single();
    if (error) throw new Error(error.message);
    return data.id;
  }

  async update(id: string, input: SponsoredAccessInput) {
    const { data, error } = await this.db.from("sponsored_access").update(columns(input)).eq("id", id).select("id");
    if (error) throw new Error(error.message);
    return (data ?? []).length > 0;
  }

  async end(id: string, endsOn: string) {
    const { data, error } = await this.db.from("sponsored_access").update({ ends_on: endsOn }).eq("id", id).select("id");
    if (error) throw new Error(error.message);
    return (data ?? []).length > 0;
  }

  async remove(id: string) {
    const { data, error } = await this.db.from("sponsored_access").delete().eq("id", id).select("id");
    if (error) throw new Error(error.message);
    return (data ?? []).length > 0;
  }

  async moveMember(fromMemberId: string, toMemberId: string) {
    const table = () => this.db.from("sponsored_access");
    // First the gifts between the two, so neither move below would make the target its own giver.
    const between = await Promise.all([
      table().update({ giver_member_id: null }).eq("member_id", fromMemberId).eq("giver_member_id", toMemberId).select("id"),
      table().update({ giver_member_id: null }).eq("member_id", toMemberId).eq("giver_member_id", fromMemberId).select("id"),
    ]);
    for (const result of between) if (result.error) throw new Error(result.error.message);
    const [received, given] = await Promise.all([
      table().update({ member_id: toMemberId }).eq("member_id", fromMemberId).select("id"),
      table().update({ giver_member_id: toMemberId }).eq("giver_member_id", fromMemberId).select("id"),
    ]);
    if (received.error) throw new Error(received.error.message);
    if (given.error) throw new Error(given.error.message);
    return new Set([...between.flatMap((r) => r.data ?? []), ...(received.data ?? []), ...(given.data ?? [])].map((r) => r.id)).size;
  }
}

/** In-memory twin over an `InMemoryDataset`, holding the database's checks so a test sees the same refusals. */
export class InMemorySponsoredAccessRepository implements SponsoredAccessRepository {
  constructor(private readonly data: InMemoryDataset) {}

  private check(row: SponsoredRow) {
    const fail = (constraint: string) => {
      throw new Error(`new row for relation "sponsored_access" violates check constraint "${constraint}"`);
    };
    if (!this.data.members.some((m) => m.id === row.member_id)) throw new Error('insert or update on table "sponsored_access" violates foreign key constraint "sponsored_access_member_id_fkey"');
    if (row.giver_member_id && !this.data.members.some((m) => m.id === row.giver_member_id)) throw new Error('insert or update on table "sponsored_access" violates foreign key constraint "sponsored_access_giver_member_id_fkey"');
    if (!isSponsoredCovers(row.covers)) fail("sponsored_access_covers_check");
    if (!isSponsorKind(row.kind)) fail("sponsored_access_kind_check");
    if (row.ends_on && row.starts_on && row.ends_on < row.starts_on) fail("sponsored_access_dates_in_order");
    if (row.covers === "membership" && (!row.starts_on || row.kajabi_purchase_id || row.event_id)) fail("sponsored_access_membership_is_a_period");
    if (row.covers !== "membership" && !row.kajabi_purchase_id && !row.event_id) fail("sponsored_access_purchase_has_a_reference");
    if (row.event_id && row.covers !== "event") fail("sponsored_access_event_id_on_events");
    if (row.giver_member_id && row.giver_member_id === row.member_id) fail("sponsored_access_giver_is_someone_else");
  }

  async all() {
    return [...this.data.sponsoredAccess]
      .sort((a, b) => compareText(a.member_id, b.member_id) || compareText(a.starts_on ?? "￿", b.starts_on ?? "￿") || compareText(a.id, b.id))
      .map(toRecord);
  }

  async ofMember(memberId: string) {
    return this.data.sponsoredAccess.filter((r) => r.member_id === memberId).map(toRecord).sort(byNewest);
  }

  async byId(id: string) {
    const row = this.data.sponsoredAccess.find((r) => r.id === id);
    return row ? toRecord(row) : null;
  }

  async ofEvent(eventId: string) {
    return this.data.sponsoredAccess
      .filter((r) => r.covers === "event" && r.event_id === eventId)
      .sort((a, b) => compareText(a.created_at, b.created_at) || compareText(a.id, b.id))
      .map(toRecord);
  }

  async allEventRows() {
    return this.data.sponsoredAccess
      .filter((r) => r.covers === "event" && r.event_id !== null)
      .sort((a, b) => compareText(a.id, b.id))
      .map(toRecord);
  }

  async add(memberId: string, input: SponsoredAccessInput, createdBy: string | null) {
    const now = new Date(clock.now()).toISOString();
    const row: SponsoredRow = {
      id: `spon_${String(this.data.sponsoredAccess.length + 1).padStart(12, "A")}`,
      member_id: memberId,
      created_by: createdBy,
      created_at: now,
      updated_at: now,
      ...columns(input),
    };
    this.check(row);
    this.data.sponsoredAccess.push(row);
    return row.id;
  }

  async update(id: string, input: SponsoredAccessInput) {
    const index = this.data.sponsoredAccess.findIndex((r) => r.id === id);
    if (index < 0) return false;
    const next = { ...this.data.sponsoredAccess[index], ...columns(input), updated_at: new Date(clock.now()).toISOString() };
    this.check(next);
    this.data.sponsoredAccess[index] = next;
    return true;
  }

  async end(id: string, endsOn: string) {
    const index = this.data.sponsoredAccess.findIndex((r) => r.id === id);
    if (index < 0) return false;
    const next = { ...this.data.sponsoredAccess[index], ends_on: endsOn, updated_at: new Date(clock.now()).toISOString() };
    this.check(next);
    this.data.sponsoredAccess[index] = next;
    return true;
  }

  async remove(id: string) {
    const before = this.data.sponsoredAccess.length;
    this.data.sponsoredAccess = this.data.sponsoredAccess.filter((r) => r.id !== id);
    return this.data.sponsoredAccess.length < before;
  }

  async moveMember(fromMemberId: string, toMemberId: string) {
    const pair = new Set([fromMemberId, toMemberId]);
    let changed = 0;
    this.data.sponsoredAccess = this.data.sponsoredAccess.map((row) => {
      if (row.member_id !== fromMemberId && row.giver_member_id !== fromMemberId) return row;
      const between = row.giver_member_id !== null && pair.has(row.member_id) && pair.has(row.giver_member_id);
      const next = {
        ...row,
        member_id: row.member_id === fromMemberId ? toMemberId : row.member_id,
        giver_member_id: between ? null : row.giver_member_id === fromMemberId ? toMemberId : row.giver_member_id,
        updated_at: new Date(clock.now()).toISOString(),
      };
      this.check(next);
      changed++;
      return next;
    });
    return changed;
  }
}
