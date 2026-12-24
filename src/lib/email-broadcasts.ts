import { BROADCAST, postalAddress } from "@/lib/config";
import { clock } from "@/lib/clock";
import type { Broadcast, FormerMember } from "@/lib/data/broadcasts";
import type { Repos } from "@/lib/data/repos";
import { sendEmail } from "@/lib/email";
import { oneClickUnsubscribeUrl, signUnsubscribeToken, unsubscribePageUrl } from "@/lib/email-unsubscribe";
import { EXCLUSION_REASONS, type ExclusionReason } from "@/lib/email-broadcasts-labels";
import { effectiveChannels } from "@/lib/notifications/registry";

/**
 * Marketing email broadcasts (docs/product/EMAIL_BROADCASTS.md): one email, written in the editor, sent to former members.
 *
 * - **Audience** (`resolveAudience`): members with status `cancelled` and an address, who are subscribed in Kajabi (`kajabi_subscribed`
 *   is true; false and unknown are left out), whose "marketing" email setting is on, whose address has not bounced for good or
 *   complained, and who were not already sent this broadcast. Counts by reason, never names.
 * - **Send** (`runBroadcast`): dry run unless asked otherwise. Each recipient is claimed in `notification_log` (kind `marketing`, key
 *   `broadcast:<id>`) before the email goes, and the claim is given back when the send fails, so a re-run, a retry or two runs at once
 *   never email anyone twice, and a stopped run resumes with whoever is left. A claim whose send never finished (the process died
 *   between the two) stays claimed: that person is not emailed again rather than risk a second copy.
 * - **Cap**: at most `BROADCAST.dailySendCap` marketing emails in any 24 hours (Resend's free plan), and optionally fewer per run.
 * - Every email carries the member's own unsubscribe link (the same signed link and one-click header as every notification email) and
 *   our postal address, added here around the editor's HTML so no broadcast can go out without them.
 */

export const MARKETING_KIND = "marketing" as const;
export const broadcastDedupKey = (broadcastId: string) => `broadcast:${broadcastId}`;

const DAY_MS = 24 * 60 * 60 * 1000;
/** Stop a run after this many failures in a row: something is wrong with the sender, not with one address. */
const MAX_CONSECUTIVE_FAILURES = 3;

export type Audience = {
  /** Former members (status cancelled) with an address on file, before any exclusion. */
  total: number;
  eligible: FormerMember[];
  /** Each former member is counted under the first reason that applies, so the counts and `eligible` add up to `total`. */
  excluded: Record<ExclusionReason, number>;
};

type AudienceRepos = Pick<Repos, "broadcasts" | "notifications" | "resendEvents" | "notificationLog">;

const looksLikeEmail = (address: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address);

export async function resolveAudience(repos: AudienceRepos, broadcastId: string): Promise<Audience> {
  const former = await repos.broadcasts.formerMembers();
  const ids = former.map((m) => m.id);
  const [preferences, suppressed, sent] = await Promise.all([
    repos.notifications.preferencesForKind(MARKETING_KIND, ids),
    repos.resendEvents.suppressedAddresses(),
    repos.notificationLog.sentKeys(MARKETING_KIND, ids.map((memberId) => ({ memberId }))),
  ]);

  const excluded = Object.fromEntries(EXCLUSION_REASONS.map((r) => [r, 0])) as Record<ExclusionReason, number>;
  const eligible: FormerMember[] = [];
  const key = broadcastDedupKey(broadcastId);
  for (const member of former) {
    const address = member.email.trim().toLowerCase();
    let reason: ExclusionReason | null = null;
    if (!looksLikeEmail(address)) reason = "no_valid_email";
    else if (member.kajabiSubscribed === false) reason = "kajabi_unsubscribed";
    else if (member.kajabiSubscribed !== true) reason = "kajabi_unknown";
    else if (!effectiveChannels(MARKETING_KIND, preferences.get(member.id) ?? []).includes("email")) reason = "marketing_off";
    else if (suppressed.has(address)) reason = "bounced_or_complained";
    else if (sent.get(member.id)?.has(key)) reason = "already_sent";
    if (reason) excluded[reason]++;
    else eligible.push(member);
  }
  return { total: former.length, eligible, excluded };
}

const escapeHtml = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

export type RenderedBroadcast = {
  subject: string;
  html: string;
  text: string;
  headers: Record<string, string>;
};

/**
 * The email one person gets: the editor's HTML and plain text with that person's unsubscribe link and our postal address added.
 * `memberId` names who the unsubscribe link is for (a test send uses a stand-in that unsubscribes nobody).
 */
