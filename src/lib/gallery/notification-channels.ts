import type { GalleryOption } from "./entry-types";
import { PUSH_BADGE, PUSH_ICON } from "@/lib/push-icons";
import type { PushStyle } from "@/app/(admin)/admin/pages/[slug]/devices";

/**
 * The ways a notification reaches a member, as the Demo gallery draws them: the steps of a Notifications entry, in order. One per
 * delivery channel of `src/lib/channels/catalog.ts` (`channel`). The device a channel is seen on is not a channel: the viewer's
 * Desktop / Tablet / Phone pill and its Model picker set the frame's size, and Slack and browser push follow them (the phone app on a
 * phone, the lock screen of the chosen model).
 */
export const GALLERY_CHANNEL_VIEWS = [
  { id: "email", label: "Email", channel: "email" },
  { id: "slack", label: "Slack", channel: "slack" },
  { id: "push", label: "Push", channel: "web_push" },
  { id: "in-app", label: "In the Hub", channel: "in_app" },
] as const;

export type GalleryChannelViewId = (typeof GALLERY_CHANNEL_VIEWS)[number]["id"];

/** The query parameter that carries the viewer's chosen model (a name from `devices.ts`) to the frame, so a push is drawn for that model. */
export const MODEL_PARAM = "model";

/** What the frame says a push is shown on, by look. */
export const PUSH_STYLE_DESCRIPTION: Record<PushStyle, string> = {
  ios: "iPhone or iPad, with the Hub added to the Home Screen",
  android: "Android phone",
  computer: "computer",
};

/**
 * The icon a push shows, by look: what the platform draws, not only what the payload names. The payload and the service worker name
 * `PUSH_ICON` and `PUSH_BADGE` (`src/lib/push-icons.ts`).
 * - iOS (the Hub added to the Home Screen) shows the app's own icon and ignores the `icon` option: the `apple` icon of the layout.
 * - Android Chrome shows `icon` beside the text, and `badge` as a small monochrome silhouette in the status bar.
 * - Chrome, Edge and Firefox on a computer show `icon`. macOS Safari shows the site's own icon instead, so the computer look is the
 *   Chrome one, not Safari's.
 * Sources: MDN (`ServiceWorkerRegistration.showNotification`) for `icon` and `badge`; for iOS and Safari ignoring `icon`, only
 * secondary write-ups of WebKit's behaviour (docs/TODO.md, "The push icon per browser"). Tests check each path against the layout and
 * the constants.
 */
export const PUSH_ICON_BY_STYLE: Record<PushStyle, string> = {
  ios: "/billiebot.png",
  android: PUSH_ICON,
  computer: PUSH_ICON,
};

/** The status-bar image of a look that draws one: only Android does. */
export const PUSH_BADGE_BY_STYLE: Partial<Record<PushStyle, string>> = {
  android: PUSH_BADGE,
};

/** The query parameter of the Surface control. */
export const IN_APP_SURFACE_PARAM = "surface";

/** Where "In the Hub" shows a message: the strip under the header, the bell's list, or a row of the full Notifications page. */
export const GALLERY_IN_APP_SURFACES = [
  { id: "bell", label: "Bell" },
  { id: "banner", label: "Banner" },
  { id: "center", label: "Notification center" },
] as const;

export type GalleryInAppSurfaceId = (typeof GALLERY_IN_APP_SURFACES)[number]["id"];

/** The Surface control of a notification: shown on the "In the Hub" step only. */
export const GALLERY_IN_APP_OPTION = {
  id: IN_APP_SURFACE_PARAM,
  label: "Surface",
  choices: GALLERY_IN_APP_SURFACES.map((s) => ({ id: s.id, label: s.label })),
  shownOnSteps: ["In the Hub"],
} satisfies GalleryOption;

/** The surface the control names; the bell (what the app shows first) when missing or unknown. */
export const inAppSurface = (id: string | undefined): GalleryInAppSurfaceId => GALLERY_IN_APP_SURFACES.find((s) => s.id === id)?.id ?? "bell";
