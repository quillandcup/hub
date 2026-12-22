import type { GalleryOption } from "./entry-types";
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
 * The icon a push shows. The payload (`pushPayload()`) and the service worker (`public/sw.js`) name no icon, so the browser takes the
 * app's own: iOS the Home Screen icon of the installed Hub (the `apple` icon in `src/app/layout.tsx`, the one "Add to Home Screen"
 * uses), Android the install icon of the web app manifest (`src/app/manifest.ts`), and a computer the site's favicon (`icons.icon` in
 * the layout). A test checks each path is still the one the layout or the manifest names. Which of these a particular browser picks is
 * the browser's choice, not something the Hub sets.
 */
export const PUSH_ICON_BY_STYLE: Record<PushStyle, string> = {
  ios: "/billiebot.png",
  android: "/billiebot-192.png",
  computer: "/icon.png",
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