export function renderBroadcastEmail(broadcast: Pick<Broadcast, "subject" | "html" | "text">, memberId: string, { test = false } = {}): RenderedBroadcast {
  const token = signUnsubscribeToken(memberId, MARKETING_KIND);
  const unsubscribeUrl = unsubscribePageUrl(token);
  const address = postalAddress();

  const footerHtml =
    `<div style="max-width:600px;margin:24px auto;padding:0 20px 24px;text-align:center;font-family:Arial,Helvetica,sans-serif;font-size:12px;line-height:1.5;color:#76675a">` +
    `<p style="margin:0 0 8px">You are getting this email because you were once a member. ` +
    `<a href="${escapeHtml(unsubscribeUrl)}" style="color:#76675a;text-decoration:underline">Unsubscribe from these emails</a>.</p>` +
    `<p style="margin:0">${escapeHtml(address)}</p></div>`;
  const closing = /<\/body\s*>/gi;
  let last = -1;
  for (const match of broadcast.html.matchAll(closing)) last = match.index;
  const html = last === -1 ? broadcast.html + footerHtml : broadcast.html.slice(0, last) + footerHtml + broadcast.html.slice(last);

  const text = `${broadcast.text.trimEnd()}\n\n--\nYou are getting this email because you were once a member.\nUnsubscribe from these emails: ${unsubscribeUrl}\n${address}\n`;

  return {
    subject: test ? `[Test] ${broadcast.subject}` : broadcast.subject,
    html,
    text,
    headers: {
      "List-Unsubscribe": `<${oneClickUnsubscribeUrl(token)}>`,
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
    },
  };
}

/** The stand-in "member" of a test send: it is not a member id, so its unsubscribe link changes nothing. */
export const TEST_MEMBER_ID = "test";

/** Sends the broadcast to one address as a test (marked "[Test]", not claimed, not counted as a send). */
export async function sendTestBroadcast(broadcast: Pick<Broadcast, "subject" | "html" | "text">, to: string): Promise<void> {
  const email = renderBroadcastEmail(broadcast, TEST_MEMBER_ID, { test: true });
  await sendEmail({ to, subject: email.subject, html: email.html, text: email.text, headers: email.headers, tags: { kind: MARKETING_KIND, test: "true" } });
}

export type RunMode = "dry-run" | "send";

export type RunResult = {
  mode: RunMode;
  audience: Audience;
  /** Sent in the last 24 hours across all marketing emails, and what the cap leaves for this run. */
  sentLast24h: number;
  capRemaining: number;
  /** How many this run covers: the smaller of the people left, the cap that remains and `limit`. */
  batchSize: number;
  /** Real runs only: delivered to Resend, and failed (claim given back, so a re-run tries them again). */
  sent: number;
  failed: number;
  /** A real run that stopped early because sends kept failing, with the last error's message. */
  stoppedBecause: string | null;
};

type RunRepos = AudienceRepos;

/**
 * Resolves the audience and, for a real run, sends to the next `batchSize` people. A dry run (the default) sends nothing and claims nothing.
 * `limit` caps this run below the daily cap (a smaller first batch to look at the result).
 */
export async function runBroadcast(
  repos: RunRepos,
  broadcast: Pick<Broadcast, "id" | "subject" | "html" | "text">,
  { mode = "dry-run", limit, now = new Date(clock.now()) }: { mode?: RunMode; limit?: number; now?: Date } = {},
): Promise<RunResult> {
  const audience = await resolveAudience(repos, broadcast.id);
  const sentLast24h = await repos.notificationLog.countSince(MARKETING_KIND, new Date(now.getTime() - DAY_MS).toISOString());
  const capRemaining = Math.max(0, BROADCAST.dailySendCap - sentLast24h);
  const batchSize = Math.max(0, Math.min(audience.eligible.length, capRemaining, limit ?? Infinity));
  const result: RunResult = { mode, audience, sentLast24h, capRemaining, batchSize, sent: 0, failed: 0, stoppedBecause: null };
  if (mode === "dry-run") return result;

  const key = broadcastDedupKey(broadcast.id);
  let consecutiveFailures = 0;
  for (const member of audience.eligible.slice(0, batchSize)) {
    // Claim first: a second run (or a retry) that gets here loses the claim and skips this person.
    if (!(await repos.notificationLog.claim({ memberId: member.id }, MARKETING_KIND, key, now))) continue;
    const email = renderBroadcastEmail(broadcast, member.id);
    try {
      await sendEmail({
        to: member.email,
        subject: email.subject,
        html: email.html,
        text: email.text,
        headers: email.headers,
        tags: { kind: MARKETING_KIND, member: member.id, broadcast: broadcast.id },
      });
      result.sent++;
      consecutiveFailures = 0;
    } catch (error) {
      console.error("[broadcast] Send failed", { broadcast: broadcast.id, member: member.id, error });
      await repos.notificationLog.release({ memberId: member.id }, MARKETING_KIND, key);
      result.failed++;
      if (++consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) {
        result.stoppedBecause = error instanceof Error ? error.message : "Sending failed";
        break;
      }
    }
    await clock.sleep(BROADCAST.sendPauseMs);
  }
  return result;
}
