import { APP_URL } from "@/lib/config";
import * as Sentry from "@sentry/nextjs";
import type { ChannelId, OutboundMessage } from "@/lib/channels";
import type { Repos } from "@/lib/data/repos";
import { createNotifier } from "@/lib/notifications/notify";
import { chunk } from "@/lib/supabase/paginate";

/** The notification kind (src/lib/notifications/registry.ts); the `notification_log` kind is the same id. */
export const PENNED_READY_KIND = "penned_ready" as const;

const BATCH = 10;

type NotifyRepos = Repos;

/** "Your year is ready", one per member per year. Links to the year's own page, which is for the member alone. */
export function pennedReadyMessage(year: number): OutboundMessage {
  const title = `Your ${year} Penned is ready`;
  const text = `Grab a coffee: your ${year} is ready to look through, at your own pace. The prickles you joined and whatever else your year holds. It is just for you, and you choose whether to share any of it.`;
  const url = `${APP_URL}/penned/${year}`;
  return {
    title,
    text,
    url,
    linkLabel: "See your year",
    // Slack only: the same for every member (no names, no numbers). The GIF is public, no sign-in (public/penned/gift.gif).
    slackBlocks: [
      { type: "section", text: { type: "mrkdwn", text: `*${title}*\n${text}` } },
      { type: "image", image_url: `${APP_URL}/penned/gift.gif`, alt_text: "A gift envelope opening, with the Quill & Cup hedgehog inside" },
      { type: "actions", elements: [{ type: "button", text: { type: "plain_text", text: "Open your gift" }, url, style: "primary" }] },
    ],
  };
}

export interface PennedReadyResult {
  /** Members it reached on at least one channel. */
  sent: number;
  /** Members who would have got it had this been live for them (logged, nothing sent or recorded). */
  dryRun: number;
  /** Members already told for this year. */
  alreadySent: number;
  /** Members whose year has nothing to show beyond the quiet slide: not told, nothing logged or recorded. They can still open the page. */
  nothingToShow: number;
  /**
   * How many members a channel did not deliver to, by channel (a member with Slack and email who got only Slack counts once under
   * email). The shared notifier only logs a failed channel, so this is where a run shows an email provider's daily cap running out.
   */
  channelFailures: Partial<Record<ChannelId, number>>;
  /** Members reached on at least one channel but not all of those they get it on. They stay claimed, so a rerun does not retry them. */
  partiallyDelivered: number;
  /**
   * Who missed a channel, so an admin knows right after the run whom to follow up with (the route is admin-only). `notification_log`
   * cannot say: it records the claim taken before the send, with no channel and no outcome. Member ids and channels only, at most
   * `MAX_LISTED_FAILURES`. Not in the Sentry message, which carries counts alone.
   */
  failures: { memberId: string; channels: ChannelId[] }[];
  /** True when more members failed than `failures` lists. */
  failuresTruncated: boolean;
}

/** The most members the result names; `channelFailures` always counts all of them. */
export const MAX_LISTED_FAILURES = 200;

export interface PennedReadyOptions {
  year: number;
  /** Which of these members can open the page (the `penned` flag): the others get nothing, since the link would not work. */
  canOpen: (memberIds: string[]) => Promise<Set<string>>;
  /** Which of these members have something in their year (`hasAnythingToShow`): the rest are skipped, since "your year is ready" would only lead to the quiet slide. */
  withSomething: (memberIds: string[]) => Promise<Set<string>>;
  /** Which of these members get it for real (the `penned_notifications` flag); the rest are logged only. */
  liveFor: (memberIds: string[]) => Promise<Set<string>>;
  /**
   * Limit this run to these channels (the member's own choices still apply inside them). A member not reachable on any of them is not
   * claimed, so a later run with other channels can still tell them; one reached on them is claimed and counts as told.
   */
  channels?: ChannelId[];
}

