/**
 * Reading Kajabi's email admin (docs/product/KAJABI_EMAIL_IMPORT.md), GET only. The session is the logged-in browser page
 * of scripts/kajabi-email-broadcasts.ts, behind the small `AdminSession` interface so this can be tested with fixtures.
 * Nothing here ever creates, edits, sends, schedules or deletes anything in Kajabi.
 *
 * Endpoints (paths only; unverified ones are marked):
 * - GET /api/v1/admin/email_campaigns?site_id&page&by_emailable_type=EmailBroadcast&status=sent   (10 per page)
 * - GET /api/v1/admin/email_campaigns/stats?site_id&email_campaign_ids[]
 * - GET /admin/email_broadcasts/{id}/preview            subject and preview text
 * - GET /admin/email_broadcasts/{id}/preview.mail       the email's HTML
 * - GET /admin/email_broadcasts/{id}/report?page=N      recipients (25 per page), server-rendered
 * - GET /api/admin/email_campaigns/click_report and /link_report   per link, who clicked and when (`page_after` paging unverified)
 *
 * Relative imports only.
 */

import { parse, type DefaultTreeAdapterMap } from "parse5";
import {
  actionsOf,
  parseCampaignPage,
  parseStats,
  type BroadcastCapture,
  type CampaignItem,
  type ClickRow,
  type EmailPreview,
  type RecipientRow,
} from "./email-broadcasts";

type Node = DefaultTreeAdapterMap["node"];
type Element = DefaultTreeAdapterMap["element"];

/** A logged-in admin page that can fetch what the admin itself fetches. */
export interface AdminSession {
  siteId: string;
  getJson(path: string): Promise<{ status: number; json: unknown }>;
  getHtml(path: string): Promise<{ status: number; text: string }>;
}

export class EmailSessionExpiredError extends Error {}

const isElement = (node: Node): node is Element => "tagName" in node;
const childrenOf = (node: Node): Node[] => ("childNodes" in node ? (node.childNodes as Node[]) : []);

function* walk(node: Node): Generator<Node> {
  yield node;
  for (const child of childrenOf(node)) yield* walk(child);
}

/** All the text under a node, whitespace folded. */
function textOf(node: Node): string {
  let out = "";
  for (const n of walk(node)) if (n.nodeName === "#text") out += `${(n as DefaultTreeAdapterMap["textNode"]).value} `;
  return out.replace(/\s+/g, " ").trim();
}

const attr = (el: Element, name: string): string | null => el.attrs.find((a) => a.name === name)?.value ?? null;

/** The visible text pieces of a page, in order (scripts and styles left out). */
function textPieces(root: Node): string[] {
  const pieces: string[] = [];
  const visit = (node: Node) => {
    if (isElement(node) && ["script", "style", "noscript", "template", "svg"].includes(node.tagName)) return;
    if (node.nodeName === "#text") {
      const value = (node as DefaultTreeAdapterMap["textNode"]).value.replace(/\s+/g, " ").trim();
      if (value) pieces.push(value);
    }
    for (const child of childrenOf(node)) visit(child);
  };
  visit(root);
  return pieces;
}

/** Subject and preview text from the preview page: each follows its "Subject:" / "Preview Text:" label. */
export function parsePreviewPage(html: string): EmailPreview {
  const pieces = textPieces(parse(html));
  const after = (label: string): string | null => {
    const i = pieces.indexOf(label);
    const next = i === -1 ? undefined : pieces[i + 1];
    return next && !next.endsWith(":") ? next : null;
  };
  return { subject: after("Subject:"), previewText: after("Preview Text:") };
}

/**
 * One page of the report's recipient list. Columns are found by their heads (Email, Actions, Last Activity) so a
 * reordering does not misread them; the contact id is the link in the first cell.
 */
