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
import SlackFrame from "@/app/(admin-bare)/admin/gallery/frame/[entry]/SlackFrame";
import FrameInert from "@/app/(admin-bare)/admin/gallery/frame/FrameInert";
import { NOTIFICATION_FIXTURES } from "@/content/gallery/notifications";
import type { PushStyle } from "@/app/(admin)/admin/pages/[slug]/devices";
import { GALLERY_CHANNEL_VIEWS, GALLERY_IN_APP_SURFACES, PUSH_ICON_BY_STYLE } from "@/lib/gallery/notification-channels";
import { PUSH_BADGE, PUSH_ICON } from "@/lib/push-icons";
import { IN_APP_AGE_MS, emailView, inAppView, pushView, slackBotLogo, slackView, withStyleNonce } from "@/lib/gallery/notification-views";
import { SLACK_BOT_NAME } from "@/lib/config";
import { NOTIFICATION_KINDS } from "@/lib/notifications/registry";
import { formatRelativeTime } from "@/lib/formatters";

const fixture = (kind: string) => NOTIFICATION_FIXTURES.find((f) => f.kind === kind)!;
const frame = async (kind: string, step: number, variant?: string, theme: "light" | "dark" = "light", device: "desktop" | "tablet" | "phone" = "desktop", pushStyle: PushStyle = "computer", surface?: string) =>
  (await NotificationFrame({ kind: kind as never, variant, step, theme, device, pushStyle, surface })) as ReactElement;

