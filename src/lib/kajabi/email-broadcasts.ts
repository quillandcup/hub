/**
 * Kajabi's sent email broadcasts from its admin (docs/product/KAJABI_EMAIL_IMPORT.md). None of it is in Kajabi's
 * public API: scripts/kajabi-email-broadcasts.ts reads the admin's own pages from a logged-in session (GET only) and
 * hands what it read to this module, which turns it into Bronze rows and saves them.
 *
 * What the admin gives, and how it is read:
 * - the campaign list (`/api/v1/admin/email_campaigns`): id, internal name, "Sent <date time>" and status;
 * - the preview page: subject and preview text; the preview's mail document: the email's HTML;
 * - the report's recipient list (every address the broadcast went to, with what each did, and the time of their LATEST
 *   activity: Kajabi shows no per-event time there);
 * - per link, who clicked and when (`link_report`).
 * So an event's time is exact only where Kajabi gives it (a click, or an activity that was the recipient's only one);
 * the others carry `time_approximate` and the nearest time Kajabi does give.
 *
 * Relative imports only: the script runs this outside Next.
 */

import { createHash } from "node:crypto";
import { asJson } from "../data/json";
import type {
  KajabiEmailEventKey,
  KajabiEmailRepository,
  NewKajabiEmailBroadcast,
  NewKajabiEmailEvent,
} from "../data/kajabi-emails";
import { eventKeyText } from "../data/kajabi-emails";

export const EVENT_TYPES = ["sent", "delivered", "opened", "clicked", "bounced", "unsubscribed"] as const;
export type EmailEventType = (typeof EVENT_TYPES)[number];

/** One broadcast in the campaign list. */
export interface CampaignItem {
  /** The broadcast's id (what `/admin/email_broadcasts/<id>` uses). */
  kajabiId: string;
  /** The campaign row that wraps it (what the stats call is keyed by). */
  campaignId: string;
  title: string | null;
  status: string;
  /** The list's own words, e.g. "Sent December 15, 2026 09:12 AM". */
  sentLabel: string | null;
}

export interface CampaignPage {
  page: number;
  totalPages: number;
  items: CampaignItem[];
}

export interface EmailPreview {
  subject: string | null;
  previewText: string | null;
}

/** One row of the report's recipient list. `lastActivity` is the admin's text ("Dec 15, 2026 9:20 AM"). */
export interface RecipientRow {
  contactId: string | null;
  email: string;
  /** Lower-case words from the Actions column: opened, clicked, bounced, unsubscribed. */
  actions: string[];
  lastActivity: string | null;
}

/** One recipient of one link, from the link report. */
export interface ClickRow {
  url: string;
  email: string;
  contactId: string | null;
  dateClicked: string | null;
  clicks: number;
}

/** Everything read about one broadcast. */
export interface BroadcastCapture {
  item: CampaignItem;
  preview: EmailPreview;
  bodyHtml: string | null;
  stats: Record<string, unknown> | null;
  recipients: RecipientRow[];
  clicks: ClickRow[];
  /** False when the recipients were not read (`--no-events`): the stored events are left alone. */
  eventsComplete: boolean;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const text = (v: unknown): string | null => (typeof v === "string" && v.trim() !== "" ? v.trim() : null);
const idText = (v: unknown): string | null => (typeof v === "number" && Number.isFinite(v) ? String(v) : text(v));

/** One page of `/api/v1/admin/email_campaigns`; only broadcasts (sequences' emails are not read yet). */
export function parseCampaignPage(json: unknown): CampaignPage {
  const root = isObject(json) ? json : {};
  const list = Array.isArray(root.email_campaigns) ? root.email_campaigns : [];
  const items: CampaignItem[] = [];
  for (const c of list) {
    if (!isObject(c) || c.emailable_type !== "EmailBroadcast") continue;
    const kajabiId = idText(c.emailable_id);
    if (!kajabiId) continue;
    items.push({
      kajabiId,
      campaignId: idText(c.email_campaign_id) ?? idText(c.id) ?? "",
      title: text(c.title),
      status: text(c.status) ?? "unknown",
      sentLabel: text(c.description),
    });
  }
  return {
    page: typeof root.page === "number" ? root.page : 1,
    totalPages: typeof root.total_pages === "number" ? root.total_pages : 1,
    items,
  };
}

/** The stats call's answer for one campaign (`send_count`, `opened_count`, ...), or null while Kajabi has none. */
export function parseStats(json: unknown): Map<string, Record<string, unknown>> {
  const out = new Map<string, Record<string, unknown>>();
  const list = Array.isArray(json) ? json : isObject(json) && Array.isArray(json.data) ? json.data : [];
  for (const row of list) {
    if (!isObject(row)) continue;
    const id = idText(row.email_campaign_id);
    if (id && isObject(row.stats)) out.set(id, row.stats);
  }
  return out;
}

// --- dates ---------------------------------------------------------------------------------------

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

function offsetMinutes(utcMs: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
    second: "numeric",
  }).formatToParts(new Date(utcMs));
  const n = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  return (Date.UTC(n("year"), n("month") - 1, n("day"), n("hour"), n("minute"), n("second")) - Math.floor(utcMs / 1000) * 1000) / 60000;
}

