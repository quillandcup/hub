import { fetchAllRows } from "@/lib/supabase/paginate";
import type { Json } from "./database.types";
import type { Db, Row } from "./db";
import type { InMemoryDataset } from "./in-memory";
import { compareText, must } from "./query";
import { parseChecklist, type ChecklistTick } from "@/lib/email-compat/checklist";
import type { CompatCheck } from "@/lib/email-compat/types";

/** A marketing email as staff wrote it: the editor's document and what it rendered to. */
export type Broadcast = {
  id: string;
  subject: string;
  preheader: string;
  /** The editor's own document, so the draft opens again. */
  content: Json;
  /** The email rendered from the document (unformatted HTML) and its plain-text part. */
  html: string;
  text: string;
  /** How many emails went out over all real runs, and when the last run was. */
  sentCount: number;
  lastSentAt: string | null;
  createdAt: string;
  updatedAt: string;
  /** The compatibility check as of the last save or send, and the real-inbox ticks (docs/product/EMAIL_BROADCASTS.md). */
  compatCheck: CompatCheck | null;
  compatChecklist: ChecklistTick[];
};

export type BroadcastInput = Pick<Broadcast, "subject" | "preheader" | "content" | "html" | "text">;

/** The list on the compose page: no content, html or text. */
export type BroadcastSummary = Pick<Broadcast, "id" | "subject" | "sentCount" | "lastSentAt" | "updatedAt">;

/** A member whose status is `cancelled` (a former paying member), as far as the audience needs them. */
export type FormerMember = {
  id: string;
  email: string;
  /** Kajabi's marketing consent as of the last sync: true subscribed, false unsubscribed, null never read. */
  kajabiSubscribed: boolean | null;
};

/**
 * Marketing emails (docs/product/EMAIL_BROADCASTS.md): the saved drafts and the record of their sends, and the one
 * read of who the win-back audience starts from. Who actually received a broadcast is in `notification_log`
 * (`NotificationLogRepository`), not here. Methods throw `new Error(<database message>)`.
 */
export interface BroadcastRepository {
  list(): Promise<BroadcastSummary[]>;
  byId(id: string): Promise<Broadcast | null>;
  /** `check` is the compatibility result for exactly what is written, saved in the same write. */
  create(input: BroadcastInput, userId: string, check?: CompatCheck | null): Promise<Broadcast>;
  /** Replaces the written parts (and the check of them); null when there is no such broadcast. */
  update(id: string, input: BroadcastInput, check?: CompatCheck | null): Promise<Broadcast | null>;
  /** Stores a fresh check without touching the written parts (a send found the saved one stale). */
  saveCompatCheck(id: string, check: CompatCheck): Promise<void>;
  /** Replaces the real-inbox ticks. */
  saveChecklist(id: string, ticks: ChecklistTick[]): Promise<void>;
  /** Adds one real run to the record: `sent` more emails, now, by this person. One write, so one Activity Log entry. */
  recordRun(id: string, sent: number, userId: string, now: Date): Promise<void>;
  /** Every member with status `cancelled` that has an email address, paginated, ordered by id. */
  formerMembers(): Promise<FormerMember[]>;
}

/** A plain-JSON copy of a value, typed for a `jsonb` column (the check and the ticks are plain data). */
const toJson = (value: unknown): Json => JSON.parse(JSON.stringify(value));

const COLUMNS = "id, subject, preheader, content, html, text, sent_count, last_sent_at, created_at, updated_at, compat_check, compat_checklist";
const SUMMARY_COLUMNS = "id, subject, sent_count, last_sent_at, updated_at";

const toBroadcast = (r: Row<"email_broadcasts">): Broadcast => ({
  id: r.id,
  subject: r.subject,
  preheader: r.preheader,
  content: r.content,
  html: r.html,
  text: r.text,
  sentCount: r.sent_count,
  lastSentAt: r.last_sent_at,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
  compatCheck: (r.compat_check as CompatCheck | null) ?? null,
  compatChecklist: parseChecklist(r.compat_checklist),
});

const toSummary = (r: Pick<Row<"email_broadcasts">, "id" | "subject" | "sent_count" | "last_sent_at" | "updated_at">): BroadcastSummary => ({
  id: r.id,
  subject: r.subject,
  sentCount: r.sent_count,
  lastSentAt: r.last_sent_at,
  updatedAt: r.updated_at,
});

export class SupabaseBroadcastRepository implements BroadcastRepository {
  constructor(private readonly db: Db) {}

  async list() {
    const rows = must(
      await this.db.from("email_broadcasts").select(SUMMARY_COLUMNS).order("updated_at", { ascending: false }).order("id", { ascending: false }).limit(50),
    );
    return (rows ?? []).map(toSummary);
  }

  async byId(id: string) {
    const row = must(await this.db.from("email_broadcasts").select(COLUMNS).eq("id", id).maybeSingle());
    return row ? toBroadcast(row as Row<"email_broadcasts">) : null;
  }

