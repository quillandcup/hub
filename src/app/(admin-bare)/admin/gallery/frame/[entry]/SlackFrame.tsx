"use client";

import { useLayoutEffect, useRef, useSyncExternalStore, type ComponentProps } from "react";
import { sameOriginImages } from "@/lib/gallery/slack-blocks";
import { Message } from "slack-blocks-to-jsx";
import "slack-blocks-to-jsx/dist/style.css";
import "./slack-select.css";
import type { GalleryTheme } from "@/lib/gallery/view-state";
import SlackWindow from "./SlackWindow";

type Blocks = ComponentProps<typeof Message>["blocks"];

/**
 * A Slack direct message from the bot, drawn from the blocks the Slack channel posts (`slackBlocks()`), by the same renderer the
 * demo scenes use. The window around it (or the phone) is drawn here, not Slack's own (`SlackWindow`). The library formats the time in the
 * browser's zone, so the message is drawn once the page is in the browser, never on the server (the two would disagree). `home` draws the
 * app's Home tab (the blocks the app publishes there) instead of a direct message: the same window with its Home, Messages and About tabs.
 */
export default function SlackFrame({ blocks, name, logo, sentAt, theme, phone, home = false }: { blocks: unknown[]; name: string; logo: string; sentAt: string; theme: GalleryTheme; phone: boolean; home?: boolean }) {
  const hydrated = useSyncExternalStore(
    () => () => {},
    () => true,
    () => false,
  );
  const holder = useRef<HTMLDivElement>(null);
  // The library's picture toggle is an icon-only button; give it a name (its text-less control would fail the page checks).
  useLayoutEffect(() => {
    holder.current?.querySelectorAll("button").forEach((button) => {
      if (!button.textContent?.trim() && !button.hasAttribute("aria-label")) button.setAttribute("aria-label", "Show or hide the picture");
    });
  }, [hydrated, blocks]);
  const message = hydrated ? <Message blocks={sameOriginImages(blocks) as Blocks} name={name} logo={logo} time={new Date(sentAt)} theme={theme} /> : null;
  return (
    <SlackWindow title={name} subtitle={phone ? "App" : "Direct message"} theme={theme} phone={phone} home={home}>
      <div ref={holder} className="contents">{message}</div>
    </SlackWindow>
  );
}