/** The instant of a wall-clock time in a zone (the admin shows times without one). */
export function zonedWallTime(year: number, month: number, day: number, hour: number, minute: number, timeZone: string): Date {
  const naive = Date.UTC(year, month - 1, day, hour, minute);
  let ms = naive - offsetMinutes(naive, timeZone) * 60000;
  ms = naive - offsetMinutes(ms, timeZone) * 60000;
  return new Date(ms);
}

/**
 * "Dec 15, 2026 9:20 AM", "Dec 15, 2026 at  4:27PM" or "December 15, 2026 09:12 AM", read as a wall-clock time in
 * `timeZone`. Null when it is not a date and time.
 */
export function parseAdminDateTime(label: string | null | undefined, timeZone: string): Date | null {
  if (!label) return null;
  const match = /([A-Za-z]{3,9})\.?\s+(\d{1,2}),\s*(\d{4})(?:\s+at)?\s+(\d{1,2}):(\d{2})\s*([AaPp][Mm])/.exec(label);
  if (!match) return null;
  const month = MONTHS.indexOf(match[1].slice(0, 3).toLowerCase());
  if (month === -1) return null;
  let hour = Number(match[4]) % 12;
  if (match[6].toLowerCase() === "pm") hour += 12;
  const date = zonedWallTime(Number(match[3]), month + 1, Number(match[2]), hour, Number(match[5]), timeZone);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** The send time out of the list's "Sent December 15, 2026 09:12 AM". */
export const parseSentLabel = parseAdminDateTime;

// --- events --------------------------------------------------------------------------------------

const ACTION_WORDS = ["opened", "clicked", "bounced", "unsubscribed"] as const;

/** The action words in the Actions column's text ("Opened Clicked", "Hard Bounced"). */
export function actionsOf(cell: string | null | undefined): string[] {
  const lower = (cell ?? "").toLowerCase();
  return ACTION_WORDS.filter((w) => lower.includes(w));
}

/** A clicked link without its query string or fragment: a link can carry a person's token there. */
export function stripLinkSecrets(link: string): string {
  try {
    const url = new URL(link);
    return `${url.origin}${url.pathname}`;
  } catch {
    return link.split(/[?#]/)[0];
  }
}

const sha256 = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const emailOf = (value: string | null | undefined) => {
  const e = (value ?? "").trim().toLowerCase();
  return e.includes("@") ? e : null;
};

type EventDraft = Omit<NewKajabiEmailEvent, "content_hash" | "broadcast_kajabi_id">;

/**
 * The events of one broadcast, one per (address, type, link). Several rows for one address (a resend to those who had not
 * opened) fold into one set of events. Pure: the same capture gives the same rows, so a re-run writes nothing new.
 *
 * Times: `sent` is the broadcast's send time; `delivered` (everyone who did not bounce) has no time of its own, so it
 * takes the send time and is marked approximate; a click has its own time; an open, a bounce or an unsubscribe is exact only
 * when it was the recipient's only activity (Kajabi shows just the latest), otherwise it is approximate, at the earliest click
 * if there is one, else at the latest activity.
 */
export function toEventRows(capture: BroadcastCapture, timeZone: string): NewKajabiEmailEvent[] {
  const broadcastId = capture.item.kajabiId;
  const sentAt = parseSentLabel(capture.item.sentLabel, timeZone);
  const drafts: EventDraft[] = [];

  const clicksByEmail = new Map<string, ClickRow[]>();
  for (const click of capture.clicks) {
    const email = emailOf(click.email);
    if (email) clicksByEmail.set(email, [...(clicksByEmail.get(email) ?? []), click]);
  }

  const byEmail = new Map<string, RecipientRow[]>();
  for (const row of capture.recipients) {
    const email = emailOf(row.email);
    if (email) byEmail.set(email, [...(byEmail.get(email) ?? []), row]);
  }
  for (const email of clicksByEmail.keys()) if (!byEmail.has(email)) byEmail.set(email, []);
  // With no send time in the list, the earliest activity of anyone stands in for it (flagged approximate).
  const earliestActivity =
    capture.recipients
      .map((r) => parseAdminDateTime(r.lastActivity, timeZone))
      .filter((d): d is Date => d !== null)
      .sort((a, b) => a.getTime() - b.getTime())[0] ?? null;

  for (const [email, rows] of byEmail) {
    const contactId = rows.map((r) => r.contactId).find(Boolean) ?? clicksByEmail.get(email)?.map((c) => c.contactId).find(Boolean) ?? null;
    const base = { email, kajabi_contact_id: contactId, link: "", click_count: null as number | null };
    const activity = (row: RecipientRow) => parseAdminDateTime(row.lastActivity, timeZone);
    const times = rows.map(activity).filter((d): d is Date => d !== null).sort((a, b) => a.getTime() - b.getTime());
    const clicks = clicksByEmail.get(email) ?? [];
    const clickTimes = clicks.map((c) => parseAdminDateTime(c.dateClicked, timeZone)).filter((d): d is Date => d !== null).sort((a, b) => a.getTime() - b.getTime());
    const bounced = rows.some((r) => r.actions.includes("bounced"));

    const inferred = sentAt ?? earliestActivity;
    if (rows.length > 0 && inferred) {
      drafts.push({ ...base, event_type: "sent", occurred_at: inferred.toISOString(), time_approximate: sentAt === null });
      if (!bounced) drafts.push({ ...base, event_type: "delivered", occurred_at: inferred.toISOString(), time_approximate: true });
    }

    const timed = (type: "opened" | "bounced" | "unsubscribed", word: string) => {
      const carrying = rows.filter((r) => r.actions.includes(word));
      if (carrying.length === 0) return;
      const only = carrying.find((r) => r.actions.length === 1 && activity(r));
      if (only) {
        drafts.push({ ...base, event_type: type, occurred_at: activity(only)!.toISOString(), time_approximate: false });
        return;
      }
      const at = (type === "opened" ? clickTimes[0] : undefined) ?? carrying.map(activity).filter((d): d is Date => d !== null).sort((a, b) => b.getTime() - a.getTime())[0] ?? inferred;
      if (at) drafts.push({ ...base, event_type: type, occurred_at: at.toISOString(), time_approximate: true });
    };
    timed("opened", "opened");
    timed("bounced", "bounced");
    timed("unsubscribed", "unsubscribed");

    for (const click of clicks) {
      const at = parseAdminDateTime(click.dateClicked, timeZone);
      if (!at) continue;
      drafts.push({ ...base, event_type: "clicked", link: stripLinkSecrets(click.url), occurred_at: at.toISOString(), time_approximate: false, click_count: click.clicks });
    }
    // Marked as clicking in the list, but no link report named them: one click on an unknown link, at their latest activity.
    if (clicks.length === 0 && rows.some((r) => r.actions.includes("clicked"))) {
      const at = [...times].reverse()[0] ?? inferred;
      if (at) drafts.push({ ...base, event_type: "clicked", occurred_at: at.toISOString(), time_approximate: true });
    }
  }

  // One row per key (a link reported twice keeps the later click).
  const byKey = new Map<string, EventDraft>();
  for (const draft of drafts) {
    const key = eventKeyText({ ...draft, broadcast_kajabi_id: broadcastId });
    const kept = byKey.get(key);
    if (!kept || draft.occurred_at > kept.occurred_at) byKey.set(key, draft);
  }
  return [...byKey.values()]
    .map((d) => ({
      ...d,
      broadcast_kajabi_id: broadcastId,
      content_hash: sha256([d.occurred_at, d.time_approximate, d.click_count, d.kajabi_contact_id]),
    }))
    .sort((a, b) => (eventKeyText(a) < eventKeyText(b) ? -1 : 1));
}

// --- broadcasts ----------------------------------------------------------------------------------

/** The Bronze row of a broadcast; `content_hash` covers what a re-run could see change. */
export function toBroadcastRow(capture: BroadcastCapture, now: Date, timeZone: string): NewKajabiEmailBroadcast {
  const sentAt = parseSentLabel(capture.item.sentLabel, timeZone);
  const bodyHash = capture.bodyHtml ? sha256(capture.bodyHtml) : null;
  const contentHash = sha256([capture.item.title, capture.preview.subject, capture.preview.previewText, capture.item.sentLabel, bodyHash, capture.item.status, capture.stats]);
  return {
    kajabi_id: capture.item.kajabiId,
    campaign_kajabi_id: capture.item.campaignId || null,
    title: capture.item.title,
    subject: capture.preview.subject,
    preview_text: capture.preview.previewText,
    status: capture.item.status,
    sent_label: capture.item.sentLabel,
    sent_at: sentAt ? sentAt.toISOString() : null,
    stats: capture.stats ? asJson(capture.stats) : null,
    body_html: capture.bodyHtml,
    body_html_hash: bodyHash,
    content_hash: contentHash,
    raw_payload: asJson({ campaign: { id: capture.item.campaignId, title: capture.item.title, status: capture.item.status, description: capture.item.sentLabel } }),
    fetched_at: now.toISOString(),
  };
}

export interface SaveBroadcastOutcome {
  broadcast: "inserted" | "updated" | "unchanged";
  events: { added: number; changed: number; unchanged: number; removed: number } | null;
}

/**
 * Saves one capture. A broadcast whose content hash is unchanged is not written; neither is an event whose hash is
 * unchanged. Events the broadcast no longer lists are marked deleted, but only when the recipient list was read in full.
 */
export async function saveBroadcastCapture(
  repo: KajabiEmailRepository,
  capture: BroadcastCapture,
  now: Date,
  timeZone: string,
  { dryRun = false }: { dryRun?: boolean } = {},
): Promise<SaveBroadcastOutcome> {
  const row = toBroadcastRow(capture, now, timeZone);
  const state = (await repo.broadcastStates([row.kajabi_id])).get(row.kajabi_id);
  const broadcast = !state ? "inserted" : state.content_hash !== row.content_hash || state.deleted_at !== null ? "updated" : "unchanged";
  if (broadcast !== "unchanged" && !dryRun) await repo.saveBroadcasts([row]);

  if (!capture.eventsComplete) return { broadcast, events: null };

  const wanted = toEventRows(capture, timeZone);
  const stored = new Map((await repo.eventStates(row.kajabi_id)).map((e) => [eventKeyText(e), e]));
  const toWrite: NewKajabiEmailEvent[] = [];
  let added = 0;
  let changed = 0;
  let unchanged = 0;
  for (const event of wanted) {
    const existing = stored.get(eventKeyText(event));
    if (!existing) added++;
    else if (existing.content_hash !== event.content_hash || existing.deleted_at !== null) changed++;
    else {
      unchanged++;
      continue;
    }
    toWrite.push(event);
  }
  const wantedKeys = new Set(wanted.map(eventKeyText));
  const gone: KajabiEmailEventKey[] = [...stored.values()].filter((e) => e.deleted_at === null && !wantedKeys.has(eventKeyText(e)));
  if (!dryRun) {
    await repo.saveEvents(toWrite);
    await repo.softDeleteEvents(gone, now.toISOString());
  }
  return { broadcast, events: { added, changed, unchanged, removed: gone.length } };
}

/** The numbers a run prints: counts only. */
export interface RunTotals {
  broadcasts: { inserted: number; updated: number; unchanged: number; failed: number };
  events: { added: number; changed: number; unchanged: number; removed: number };
}

export const emptyTotals = (): RunTotals => ({
  broadcasts: { inserted: 0, updated: 0, unchanged: 0, failed: 0 },
  events: { added: 0, changed: 0, unchanged: 0, removed: 0 },
});

export function addOutcome(totals: RunTotals, outcome: SaveBroadcastOutcome): void {
  totals.broadcasts[outcome.broadcast]++;
  if (outcome.events) for (const k of ["added", "changed", "unchanged", "removed"] as const) totals.events[k] += outcome.events[k];
}

export function formatTotals(totals: RunTotals, dryRun: boolean): string {
  const b = totals.broadcasts;
  const e = totals.events;
  return `${dryRun ? "Dry run, nothing written. Would be: " : ""}broadcasts: ${b.inserted} new, ${b.updated} updated, ${b.unchanged} unchanged, ${b.failed} failed; events: ${e.added} new, ${e.changed} changed, ${e.unchanged} unchanged, ${e.removed} removed.`;
}
