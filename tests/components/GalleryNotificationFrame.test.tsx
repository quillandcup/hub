// @vitest-environment jsdom
/**
 * A notification kind as each channel shows it in the Demo gallery frame: drawn from the committed message by the channel's own code
 * (the email template, the Slack blocks, the push payload, the in-app row). Rendered here at every step of a few kinds.
 */
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import type { ReactElement } from "react";

vi.mock("next/navigation", () => import("@/tests/helpers/server-page").then((m) => m.nextNavigationModule));

import NotificationFrame from "@/app/(admin-bare)/admin/gallery/frame/[entry]/NotificationFrame";
import FrameInert from "@/app/(admin-bare)/admin/gallery/frame/FrameInert";
import { NOTIFICATION_FIXTURES } from "@/content/gallery/notifications";
import { GALLERY_CHANNEL_VIEWS, GALLERY_PUSH_PLATFORMS } from "@/lib/gallery/notification-channels";
import { IN_APP_AGE_MS, emailView, inAppView, pushView, slackBotLogo, slackView, withStyleNonce } from "@/lib/gallery/notification-views";
import { SLACK_BOT_NAME } from "@/lib/config";
import { NOTIFICATION_KINDS } from "@/lib/notifications/registry";
import { formatRelativeTime } from "@/lib/formatters";

const fixture = (kind: string) => NOTIFICATION_FIXTURES.find((f) => f.kind === kind)!;
const frame = async (kind: string, step: number, variant?: string, theme: "light" | "dark" = "light", device: "desktop" | "tablet" | "phone" = "desktop", platform?: string) =>
  (await NotificationFrame({ kind: kind as never, variant, step, theme, device, platform })) as ReactElement;

describe("the notification frame", () => {
  it("draws the email with its subject, sender and the real template in the body", async () => {
    render(await frame("prickle_checkin", 0));
    const checkin = fixture("prickle_checkin").variants[0].message;
    expect(screen.getByRole("group", { name: `1 of ${GALLERY_CHANNEL_VIEWS.length}` })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: checkin.text })).toBeInTheDocument();
    const html = (screen.getByTitle("Email") as HTMLIFrameElement).getAttribute("srcdoc") ?? "";
    expect(html).toContain("Check in");
    // The per-kind unsubscribe link every real email carries.
    expect(html).toContain("Unsubscribe from");
  });

  it("carries the page's nonce on the email's own style, so the page's policy lets the iframe keep it", async () => {
    const withNonce = (await NotificationFrame({ kind: "prickle_checkin", variant: undefined, step: 0, theme: "light", device: "desktop", platform: undefined, nonce: "n0nce" })) as ReactElement;
    render(withNonce);
    expect((screen.getByTitle("Email") as HTMLIFrameElement).getAttribute("srcdoc")).toContain('<style nonce="n0nce"');
  });

  it("draws Slack once the page is in the browser, from the blocks the Slack channel posts, on a desktop and on a phone", async () => {
    const { unmount } = render(await frame("prickle_checkin", 1));
    expect(screen.getByRole("group", { name: `2 of ${GALLERY_CHANNEL_VIEWS.length}` })).toBeInTheDocument();
    expect(await screen.findByText("Join the prickle on Zoom")).toBeInTheDocument();
    expect(screen.getByText("Direct message")).toBeInTheDocument();
    unmount();
    render(await frame("chat_dm", 1, undefined, "dark", "phone"));
    expect(await screen.findByText(/sent you a direct message/)).toBeInTheDocument();
    expect(screen.getByText(`Message ${SLACK_BOT_NAME}`)).toBeInTheDocument();
  });

  it("draws Slack as a window on a desktop or tablet and as the phone app on a phone, whatever the platform", async () => {
    for (const device of ["desktop", "tablet"] as const) {
      const { unmount } = render(await frame("chat_dm", 1, undefined, "light", device, "iphone"));
      expect(await screen.findByText("Direct message")).toBeInTheDocument();
      unmount();
    }
    render(await frame("chat_dm", 1, undefined, "light", "phone", "computer"));
    expect(await screen.findByText(`Message ${SLACK_BOT_NAME}`)).toBeInTheDocument();
    expect(screen.queryByText("Direct message")).not.toBeInTheDocument();
  });

  it("draws the Slack window in the dark theme with its own border, and leaves room under the message for an open list", async () => {
    const { container } = render(await frame("chat_dm", 1, undefined, "dark", "desktop", "computer"));
    expect(await screen.findByText("Direct message")).toBeInTheDocument();
    const window = container.querySelector("div.w-\\[720px\\]");
    expect(window?.className).toContain("border-[#383b40]");
    expect(window?.className).not.toContain("overflow-hidden");
    expect(container.querySelector("div.min-h-\\[26rem\\]")).not.toBeNull();
  });

  it("starts push on the first platform when none or an unknown one is named", async () => {
    render(await frame("chat_dm", 2, undefined, "light", "desktop", "nokia"));
    expect(screen.getByText(/Browser push on iPhone/)).toBeInTheDocument();
  });

  it.each([
    ["computer", "computer"],
    ["android", "Android phone"],
    ["iphone", "iPhone"],
  ])("draws browser push on the %s platform (%s), with the title and text the push channel builds, whatever the device", async (platform, device) => {
    render(await frame("chat_dm", 2, undefined, "light", "desktop", platform));
    expect(screen.getByText("New message from Cleo")).toBeInTheDocument();
    expect(screen.getByText("Cleo sent you a direct message.")).toBeInTheDocument();
    expect(screen.getByText(new RegExp(`Browser push on ${device}`))).toBeInTheDocument();
    expect(screen.queryByText("10:42") !== null).toBe(device !== "computer");
  });

  it("draws the bell with the app's own panel and a banner for a time-sensitive message, counting from the pinned time", async () => {
    render(await frame("prickle_checkin", 3, undefined, "dark"));
    expect(screen.getByRole("region", { name: "The banner under the header" })).toBeInTheDocument();
    const bell = screen.getByRole("region", { name: "The bell" });
    expect(within(bell).getByText("5m ago")).toBeInTheDocument();
    expect(within(bell).getByText("Mark all as read")).toBeEnabled();
  });

  it("draws no banner for a message that is not time-sensitive", async () => {
    render(await frame("chat_dm", 3));
    expect(screen.queryByRole("region", { name: "The banner under the header" })).not.toBeInTheDocument();
    expect(screen.getByRole("region", { name: "The bell" })).toBeInTheDocument();
  });

  it("opens the chosen version of a kind, the first for an unknown one, and the first channel for a bad step", async () => {
    render(await frame("big_sister_match", 2, "big-sister"));
    expect(screen.getByText(/You're a Big Sister/)).toBeInTheDocument();
    render(await frame("big_sister_match", 2, "nobody"));
    expect(screen.getAllByText(/Meet your Big Sister/).length).toBeGreaterThan(0);
    render(await frame("prickle_nudge", 99));
    expect(screen.getAllByRole("group", { name: `1 of ${GALLERY_CHANNEL_VIEWS.length}` }).length).toBeGreaterThan(0);
  });

  it("draws every kind on every channel, with each variant", async () => {
    for (const kind of NOTIFICATION_KINDS) {
      for (const variant of fixture(kind.id).variants) {
        for (let step = 0; step < GALLERY_CHANNEL_VIEWS.length; step++) {
          // Every channel at every device and, for push, every platform.
          for (const device of ["desktop", "tablet", "phone"] as const) {
            for (const platform of GALLERY_PUSH_PLATFORMS) {
              const { unmount } = render(await frame(kind.id, step, variant.id, "light", device, platform.id));
              expect(screen.getByRole("group", { name: `${step + 1} of ${GALLERY_CHANNEL_VIEWS.length}` }), `${kind.id}/${variant.id}/${step}/${device}/${platform.id}`).toBeInTheDocument();
              unmount();
            }
          }
        }
      }
    }
  });

  it("is a 404 for a kind with no fixture", async () => {
    await expect(frame("nothing", 0)).rejects.toThrow();
  });
});

