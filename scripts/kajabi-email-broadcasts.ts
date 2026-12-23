/**
 * Imports Kajabi's sent email broadcasts into Bronze (docs/product/KAJABI_EMAIL_IMPORT.md): each one's subject, preview
 * text, send time, rendered HTML, Kajabi's counts and what every recipient did with it (sent, delivered, opened, clicked,
 * bounced, unsubscribed). Then it rebuilds those members' timeline rows (member_activities, source "kajabi").
 *
 * None of it is in Kajabi's public API; it is read from Kajabi's admin like the course content capture
 * (scripts/kajabi-course-content.ts): a real Chrome window with the saved profile, where you log in to Kajabi yourself. The
 * script never sees or stores a password or a token. It only ever makes GET requests: it creates, edits, sends, schedules and
 * deletes nothing in Kajabi.
 *
 * Usage:
 *   pnpm emails:kajabi -- [--apply] [--env .env.prod] [--limit N | --broadcast <id>] [--no-events]
 *   pnpm emails:kajabi -- --project-only [--apply] [--env .env.prod]
 * Without --apply it reads and reports what it would change, and writes nothing. Re-running is safe: a broadcast or an event
 * whose content has not changed is skipped. Writes use the service role. Only counts are printed (never a subject, name or
 * address).
 */

import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { createClient } from "@supabase/supabase-js";
import { chromium, type BrowserContext, type Page } from "playwright";
import { createRepos } from "../src/lib/data/repos";
import { addOutcome, emptyTotals, formatTotals, saveBroadcastCapture } from "../src/lib/kajabi/email-broadcasts";
import { captureBroadcast, EmailSessionExpiredError, listSentBroadcasts, type AdminSession } from "../src/lib/kajabi/email-broadcasts-fetch";
import { projectKajabiEmails } from "../src/lib/kajabi-email-timeline";
import { ORG_TIMEZONE } from "../src/lib/config";
import { loadLayeredEnv } from "./load-layered-env";
import { EMAIL_IMPORT_USAGE, parseEmailImportArgs } from "./kajabi-email-broadcasts-args";

const KAJABI_APP = "https://app.kajabi.com";
const LOGIN_WAIT_MS = 10 * 60 * 1000;
// Pages the admin does not need to render for the data this reads.
const SKIPPED_RESOURCES = new Set(["image", "media", "font"]);
const PAUSE_MS = 100;

const parsed = parseEmailImportArgs(process.argv.slice(2));
if (!parsed.ok) {
  console.error(`${parsed.error}\n\n${EMAIL_IMPORT_USAGE}`);
  process.exit(1);
}
const args = parsed;

try {
  loadLayeredEnv(resolve(process.cwd(), args.envFile));
} catch (error) {
  console.error(`Failed to load ${args.envFile}: ${error instanceof Error ? error.message : error}`);
  process.exit(1);
}
const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
const siteId = process.env.KAJABI_SITE_ID;
if (!url || !key) {
  console.error(`${args.envFile} (or the .env.shared beside it) needs NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.`);
  process.exit(1);
}
if (!args.projectOnly && !siteId) {
  console.error(`${args.envFile} (or the .env.shared beside it) needs KAJABI_SITE_ID.`);
  process.exit(1);
}
const supabase = createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } });
const repos = createRepos(supabase);

async function ensureLoggedIn(context: BrowserContext): Promise<void> {
  const page = await context.newPage();
  await page.goto(KAJABI_APP);
  let told = false;
  const deadline = Date.now() + LOGIN_WAIT_MS;
  while (!new URL(page.url()).pathname.startsWith("/admin/")) {
    if (Date.now() > deadline) throw new Error("Timed out waiting for the Kajabi login.");
    if (!told) {
      console.log("Log in to Kajabi in the browser window. The script waits and never sees your password.");
      told = true;
    }
    await page.waitForTimeout(2000);
  }
  await page.close();
}

/**
 * A page on the admin's email list, fetching from inside it with the headers the page's own list request used (the admin's
 * API answers 401 to a request without them). GET only: there is no other method in this class.
 */
class BrowserSession implements AdminSession {
  private headers: Record<string, string> = {};

  private constructor(
    private readonly page: Page,
    readonly siteId: string,
  ) {}

  static async open(context: BrowserContext, siteId: string): Promise<BrowserSession> {
    const page = await context.newPage();
    const session = new BrowserSession(page, siteId);
    await session.reload();
    return session;
  }