export function parseRecipientPage(html: string): RecipientRow[] {
  const doc = parse(html);
  const heads: string[] = [];
  const rows: Element[] = [];
  for (const node of walk(doc)) {
    if (!isElement(node)) continue;
    if (node.tagName === "pds-table-head-cell") heads.push(textOf(node).toLowerCase());
    if (node.tagName === "pds-table-row") rows.push(node);
  }
  const column = (name: string, fallback: number) => {
    const i = heads.findIndex((h) => h.includes(name));
    return i === -1 ? fallback : i;
  };
  const emailAt = column("email", 1);
  const actionsAt = column("actions", 2);
  const activityAt = column("last activity", 3);

  const out: RecipientRow[] = [];
  for (const row of rows) {
    const cells = [...walk(row)].filter((n): n is Element => isElement(n) && n.tagName === "pds-table-cell");
    const email = cells[emailAt] ? textOf(cells[emailAt]) : "";
    if (!email.includes("@")) continue;
    const link = [...walk(row)].find((n): n is Element => isElement(n) && n.tagName === "a" && /\/admin\/contacts\/\d+/.test(attr(n, "href") ?? ""));
    out.push({
      contactId: /\/admin\/contacts\/(\d+)/.exec(link ? (attr(link, "href") ?? "") : "")?.[1] ?? null,
      email,
      actions: actionsOf(cells[actionsAt] ? textOf(cells[actionsAt]) : ""),
      lastActivity: (cells[activityAt] ? textOf(cells[activityAt]) : "") || null,
    });
  }
  return out;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown) => (typeof v === "string" && v !== "" ? v : null);

/** `click_report`: the broadcast's links with their click totals. */
export function parseClickReport(json: unknown): { urls: string[]; pageAfter: string | null } {
  const root = isObject(json) ? json : {};
  const reports = Array.isArray(root.reports) ? root.reports : [];
  const urls = reports.map((r) => (isObject(r) ? str(r.url) : null)).filter((u): u is string => u !== null);
  return { urls, pageAfter: root.page_after == null ? null : String(root.page_after) };
}

/** `link_report`: who clicked one link, and when. */
export function parseLinkReport(json: unknown, url: string): { clicks: ClickRow[]; pageAfter: string | null } {
  const root = isObject(json) ? json : {};
  const contacts = Array.isArray(root.contacts) ? root.contacts : [];
  const clicks: ClickRow[] = [];
  for (const c of contacts) {
    if (!isObject(c) || !str(c.email)) continue;
    clicks.push({
      url,
      email: String(c.email),
      contactId: c.id == null ? null : String(c.id),
      dateClicked: str(c.dateClicked),
      clicks: typeof c.clicks === "number" ? c.clicks : 1,
    });
  }
  return { clicks, pageAfter: root.page_after == null ? null : String(root.page_after) };
}

// --- reading --------------------------------------------------------------------------------------

const MAX_LIST_PAGES = 500;
const MAX_REPORT_PAGES = 2000;
const MAX_CURSOR_PAGES = 200;

function checked(status: number, path: string): void {
  if (status === 401 || status === 403) throw new EmailSessionExpiredError(`Kajabi answered ${status} for ${path}: the login expired or has no access. Run again and log in.`);
  if (status < 200 || status >= 300) throw new Error(`Kajabi answered ${status} for ${path}`);
}

const query = (params: Record<string, string>) => new URLSearchParams(params).toString();

