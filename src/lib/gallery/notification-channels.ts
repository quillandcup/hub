/**
 * The ways a notification reaches a member, as the Demo gallery draws them: the steps of a Notifications entry, in order. Several are one
 * channel on different devices (Slack on a computer and on a phone; browser push on a computer, Android and an iPhone), since the
 * layout differs. `channel` is the delivery channel of `src/lib/channels/catalog.ts` the picture stands for.
 */
export const GALLERY_CHANNEL_VIEWS = [
  { id: "email", label: "Email", channel: "email" },
  { id: "slack", label: "Slack", channel: "slack" },
  { id: "slack-phone", label: "Slack on a phone", channel: "slack" },
  { id: "push-computer", label: "Push on a computer", channel: "web_push" },
  { id: "push-android", label: "Push on Android", channel: "web_push" },
  { id: "push-iphone", label: "Push on an iPhone", channel: "web_push" },
  { id: "in-app", label: "In the Hub", channel: "in_app" },
] as const;

export type GalleryChannelViewId = (typeof GALLERY_CHANNEL_VIEWS)[number]["id"];
