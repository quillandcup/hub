import { NOTIFICATION_CHANNELS, NOTIFICATION_KINDS, type NotificationKindId } from "@/lib/notifications/registry";
import { NOTIFICATION_FIXTURES } from "@/content/gallery/notifications";
import type { GalleryEntry } from "./entry-types";
import { GALLERY_CHANNEL_VIEWS, GALLERY_IN_APP_OPTION } from "./notification-channels";

/** The gallery entry id for a notification kind (`prickle_checkin` is `notification-prickle-checkin`). */
export const notificationEntryId = (kind: string) => `notification-${kind.replace(/_/g, "-")}`;

/** The kind an entry id stands for, or undefined for any other entry. */
export const notificationKindOfEntry = (entryId: string): NotificationKindId | undefined => NOTIFICATION_KINDS.find((k) => notificationEntryId(k.id) === entryId)?.id;

const channelName = (id: string) => NOTIFICATION_CHANNELS.find((c) => c.id === id)?.label ?? id;

/** The sentence under the frame: who gets it, on what, until they choose. */
export function notificationNote(kind: NotificationKindId): string {
  const def = NOTIFICATION_KINDS.find((k) => k.id === kind)!;
  const defaults = def.defaultChannels as readonly string[];
  const newcomer = ("newcomerDefaultChannels" in def ? def.newcomerDefaultChannels : undefined) as readonly string[] | undefined;
  const list = (ids: readonly string[]) => ids.map(channelName).join(", ");
  const on = defaults.length > 0 ? `Goes to ${list(defaults)} until a member chooses.` : newcomer ? `Off until a member turns it on, except for new members (${list(newcomer)}).` : "Off until a member turns it on.";
  return `${def.description} ${on}${"staffOnly" in def && def.staffOnly ? " Staff only." : ""}`;
}

/**
 * One entry per notification kind, under "Notifications": the versions of its message are the personas, and the ways it reaches a member
 * (email, Slack, push, the bell) are the steps. `NOTIFICATION_FIXTURES` has a record for every kind (the sample builder is a
 * `Record` over the registry), so a new kind gets an entry here without anyone remembering to add one.
 */
export const NOTIFICATION_GALLERY_ENTRIES: readonly GalleryEntry[] = NOTIFICATION_KINDS.map((def) => {
  const fixture = NOTIFICATION_FIXTURES.find((f) => f.kind === def.id);
  return {
    id: notificationEntryId(def.id),
    section: "Notifications",
    title: def.label,
    keywords: ["notification", "message", "email", "slack", "push", "bell", "in-app", def.category, def.id],
    personaLabel: "Version",
    stepLabel: "Channel",
    options: [GALLERY_IN_APP_OPTION],
    note: notificationNote(def.id),
    personas: (fixture?.variants ?? []).map((v) => ({
      id: v.id,
      label: v.label,
      description: v.description,
      now: fixture!.sentAt,
      steps: GALLERY_CHANNEL_VIEWS.map((c) => c.label),
    })),
  };
});