/** Every sent broadcast in the campaign list, newest first, with Kajabi's counts. */
export async function listSentBroadcasts(session: AdminSession): Promise<{ items: CampaignItem[]; stats: Map<string, Record<string, unknown>> }> {
  const items: CampaignItem[] = [];
  const stats = new Map<string, Record<string, unknown>>();
  for (let page = 1; page <= MAX_LIST_PAGES; page++) {
    const path = `/api/v1/admin/email_campaigns?${query({ site_id: session.siteId, page: String(page), by_emailable_type: "EmailBroadcast", status: "sent" })}`;
    const res = await session.getJson(path);
    checked(res.status, "email_campaigns");
    const parsed = parseCampaignPage(res.json);
    items.push(...parsed.items);
    if (parsed.items.length > 0) {
      const ids = parsed.items.map((i) => i.campaignId).filter(Boolean);
      const statsPath = `/api/v1/admin/email_campaigns/stats?${query({ site_id: session.siteId })}&${ids.map((id) => `email_campaign_ids%5B%5D=${encodeURIComponent(id)}`).join("&")}`;
      const s = await session.getJson(statsPath);
      // The stats are a nicety (counts to compare against); a failure here does not stop the import.
      if (s.status >= 200 && s.status < 300) for (const [id, value] of parseStats(s.json)) stats.set(id, value);
    }
    if (page >= parsed.totalPages) break;
  }
  return { items, stats };
}

/** All of a broadcast's recipients, page by page until a page comes back empty. */
export async function readRecipients(session: AdminSession, broadcastId: string): Promise<RecipientRow[]> {
  const rows: RecipientRow[] = [];
  for (let page = 1; page <= MAX_REPORT_PAGES; page++) {
    const path = `/admin/email_broadcasts/${encodeURIComponent(broadcastId)}/report?page=${page}`;
    const res = await session.getHtml(path);
    checked(res.status, "report");
    const part = parseRecipientPage(res.text);
    if (part.length === 0) return rows;
    rows.push(...part);
  }
  throw new Error(`the report of broadcast ${broadcastId} has more than ${MAX_REPORT_PAGES} pages; stopped`);
}

/** Who clicked each link of a broadcast, with the time. */
export async function readClicks(session: AdminSession, broadcastId: string): Promise<ClickRow[]> {
  const base = { site_id: session.siteId, emailable_id: broadcastId, emailable_type: "EmailBroadcast" };
  const urls: string[] = [];
  let after: string | null = null;
  for (let i = 0; i < MAX_CURSOR_PAGES; i++) {
    const res = await session.getJson(`/api/admin/email_campaigns/click_report?${query(after ? { ...base, page_after: after } : base)}`);
    checked(res.status, "click_report");
    const parsed = parseClickReport(res.json);
    urls.push(...parsed.urls);
    after = parsed.pageAfter;
    if (!after) break;
  }
  const clicks: ClickRow[] = [];
  for (const url of new Set(urls)) {
    let cursor: string | null = null;
    for (let i = 0; i < MAX_CURSOR_PAGES; i++) {
      const params: Record<string, string> = { ...base, url };
      if (cursor) params.page_after = cursor;
      const res = await session.getJson(`/api/admin/email_campaigns/link_report?${query(params)}`);
      checked(res.status, "link_report");
      const parsed = parseLinkReport(res.json, url);
      clicks.push(...parsed.clicks);
      cursor = parsed.pageAfter;
      if (!cursor) break;
    }
  }
  return clicks;
}

/** Everything about one broadcast. `events: false` leaves out the recipients and clicks. */
export async function captureBroadcast(
  session: AdminSession,
  item: CampaignItem,
  stats: Record<string, unknown> | null,
  { events }: { events: boolean },
): Promise<BroadcastCapture> {
  const id = encodeURIComponent(item.kajabiId);
  const preview = await session.getHtml(`/admin/email_broadcasts/${id}/preview`);
  checked(preview.status, "preview");
  const mail = await session.getHtml(`/admin/email_broadcasts/${id}/preview.mail`);
  checked(mail.status, "preview.mail");
  const recipients = events ? await readRecipients(session, item.kajabiId) : [];
  const wantsClicks = events && (recipients.some((r) => r.actions.includes("clicked")) || Number(stats?.clicked_count ?? 0) > 0);
  return {
    item,
    preview: parsePreviewPage(preview.text),
    bodyHtml: mail.text.trim() === "" ? null : mail.text,
    stats,
    recipients,
    clicks: wantsClicks ? await readClicks(session, item.kajabiId) : [],
    eventsComplete: events,
  };
}
