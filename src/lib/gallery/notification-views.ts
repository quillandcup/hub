import { EMAIL_FROM, SLACK_BOT_COLOR, SLACK_BOT_NAME } from "@/lib/config";
import { renderNotificationEmail } from "@/emails/notifications";
import { slackBlocks } from "@/lib/channels/slack";
import { inAppRow, type InAppNotification } from "@/lib/channels/in-app";
import { pushPayload } from "@/lib/channels/web-push";
import type { OutboundMessage } from "@/lib/channels/types";
import { unsubscribePageUrl } from "@/lib/email-unsubscribe";
import { notificationKind, type NotificationKindId } from "@/lib/notifications/registry";

/**
 * One message as each channel draws it, built by the channel's own code (`renderNotificationEmail`, `slackBlocks`, `inAppRow`,
 * `pushPayload`), so the gallery shows what a send produces. Only the frames around the content (an email client, a Slack window,
 * a phone) are drawn by the gallery; they show the content faithfully and the surroundings plausibly, not pixel for pixel.
 */

/** How long after a message goes out the gallery draws the bell ("5m ago"). */
export const IN_APP_AGE_MS = 5 * 60_000;

/** The email as the sender builds it, with the per-kind unsubscribe link every real email carries. */
export async function emailView(kind: NotificationKindId, message: OutboundMessage, nonce?: string): Promise<{ subject: string; from: string; html: string }> {
  const unsubscribe = { label: `Unsubscribe from “${notificationKind(kind).label}” emails`, url: unsubscribePageUrl("sample-token") };
  const { subject, html } = await renderNotificationEmail(kind, { ...message, footerLinks: [...(message.footerLinks ?? []), unsubscribe] });
  return { subject, from: EMAIL_FROM, html: nonce ? withStyleNonce(html, nonce) : html };
}

/**
 * The email's `<style>` elements with the page's nonce. The email is shown in an iframe's `srcdoc`, which holds the page's policy
 * (src/lib/csp.ts: `style-src` takes nonced `<style>` tags only), so without it the browser blocks the email's own rule and logs a
 * violation. Only for the gallery's preview; a real email goes out as it is rendered.
 */
export function withStyleNonce(html: string, nonce: string): string {
  return html.replace(/<style(?![^>]*\snonce=)/g, `<style nonce="${nonce}"`);
}

/** The Slack blocks of the message, as the Slack channel posts them. */
export function slackView(message: OutboundMessage): { blocks: unknown[] } {
  return { blocks: slackBlocks(message) };
}

/** The title and text of the browser push, as the push channel builds its payload. */
export function pushView(kind: NotificationKindId, message: OutboundMessage, sentAt: string): { title: string; body: string } {
  const { title, body } = pushPayload(message, { kind, memberId: "sample" }, Date.parse(sentAt));
  return { title, body };
}

/** The in-app row the channel would store, as the bell and the banner read it, and the moment they are drawn at. */
export function inAppView(kind: NotificationKindId, message: OutboundMessage, sentAt: string): { notification: InAppNotification; now: Date } {
  const row = inAppRow("sample", message, { kind, memberId: "sample" });
  const now = new Date(Date.parse(sentAt) + IN_APP_AGE_MS);
  return {
    now,
    notification: {
      id: "sample",
      kind,
      text: row.text,
      url: row.url,
      createdAt: sentAt,
      read: false,
      banner: row.bannerUntil !== null && Date.parse(row.bannerUntil) > now.getTime(),
    },
  };
}

/** The bot's avatar as Slack shows an app without an uploaded icon: its initial on its brand colour. */
export function slackBotLogo(): string {
  return `data:image/svg+xml;utf8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="72" height="72"><rect width="72" height="72" rx="10" fill="${SLACK_BOT_COLOR}"/><text x="36" y="50" font-family="Helvetica,Arial,sans-serif" font-size="40" font-weight="700" text-anchor="middle" fill="#fff">${SLACK_BOT_NAME.slice(0, 1)}</text></svg>`)}`;
}
