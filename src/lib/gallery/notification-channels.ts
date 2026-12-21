import type { GalleryOption } from "./entry-types";

/**
 * The ways a notification reaches a member, as the Demo gallery draws them: the steps of a Notifications entry, in order. One per
 * delivery channel of `src/lib/channels/catalog.ts` (`channel`). The device a channel is seen on is not a channel: the viewer's
 * Desktop / Tablet / Phone pill sets the frame's width (and so Slack's window or phone), and browser push has its own Platform control.
 */
export const GALLERY_CHANNEL_VIEWS = [
  { id: "email", label: "Email", channel: "email" },
  { id: "slack", label: "Slack", channel: "slack" },
  { id: "push", label: "Push", channel: "web_push" },
  { id: "in-app", label: "In the Hub", channel: "in_app" },
] as const;

export type GalleryChannelViewId = (typeof GALLERY_CHANNEL_VIEWS)[number]["id"];

/** Where a browser push shows up: the surroundings differ (a lock screen on a phone, the corner of a desktop). */
export const GALLERY_PUSH_PLATFORMS = [
  { id: "iphone", label: "iPhone", description: "iPhone, with the Hub added to the Home Screen" },
  { id: "android", label: "Android", description: "Android phone" },
  { id: "computer", label: "Computer", description: "computer" },
] as const;

export type GalleryPushPlatformId = (typeof GALLERY_PUSH_PLATFORMS)[number]["id"];

/** The query parameter of the Platform control. */
export const PUSH_PLATFORM_PARAM = "platform";

/** The Platform control of a notification: shown on the Push step only, and following the device pill (a phone is an iPhone, a desktop a computer; a tablet leaves it as chosen). */
export const GALLERY_PUSH_OPTION = {
  id: PUSH_PLATFORM_PARAM,
  label: "Platform",
  choices: GALLERY_PUSH_PLATFORMS.map((p) => ({ id: p.id, label: p.label })),
  shownOnSteps: ["Push"],
  defaultByDevice: { phone: "iphone", desktop: "computer" },
} satisfies GalleryOption;

export const pushPlatform = (id: string | undefined) => GALLERY_PUSH_PLATFORMS.find((p) => p.id === id) ?? GALLERY_PUSH_PLATFORMS[0];