describe("the notification frame", () => {
  it("marks the frame the demo scenes screenshot, apart from the page's label", async () => {
    render(await frame("prickle_checkin", 1));
    const marked = document.querySelector("[data-frame]")!;
    expect(marked).toBeInTheDocument();
    expect(marked).not.toHaveTextContent("Slack"); // the channel label above the frame is outside it
    expect(await within(marked as HTMLElement).findByText("Direct message")).toBeInTheDocument();
  });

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
    const withNonce = (await NotificationFrame({ kind: "prickle_checkin", variant: undefined, step: 0, theme: "light", device: "desktop", pushStyle: "computer", nonce: "n0nce" })) as ReactElement;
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

  it("draws Slack as a window on a desktop or tablet and as the phone app on a phone, whatever the push look", async () => {
    for (const device of ["desktop", "tablet"] as const) {
      const { unmount } = render(await frame("chat_dm", 1, undefined, "light", device, "ios"));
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

  it.each([
    ["computer", "computer", PUSH_ICON],
    ["android", "Android phone", PUSH_ICON],
    ["ios", "iPhone or iPad", "/billiebot.png"],
  ] as const)("draws browser push in the %s look (%s) with the icon that platform shows, and the title and text the push channel builds", async (pushStyle, where, icon) => {
    const { container } = render(await frame("chat_dm", 2, undefined, "light", "desktop", pushStyle));
    expect(screen.getByText("New message from Cleo")).toBeInTheDocument();
    expect(screen.getByText("Cleo sent you a direct message.")).toBeInTheDocument();
    expect(screen.getByText(new RegExp(`Browser push on ${where}`))).toBeInTheDocument();
    expect(screen.queryByText("10:42") !== null).toBe(pushStyle !== "computer");
    // The icon is the app's own, not a letter standing in for it.
    expect(container.querySelector(`img[src="${icon}"]`)).not.toBeNull();
    expect(icon).toBe(PUSH_ICON_BY_STYLE[pushStyle]);
    // Only Android draws the small status-bar badge.
    expect(container.querySelector(`img[src="${PUSH_BADGE}"]`) !== null).toBe(pushStyle === "android");
  });

  it("draws the Android badge as a black silhouette on the light lock screen and white on the dark one", async () => {
    const light = render(await frame("chat_dm", 2, undefined, "light", "phone", "android"));
    expect(light.container.querySelector(`img[src="${PUSH_BADGE}"]`)).toHaveClass("brightness-0");
    light.unmount();
    const dark = render(await frame("chat_dm", 2, undefined, "dark", "phone", "android"));
    expect(dark.container.querySelector(`img[src="${PUSH_BADGE}"]`)).not.toHaveClass("brightness-0");
  });

  it("draws the Android lock screen with its own clock and card shape, and the dark colours in the dark theme", async () => {
    const { container, unmount } = render(await frame("chat_dm", 2, undefined, "dark", "phone", "android"));
    expect(screen.getByText("10:42")).toHaveClass("text-left");
    expect(container.querySelector(`img[src="${PUSH_ICON}"]`)).toHaveClass("rounded-full");
    expect(container.querySelector("div.rounded-3xl")?.className).toContain("bg-[#2c2e34]/95");
    unmount();
    const ios = render(await frame("chat_dm", 2, undefined, "light", "phone", "ios"));
    expect(screen.getByText("10:42")).toHaveClass("text-center");
    expect(ios.container.querySelector("img")).not.toHaveClass("rounded-full");
    expect(ios.container.querySelector("div.rounded-2xl")?.className).toContain("bg-white/95");
  });

  it("draws the bell, by default or when it is chosen, with the app's own panel counting from the pinned time", async () => {
    for (const surface of [undefined, "bell", "nowhere"]) {
      const { unmount } = render(await frame("prickle_checkin", 3, undefined, "dark", "desktop", "computer", surface));
      const bell = screen.getByRole("region", { name: "The bell" });
      expect(within(bell).getByText("5m ago")).toBeInTheDocument();
      expect(within(bell).getByText("Mark all as read")).toBeEnabled();
      expect(screen.queryByRole("region", { name: "The banner under the header" })).not.toBeInTheDocument();
      unmount();
    }
  });

  it("draws the banner alone for a time-sensitive message", async () => {
    render(await frame("prickle_checkin", 3, undefined, "light", "desktop", "computer", "banner"));
    const banner = screen.getByRole("region", { name: "The banner under the header" });
    expect(within(banner).getByRole("region", { name: "Time-sensitive notifications" })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "The bell" })).not.toBeInTheDocument();
  });

  it("says a message that is not time-sensitive gets no banner, instead of drawing an empty one", async () => {
    render(await frame("chat_dm", 3, undefined, "light", "desktop", "computer", "banner"));
    expect(screen.getByText(/not time-sensitive, so it does not get a banner/)).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Time-sensitive notifications" })).not.toBeInTheDocument();
  });

  it("draws the notification center as a row of the Notifications page's own table, with the same message", async () => {
    render(await frame("prickle_checkin", 3, undefined, "light", "desktop", "computer", "center"));
    const center = screen.getByRole("region", { name: "The notification center" });
    expect(within(center).getByRole("heading", { name: "Notifications" })).toBeInTheDocument();
    const row = within(center).getAllByRole("row")[1];
    expect(within(row).getByText("Prickle check-ins")).toBeInTheDocument();
    expect(within(row).getByText("5m ago")).toBeInTheDocument();
    expect(within(row).getByRole("img", { name: "Unread" })).toBeInTheDocument();
    expect(within(center).getByRole("columnheader", { name: /Received/ })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "The bell" })).not.toBeInTheDocument();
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
          // Every channel at every device; push in each look and In the Hub on each surface (the controls that exist on those steps).
          const channel = GALLERY_CHANNEL_VIEWS[step].id;
          const draws =
            channel === "push"
              ? (["ios", "android", "computer"] as const).map((look) => ({ device: "desktop" as const, look, surface: undefined }))
              : channel === "in-app"
                ? GALLERY_IN_APP_SURFACES.map((surface) => ({ device: "desktop" as const, look: "computer" as const, surface: surface.id }))
                : (["desktop", "tablet", "phone"] as const).map((device) => ({ device, look: "computer" as const, surface: undefined }));
          for (const { device, look, surface } of draws) {
            const { unmount } = render(await frame(kind.id, step, variant.id, "light", device, look, surface));
            expect(screen.getByRole("group", { name: `${step + 1} of ${GALLERY_CHANNEL_VIEWS.length}` }), `${kind.id}/${variant.id}/${step}/${device}/${look}/${surface}`).toBeInTheDocument();
            unmount();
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

describe("the Slack frame as the app's Home tab", () => {
  const blocks = [{ type: "section", text: { type: "mrkdwn", text: "*Hedgie Hub* home" } }];

  it("draws the window with its Home, Messages and About tabs and no direct-message label", async () => {
    render(<SlackFrame blocks={blocks} name="Billie" logo="" sentAt="2026-12-28T15:00:00.000Z" theme="light" phone={false} home />);
    expect(await screen.findByText("Hedgie Hub")).toBeInTheDocument();
    for (const tab of ["Home", "Messages", "About"]) expect(screen.getByText(tab)).toBeInTheDocument();
    expect(screen.queryByText("Direct message")).not.toBeInTheDocument();
  });

  it("draws the phone app with the tabs and without the message box, in the dark theme too", async () => {
    render(<SlackFrame blocks={blocks} name="Billie" logo="" sentAt="2026-12-28T15:00:00.000Z" theme="dark" phone home />);
    expect(await screen.findByText("Hedgie Hub")).toBeInTheDocument();
    expect(screen.getByText("About")).toBeInTheDocument();
    expect(screen.queryByText("Message Billie")).not.toBeInTheDocument();
  });
});
