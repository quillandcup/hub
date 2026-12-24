import { chunk, fetchAllRows } from "../supabase/paginate";
import type { Database } from "./database.types";
import type { Db } from "./db";
import type { InMemoryDataset } from "./in-memory";
import { compareText, inChunks, must } from "./query";

// Relative imports only: scripts/kajabi-email-broadcasts.ts runs this outside Next.

type Bronze = Database["bronze"]["Tables"];

/** A sent Kajabi email broadcast as the import keeps it (`bronze.kajabi_email_broadcasts`, service role only). */
export type KajabiEmailBroadcastRow = Bronze["kajabi_email_broadcasts"]["Row"];
export type NewKajabiEmailBroadcast = Bronze["kajabi_email_broadcasts"]["Insert"];
/** What one recipient did with a broadcast (`bronze.kajabi_email_events`, service role only). */
export type KajabiEmailEventRow = Bronze["kajabi_email_events"]["Row"];
export type NewKajabiEmailEvent = Bronze["kajabi_email_events"]["Insert"];

/** The natural key of an event row. */
export type KajabiEmailEventKey = Pick<KajabiEmailEventRow, "broadcast_kajabi_id" | "email" | "event_type" | "link">;
/** An event row as stored, for the unchanged check. */
export type StoredKajabiEmailEvent = KajabiEmailEventKey & Pick<KajabiEmailEventRow, "content_hash" | "deleted_at">;
/** A broadcast without its body and raw responses: what the timeline projection needs. */
export type KajabiEmailBroadcastSummary = Pick<KajabiEmailBroadcastRow, "kajabi_id" | "title" | "subject" | "sent_at">;
/** A broadcast with its body, for the layout report. */
export type KajabiEmailBroadcastBody = Pick<KajabiEmailBroadcastRow, "kajabi_id" | "body_html" | "sent_at">;

const BROADCAST_CHUNK = 50;
const EVENT_CHUNK = 500;
const EMAIL_CHUNK = 100;
const SUMMARY_COLUMNS = "kajabi_id, title, subject, sent_at";
const EVENT_COLUMNS = "broadcast_kajabi_id, email, event_type, link, kajabi_contact_id, occurred_at, time_approximate, click_count, captured_at, content_hash, deleted_at";

export const eventKeyText = (k: Omit<KajabiEmailEventKey, "link"> & { link?: string }) =>
  `${k.broadcast_kajabi_id}\u0000${k.email}\u0000${k.event_type}\u0000${k.link ?? ""}`;

/**
 * Kajabi's sent email broadcasts and what each recipient did with them (docs/product/KAJABI_EMAIL_IMPORT.md): Bronze,
 * recorded by scripts/kajabi-email-broadcasts.ts. Service role only. Methods throw `new Error(<database message>)`.
 */
export interface KajabiEmailRepository {
  /** What is stored for these broadcasts (content hash and soft-delete mark), by Kajabi id. */
  broadcastStates(kajabiIds: string[]): Promise<Map<string, { content_hash: string; deleted_at: string | null }>>;
  /** Inserts or replaces broadcasts (restoring one that had been marked deleted). */
  saveBroadcasts(rows: NewKajabiEmailBroadcast[]): Promise<void>;
  /** Marks live broadcasts that are not in `keepIds` as deleted. Only after a complete listing. Returns how many. */
  softDeleteBroadcastsExcept(keepIds: string[], at: string): Promise<number>;
  /** Every stored event of one broadcast, deleted ones included. Paginated. */
  eventStates(broadcastKajabiId: string): Promise<StoredKajabiEmailEvent[]>;
  /** Inserts or replaces events by their key (restoring one that had been marked deleted). */
  saveEvents(rows: NewKajabiEmailEvent[]): Promise<void>;
  /** Marks these events as deleted. Only after a complete capture of the broadcast. */
  softDeleteEvents(keys: KajabiEmailEventKey[], at: string): Promise<void>;
  /** The live events of these broadcasts, oldest first (ties by key). Chunked and paginated. */
  liveEvents(broadcastKajabiIds: string[]): Promise<KajabiEmailEventRow[]>;
  /** Subject and send time of these broadcasts. */
  summaries(kajabiIds: string[]): Promise<KajabiEmailBroadcastSummary[]>;
  /** The ids of every live broadcast, sorted. */
  liveBroadcastIds(): Promise<string[]>;
  /** Every live broadcast with its body, for the layout report. Paginated. */
  liveBodies(): Promise<KajabiEmailBroadcastBody[]>;
}

export class SupabaseKajabiEmailRepository implements KajabiEmailRepository {
  constructor(private readonly db: Db) {}