  async create(input: BroadcastInput, userId: string, check: CompatCheck | null = null) {
    const row = must(await this.db.from("email_broadcasts").insert({ ...input, compat_check: toJson(check), created_by: userId }).select(COLUMNS).single());
    return toBroadcast(row as Row<"email_broadcasts">);
  }

  async update(id: string, input: BroadcastInput, check: CompatCheck | null = null) {
    const row = must(
      await this.db.from("email_broadcasts").update({ ...input, compat_check: toJson(check), updated_at: new Date().toISOString() }).eq("id", id).select(COLUMNS).maybeSingle(),
    );
    return row ? toBroadcast(row as Row<"email_broadcasts">) : null;
  }

  async saveCompatCheck(id: string, check: CompatCheck) {
    must(await this.db.from("email_broadcasts").update({ compat_check: toJson(check) }).eq("id", id));
  }

  async saveChecklist(id: string, ticks: ChecklistTick[]) {
    must(await this.db.from("email_broadcasts").update({ compat_checklist: toJson(ticks) }).eq("id", id));
  }

  async recordRun(id: string, sent: number, userId: string, now: Date) {
    const current = must(await this.db.from("email_broadcasts").select("sent_count").eq("id", id).single());
    if (!current) throw new Error("No such broadcast");
    must(
      await this.db
        .from("email_broadcasts")
        .update({ sent_count: current.sent_count + sent, last_sent_at: now.toISOString(), last_sent_by: userId })
        .eq("id", id),
    );
  }

  async formerMembers() {
    const rows = await fetchAllRows((from, to) =>
      this.db.from("members").select("id, email, kajabi_subscribed").eq("status", "cancelled").not("email", "is", null).neq("email", "").order("id").range(from, to),
    );
    return rows.map((r) => ({ id: r.id, email: r.email, kajabiSubscribed: r.kajabi_subscribed }));
  }
}

/** A timestamp later than `after`, so two writes in the same millisecond still order (the database's clock is finer). */
const laterThan = (after: string | null) => new Date(Math.max(Date.now(), after ? new Date(after).getTime() + 1 : 0)).toISOString();

const latestUpdate = (rows: Row<"email_broadcasts">[]) => rows.reduce<string | null>((latest, r) => (latest && latest > r.updated_at ? latest : r.updated_at), null);

/** In-memory twin over an `InMemoryDataset`. */
export class InMemoryBroadcastRepository implements BroadcastRepository {
  constructor(private readonly data: InMemoryDataset) {}

  async list() {
    return [...this.data.emailBroadcasts]
      .sort((a, b) => compareText(b.updated_at, a.updated_at) || compareText(b.id, a.id))
      .slice(0, 50)
      .map(toSummary);
  }

  async byId(id: string) {
    const row = this.data.emailBroadcasts.find((r) => r.id === id);
    return row ? toBroadcast(row) : null;
  }

  async create(input: BroadcastInput, userId: string, check: CompatCheck | null = null) {
    const now = laterThan(latestUpdate(this.data.emailBroadcasts));
    const row: Row<"email_broadcasts"> = {
      id: `bcast_${String(this.data.emailBroadcasts.length + 1).padStart(12, "A")}`,
      ...input,
      compat_check: toJson(check),
      compat_checklist: [],
      sent_count: 0,
      last_sent_at: null,
      last_sent_by: null,
      created_by: userId,
      created_at: now,
      updated_at: now,
    };
    this.data.emailBroadcasts.push(row);
    return toBroadcast(row);
  }

  async update(id: string, input: BroadcastInput, check: CompatCheck | null = null) {
    const row = this.data.emailBroadcasts.find((r) => r.id === id);
    if (!row) return null;
    Object.assign(row, input, { compat_check: toJson(check), updated_at: laterThan(latestUpdate(this.data.emailBroadcasts)) });
    return toBroadcast(row);
  }

  async saveCompatCheck(id: string, check: CompatCheck) {
    const row = this.data.emailBroadcasts.find((r) => r.id === id);
    if (row) row.compat_check = toJson(check);
  }

  async saveChecklist(id: string, ticks: ChecklistTick[]) {
    const row = this.data.emailBroadcasts.find((r) => r.id === id);
    if (row) row.compat_checklist = toJson(ticks);
  }

  async recordRun(id: string, sent: number, userId: string, now: Date) {
    const row = this.data.emailBroadcasts.find((r) => r.id === id);
    if (!row) throw new Error("No such broadcast");
    row.sent_count += sent;
    row.last_sent_at = now.toISOString();
    row.last_sent_by = userId;
  }

  async formerMembers() {
    return this.data.members
      .filter((m) => m.status === "cancelled" && m.email)
      .map((m) => ({ id: m.id, email: m.email ?? "", kajabiSubscribed: m.kajabiSubscribed ?? null }))
      .sort((a, b) => compareText(a.id, b.id));
  }
}