describe("a link in a frame", () => {
  it("does nothing when clicked, so the live Hub does not load inside the frame", () => {
    render(
      <FrameInert>
        <a href="/prickles">Open</a>
        <button type="button">Plain</button>
      </FrameInert>,
    );
    const link = screen.getByRole("link", { name: "Open" });
    expect(fireEvent.click(link)).toBe(false);
    expect(fireEvent.click(screen.getByRole("button", { name: "Plain" }))).toBe(true);
  });
});

describe("one message on each channel", () => {
  const checkin = fixture("prickle_checkin");
  const message = checkin.variants[0].message;

  it("renders the email through the real template, with the unsubscribe link added", async () => {
    const email = await emailView("prickle_checkin", message);
    expect(email.subject).toBe(message.text);
    expect(email.from).toContain("<");
    expect(email.html).toContain("Unsubscribe from");
  });

  it("puts a nonce on every style element of the email, and leaves one that has its own", async () => {
    const email = await emailView("prickle_checkin", message, "abc");
    expect(email.html).toContain('<style nonce="abc"');
    expect(email.html).not.toMatch(/<style>/);
    expect(withStyleNonce('<style>a{}</style><style type="text/css">b{}</style><style nonce="mine">c{}</style>', "abc")).toBe(
      '<style nonce="abc">a{}</style><style nonce="abc" type="text/css">b{}</style><style nonce="mine">c{}</style>',
    );
  });

  it("builds Slack blocks with the footer link, and the bot's logo from its name and colour", () => {
    expect(JSON.stringify(slackView(message).blocks)).toContain("Notification settings");
    expect(decodeURIComponent(slackBotLogo())).toContain(`>${SLACK_BOT_NAME.slice(0, 1)}<`);
  });

  it("builds the push title and text", () => {
    expect(pushView("prickle_checkin", message, checkin.sentAt).body).toBe(message.text);
    expect(pushView("intro_nudge", fixture("intro_nudge").variants[0].message, checkin.sentAt).title).toBe("Say hello in #start-here");
  });

  it("builds the in-app row, a banner only while a time-sensitive message is still current", () => {
    const view = inAppView("prickle_checkin", message, checkin.sentAt);
    expect(view.notification).toMatchObject({ kind: "prickle_checkin", read: false, banner: true, text: message.text });
    expect(view.notification.url).toMatch(/^\//);
    expect(view.now.getTime() - Date.parse(checkin.sentAt)).toBe(IN_APP_AGE_MS);
    // The same message, once its window is over.
    const late = inAppView("prickle_checkin", { ...message, timeSensitiveUntil: new Date(Date.parse(checkin.sentAt) + 60_000).toISOString() }, checkin.sentAt);
    expect(late.notification.banner).toBe(false);
    expect(inAppView("chat_dm", fixture("chat_dm").variants[0].message, checkin.sentAt).notification.banner).toBe(false);
  });
});

describe("relative time", () => {
  it("counts from the moment it is given, not from the clock", () => {
    const at = new Date("2026-12-28T15:05:00.000Z");
    expect(formatRelativeTime("2026-12-28T15:00:00.000Z", "America/New_York", at)).toBe("5m ago");
    expect(formatRelativeTime("2026-12-28T12:00:00.000Z", "America/New_York", at)).toBe("3h ago");
  });
});