  /** Loads the email list and keeps the headers its own API call carried. */
  private async reload(): Promise<void> {
    let seen: Record<string, string> | null = null;
    const onRequest = (request: { url(): string; headers(): Record<string, string> }) => {
      if (new URL(request.url()).pathname === "/api/v1/admin/email_campaigns") seen = request.headers();
    };
    this.page.on("request", onRequest);
    try {
      await this.page.goto(`${KAJABI_APP}/admin/sites/${this.siteId}/email_campaigns`, { waitUntil: "domcontentloaded" });
      if (!new URL(this.page.url()).pathname.startsWith("/admin/")) throw new EmailSessionExpiredError("The Kajabi login expired. Run again and log in.");
      for (let i = 0; i < 30 && !seen; i++) await this.page.waitForTimeout(500);
    } finally {
      this.page.off("request", onRequest);
    }
    if (!seen) throw new Error("Kajabi's email list did not make the request this script copies its headers from (has the admin changed?)");
    const wanted = new Set(["authorization", "x-csrf-token", "accept"]);
    this.headers = Object.fromEntries(Object.entries(seen as Record<string, string>).filter(([name]) => wanted.has(name.toLowerCase())));
  }

  private async fetchText(path: string, headers: Record<string, string>): Promise<{ status: number; text: string }> {
    await this.page.waitForTimeout(PAUSE_MS);
    return this.page.evaluate(
      async ([target, sent]) => {
        const response = await fetch(target as string, { method: "GET", headers: sent as Record<string, string>, credentials: "include" });
        return { status: response.status, text: await response.text() };
      },
      [path, headers] as const,
    );
  }

  async getJson(path: string): Promise<{ status: number; json: unknown }> {
    let res = await this.fetchText(path, this.headers);
    if (res.status === 401) {
      // The token may have run out: take a fresh one from the page once.
      await this.reload();
      res = await this.fetchText(path, this.headers);
    }
    let json: unknown = null;
    try {
      json = JSON.parse(res.text);
    } catch {
      /* not JSON: the status says what happened */
    }
    return { status: res.status, json };
  }

  async getHtml(path: string): Promise<{ status: number; text: string }> {
    return this.fetchText(path, { accept: "text/html" });
  }

  async close(): Promise<void> {
    await this.page.close().catch(() => undefined);
  }
}

async function importBroadcasts(): Promise<string[]> {
  const context = await chromium.launchPersistentContext(args.profileDir ?? join(homedir(), ".hub-kajabi-profile"), {
    channel: "chrome",
    headless: args.headless,
  });
  const totals = emptyTotals();
  const touched: string[] = [];
  try {
    await context.route("**/*", (route) => (SKIPPED_RESOURCES.has(route.request().resourceType()) ? route.abort() : route.continue()));
    await ensureLoggedIn(context);
    const session = await BrowserSession.open(context, siteId!);

    const listing = await listSentBroadcasts(session);
    let items = listing.items;
    if (args.broadcast) items = items.filter((i) => i.kajabiId === args.broadcast);
    if (args.limit) items = items.slice(0, args.limit);
    if (items.length === 0) {
      console.log(args.broadcast ? `Kajabi lists no sent broadcast ${args.broadcast}.` : "Kajabi lists no sent broadcasts.");
      return [];
    }
    console.log(`${args.apply ? "Importing" : "Dry run: reading"} ${items.length} sent broadcast(s) of ${listing.items.length} listed, from ${args.envFile}`);

    const queue = [...items];
    const run = async () => {
      for (let item = queue.shift(); item; item = queue.shift()) {
        try {
          const capture = await captureBroadcast(session, item, listing.stats.get(item.campaignId) ?? null, { events: !args.noEvents });
          const outcome = await saveBroadcastCapture(repos.kajabiEmails, capture, new Date(), ORG_TIMEZONE, { dryRun: !args.apply });
          addOutcome(totals, outcome);
          touched.push(item.kajabiId);
          const e = outcome.events;
          console.log(`${outcome.broadcast.padEnd(10)} ${item.kajabiId}${e ? ` (events: ${e.added} new, ${e.changed} changed, ${e.unchanged} unchanged, ${e.removed} removed)` : ""}`);
        } catch (error) {
          if (error instanceof EmailSessionExpiredError) throw error;
          totals.broadcasts.failed++;
          console.log(`failed     ${item.kajabiId} (${error instanceof Error ? error.message : error})`);
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(args.concurrency, items.length) }, run));
    await session.close();
  } finally {
    await context.close();
  }
  console.log(formatTotals(totals, !args.apply));
  if (totals.broadcasts.failed > 0) process.exitCode = 1;
  return touched;
}

async function project(broadcastIds: string[]): Promise<void> {
  if (broadcastIds.length === 0) return;
  const result = await projectKajabiEmails(repos, broadcastIds, { dryRun: !args.apply });
  console.log(
    `${args.apply ? "Timeline" : "Dry run, nothing written. Timeline would be"}: ${result.rows} rows for ${result.broadcasts} broadcast(s); ${result.unmatchedAddresses} addresses have no member yet (their events stay in Bronze).`,
  );
}

async function main() {
  if (args.projectOnly) return project(await repos.kajabiEmails.liveBroadcastIds());
  const touched = await importBroadcasts();
  // A dry run has stored nothing new, so it projects what Bronze already holds for these broadcasts.
  await project(touched);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