  async broadcastStates(kajabiIds: string[]) {
    const rows = await inChunks(kajabiIds, BROADCAST_CHUNK, async (part) =>
      must(await this.db.schema("bronze").from("kajabi_email_broadcasts").select("kajabi_id, content_hash, deleted_at").in("kajabi_id", part)) ?? [],
    );
    return new Map(rows.map((r) => [r.kajabi_id, { content_hash: r.content_hash, deleted_at: r.deleted_at }]));
  }

  async saveBroadcasts(rows: NewKajabiEmailBroadcast[]) {
    for (const part of chunk(rows, BROADCAST_CHUNK)) {
      // A bulk upsert gives a column that some rows leave out the value null, not its default: fill the NOT NULL ones in.
      const filled = part.map((r) => ({ ...r, raw_payload: r.raw_payload ?? {}, fetched_at: r.fetched_at ?? new Date().toISOString(), deleted_at: null }));
      must(await this.db.schema("bronze").from("kajabi_email_broadcasts").upsert(filled, { onConflict: "kajabi_id" }));
    }
  }

  async softDeleteBroadcastsExcept(keepIds: string[], at: string) {
    const live = await fetchAllRows((from, to) =>
      this.db.schema("bronze").from("kajabi_email_broadcasts").select("kajabi_id").is("deleted_at", null).order("kajabi_id").range(from, to),
    );
    const keep = new Set(keepIds);
    const gone = live.map((r) => r.kajabi_id).filter((id) => !keep.has(id));
    for (const part of chunk(gone, BROADCAST_CHUNK)) {
      must(await this.db.schema("bronze").from("kajabi_email_broadcasts").update({ deleted_at: at }).in("kajabi_id", part));
    }
    return gone.length;
  }

  async eventStates(broadcastKajabiId: string) {
    return fetchAllRows<StoredKajabiEmailEvent>((from, to) =>
      this.db
        .schema("bronze")
        .from("kajabi_email_events")
        .select("broadcast_kajabi_id, email, event_type, link, content_hash, deleted_at")
        .eq("broadcast_kajabi_id", broadcastKajabiId)
        .order("email")
        .order("event_type")
        .order("link")
        .range(from, to),
    );
  }

  async saveEvents(rows: NewKajabiEmailEvent[]) {
    for (const part of chunk(rows, EVENT_CHUNK)) {
      must(
        await this.db
          .schema("bronze")
          .from("kajabi_email_events")
          .upsert(
            part.map((r) => ({ ...r, link: r.link ?? "", time_approximate: r.time_approximate ?? false, captured_at: r.captured_at ?? new Date().toISOString(), deleted_at: null })),
            { onConflict: "broadcast_kajabi_id,email,event_type,link" },
          ),
      );
    }
  }

  async softDeleteEvents(keys: KajabiEmailEventKey[], at: string) {
    // One update per (broadcast, event type, link) over a chunk of addresses, not one per event.
    const groups = new Map<string, { key: KajabiEmailEventKey; emails: string[] }>();
    for (const k of keys) {
      const id = `${k.broadcast_kajabi_id}\u0000${k.event_type}\u0000${k.link}`;
      const group = groups.get(id) ?? { key: k, emails: [] };
      group.emails.push(k.email);
      groups.set(id, group);
    }
    for (const { key, emails } of groups.values()) {
      for (const part of chunk(emails, EMAIL_CHUNK)) {
        must(
          await this.db
            .schema("bronze")
            .from("kajabi_email_events")
            .update({ deleted_at: at })
            .eq("broadcast_kajabi_id", key.broadcast_kajabi_id)
            .eq("event_type", key.event_type)
            .eq("link", key.link)
            .in("email", part),
        );
      }
    }
  }

  async liveEvents(broadcastKajabiIds: string[]) {
    const rows: KajabiEmailEventRow[] = [];
    for (const id of new Set(broadcastKajabiIds)) {
      rows.push(
        ...(await fetchAllRows<KajabiEmailEventRow>((from, to) =>
          this.db
            .schema("bronze")
            .from("kajabi_email_events")
            .select(EVENT_COLUMNS)
            .eq("broadcast_kajabi_id", id)
            .is("deleted_at", null)
            .order("email")
            .order("event_type")
            .order("link")
            .range(from, to),
        )),
      );
    }
    return sortEvents(rows);
  }

  async summaries(kajabiIds: string[]) {
    return inChunks(kajabiIds, BROADCAST_CHUNK, async (part) =>
      (must(await this.db.schema("bronze").from("kajabi_email_broadcasts").select(SUMMARY_COLUMNS).in("kajabi_id", part)) ?? []) as KajabiEmailBroadcastSummary[],
    );
  }

  async liveBroadcastIds() {
    const rows = await fetchAllRows((from, to) =>
      this.db.schema("bronze").from("kajabi_email_broadcasts").select("kajabi_id").is("deleted_at", null).order("kajabi_id").range(from, to),
    );
    return rows.map((r) => r.kajabi_id).sort(compareText);
  }