/**
 * One pass of "your year is ready" (docs/product/PENNED.md, "The notification"): every active member who can open the page and has something in
 * their year (more than the quiet slide) is told once for the year, on the channels they chose for the kind. The claim is per member and year in `notification_log`, taken only for a member
 * reachable somewhere, so a second run sends only what the first did not, and a member who turns a channel on later is still told.
 * Members this isn't live for are logged, with the message, and nothing else is written, so switching it on starts from a clean slate.
 */
export async function sendPennedReady(repos: NotifyRepos, { year, canOpen, withSomething, liveFor, channels }: PennedReadyOptions): Promise<PennedReadyResult> {
  const result: PennedReadyResult = { sent: 0, dryRun: 0, alreadySent: 0, nothingToShow: 0, channelFailures: {}, partiallyDelivered: 0, failures: [], failuresTruncated: false };
  const everyone = (await repos.members.list({ status: "active" })).map((m) => m.id);
  const canOpenIds = [...(await canOpen(everyone))];
  if (canOpenIds.length === 0) return result;
  // Only a member with something in their year is told; the others skipped here are never logged, claimed or sent to.
  const withYear = await withSomething(canOpenIds);
  const memberIds = canOpenIds.filter((id) => withYear.has(id));
  result.nothingToShow = canOpenIds.length - memberIds.length;
  if (memberIds.length === 0) return result;

  const dedupKey = String(year);
  const [live, notifier, sent] = await Promise.all([liveFor(memberIds), createNotifier(repos, PENNED_READY_KIND, memberIds, { restrictTo: channels }), repos.notificationLog.sentKeys(PENNED_READY_KIND, memberIds.map((memberId) => ({ memberId })))]);
  const message = pennedReadyMessage(year);

  const sendTo = async (memberId: string) => {
    if (sent.get(memberId)?.has(dedupKey)) {
      result.alreadySent++;
      return;
    }
    if (!live.has(memberId)) {
      const wouldUse = notifier.channelsFor(memberId);
      if (wouldUse.length > 0) result.dryRun++;
      console.log("[penned-ready] DRY RUN", JSON.stringify({ memberId, wouldSend: wouldUse.length > 0, channels: wouldUse, year, text: message.text, url: message.url ?? null }));
      return;
    }
    // Opted out everywhere, or no address: no claim, so turning a channel on later still sends it.
    if (!notifier.canReach(memberId)) return;
    if (!(await repos.notificationLog.claim({ memberId }, PENNED_READY_KIND, dedupKey, new Date()))) return;
    const wanted = notifier.channelsFor(memberId);
    const delivered = await notifier.send(memberId, message);
    const failed = wanted.filter((channel) => !delivered.includes(channel));
    for (const channel of failed) result.channelFailures[channel] = (result.channelFailures[channel] ?? 0) + 1;
    if (failed.length > 0) {
      if (result.failures.length < MAX_LISTED_FAILURES) result.failures.push({ memberId, channels: failed });
      else result.failuresTruncated = true;
    }
    if (delivered.length > 0) {
      result.sent++;
      if (failed.length > 0) {
        result.partiallyDelivered++;
        // The member id and channels only: never the message or an address.
        console.error("[penned-ready] partial", JSON.stringify({ memberId, delivered, failed, year }));
      }
    }
    // Only a message that went nowhere can retry; a partial success stays claimed (as for every notification).
    else await repos.notificationLog.release({ memberId }, PENNED_READY_KIND, dedupKey);
  };

  for (const batch of chunk(memberIds, BATCH)) await Promise.all(batch.map(sendTo));
  // One message per run, so a bad day (the email provider's daily cap) alerts without flooding: counts only, no member ids or addresses.
  if (Object.keys(result.channelFailures).length > 0) {
    Sentry.captureMessage("Penned ready: some channels did not deliver", {
      level: "error",
      tags: { notification_kind: PENNED_READY_KIND },
      extra: { year, channelFailures: result.channelFailures, partiallyDelivered: result.partiallyDelivered, sent: result.sent },
    });
  }
  return result;
}