  async liveBodies() {
    return fetchAllRows<KajabiEmailBroadcastBody>((from, to) =>
      this.db.schema("bronze").from("kajabi_email_broadcasts").select("kajabi_id, body_html, sent_at").is("deleted_at", null).order("kajabi_id").range(from, to),
    );
  }
}

const sortEvents = (rows: KajabiEmailEventRow[]) =>
  [...rows].sort((a, b) => compareText(a.occurred_at, b.occurred_at) || compareText(eventKeyText(a), eventKeyText(b)));

/** In-memory twin over an `InMemoryDataset`. */
export class InMemoryKajabiEmailRepository implements KajabiEmailRepository {
  constructor(private readonly data: InMemoryDataset) {}

  async broadcastStates(kajabiIds: string[]) {
    const wanted = new Set(kajabiIds);
    return new Map(
      this.data.kajabiEmailBroadcasts.filter((r) => wanted.has(r.kajabi_id)).map((r) => [r.kajabi_id, { content_hash: r.content_hash, deleted_at: r.deleted_at }]),
    );
  }

  async saveBroadcasts(rows: NewKajabiEmailBroadcast[]) {
    for (const row of rows) {
      const full: KajabiEmailBroadcastRow = {
        body_html: null,
        body_html_hash: null,
        campaign_kajabi_id: null,
        preview_text: null,
        raw_payload: {},
        sent_at: null,
        sent_label: null,
        stats: null,
        subject: null,
        title: null,
        fetched_at: new Date().toISOString(),
        ...row,
        deleted_at: null,
      };
      const index = this.data.kajabiEmailBroadcasts.findIndex((r) => r.kajabi_id === row.kajabi_id);
      if (index === -1) this.data.kajabiEmailBroadcasts.push(full);
      else this.data.kajabiEmailBroadcasts[index] = full;
    }
  }

  async softDeleteBroadcastsExcept(keepIds: string[], at: string) {
    const keep = new Set(keepIds);
    const gone = this.data.kajabiEmailBroadcasts.filter((r) => r.deleted_at === null && !keep.has(r.kajabi_id));
    for (const row of gone) row.deleted_at = at;
    return gone.length;
  }

  async eventStates(broadcastKajabiId: string) {
    return this.data.kajabiEmailEvents
      .filter((r) => r.broadcast_kajabi_id === broadcastKajabiId)
      .map((r) => ({ broadcast_kajabi_id: r.broadcast_kajabi_id, email: r.email, event_type: r.event_type, link: r.link, content_hash: r.content_hash, deleted_at: r.deleted_at }));
  }

  async saveEvents(rows: NewKajabiEmailEvent[]) {
    for (const row of rows) {
      const full: KajabiEmailEventRow = {
        kajabi_contact_id: null,
        link: "",
        time_approximate: false,
        click_count: null,
        captured_at: new Date().toISOString(),
        ...row,
        deleted_at: null,
      };
      const key = eventKeyText(full);
      const index = this.data.kajabiEmailEvents.findIndex((r) => eventKeyText(r) === key);
      if (index === -1) this.data.kajabiEmailEvents.push(full);
      else this.data.kajabiEmailEvents[index] = full;
    }
  }

  async softDeleteEvents(keys: KajabiEmailEventKey[], at: string) {
    const gone = new Set(keys.map(eventKeyText));
    for (const row of this.data.kajabiEmailEvents) if (gone.has(eventKeyText(row))) row.deleted_at = at;
  }

  async liveEvents(broadcastKajabiIds: string[]) {
    const wanted = new Set(broadcastKajabiIds);
    return sortEvents(this.data.kajabiEmailEvents.filter((r) => wanted.has(r.broadcast_kajabi_id) && r.deleted_at === null)).map((r) => ({ ...r }));
  }

  async summaries(kajabiIds: string[]) {
    const wanted = new Set(kajabiIds);
    return this.data.kajabiEmailBroadcasts
      .filter((r) => wanted.has(r.kajabi_id))
      .map((r) => ({ kajabi_id: r.kajabi_id, title: r.title, subject: r.subject, sent_at: r.sent_at }));
  }

  async liveBroadcastIds() {
    return this.data.kajabiEmailBroadcasts.filter((r) => r.deleted_at === null).map((r) => r.kajabi_id).sort(compareText);
  }

  async liveBodies() {
    return this.data.kajabiEmailBroadcasts
      .filter((r) => r.deleted_at === null)
      .sort((a, b) => compareText(a.kajabi_id, b.kajabi_id))
      .map((r) => ({ kajabi_id: r.kajabi_id, body_html: r.body_html, sent_at: r.sent_at }));
  }
}
