import { APP_URL } from "@/lib/config";
import type { OutboundMessage } from "@/lib/channels/types";
import { NOTIFICATION_KINDS, type NotificationKindId } from "@/lib/notifications/registry";
import { NOTIFICATION_SETTINGS_PATH } from "@/lib/notifications/notify";
import type { ChangelogEntry } from "@/content/changelog";
import { digestMessage } from "@/lib/changelog/digest";
import { chatNotificationMessage } from "@/lib/chat/notifications";
import { activityMessage, mentionMessage, moderationMessage, replyMessage } from "@/lib/courses/comment-notifications";
import { bigSisterMessageForMentor, bigSisterMessageForNewMember } from "@/lib/mentorship-intro";
import { introNudgeMessage, prickleNudgeMessage } from "@/lib/member-reminders";
import { checkinMessage, checkoutMessage } from "@/lib/prickle-checkin-dms";
import { pennedReadyMessage } from "@/lib/penned-notify";
import { welcomeMessage } from "@/lib/welcome-notify";
import { GALLERY_NOW } from "@/lib/gallery/penned-personas";

/**
 * The messages members receive, for the Demo gallery's Notifications section: each notification kind's real message builder, given
 * invented inputs, so the gallery shows what the code makes and never a retyped copy. A fixture is the `OutboundMessage` a send
 * hands every channel (Slack blocks, email, push and the bell all draw from it). `pnpm gallery:fixtures` writes them to
 * `src/content/gallery/notifications.ts`; `tests/lib/gallery-notification-fixtures.test.ts` fails when that file differs from this.
 *
 * `BUILDERS` is a `Record` over `NotificationKindId`, so a kind added to the registry without a sample here fails `pnpm typecheck`.
 */

/** What one variant of a kind is, in the persona list: a message, and who it goes to. */
export interface NotificationVariant {
  id: string;
  label: string;
  description: string;
  message: OutboundMessage;
}

export interface NotificationFixture {
  kind: NotificationKindId;
  /** The instant the message went out (an instant): the bell's "5m ago" and the Slack time are measured from it, not from the server's clock. */
  sentAt: string;
  variants: NotificationVariant[];
}

const SENT_AT = GALLERY_NOW.toISOString();
const minutes = (n: number) => new Date(GALLERY_NOW.getTime() + n * 60_000).toISOString();

/** The settings link a real send carries on every channel. */
const SETTINGS_LINK = { label: "Notification settings", url: `${APP_URL}${NOTIFICATION_SETTINGS_PATH}` };
const withFooter = (message: OutboundMessage): OutboundMessage => ({ ...message, footerLinks: [SETTINGS_LINK] });

const variant = (id: string, label: string, description: string, message: OutboundMessage): NotificationVariant => ({ id, label, description, message: withFooter(message) });

/** An invented release note, so the digest sample does not change every time the real changelog does. */
const SAMPLE_ENTRY: ChangelogEntry = {
  slug: "sample-reading-view",
  date: "2026-12-21",
  audience: "product",
  category: "new",
  title: "A calmer way to read your progress",
  summary: "Your goals page now shows a week at a glance, so you can see what you wrote without scrolling.",
  body: "A week at a glance on your goals page.",
};

/** The Zoom details a check-in carries from the prickle join settings (invented). */
const JOIN = { url: "https://zoom.example.com/j/0000000000", meetingId: "000 0000 0000", passcode: "example" };

const LESSON_URL = `${APP_URL}/courses/sample-course/lessons/sample-lesson?comment=sample-comment`;

const BUILDERS: Record<NotificationKindId, () => NotificationVariant[]> = {
  prickle_checkin: () => [
    variant(
      "default",
      "Twenty minutes before",
      "Sent about 20 minutes before a prickle starts; a banner in the Hub until the prickle ends.",
      checkinMessage({ id: "sample-prickle", typeName: "Sprint Prickle", startTime: minutes(20), endTime: minutes(80) }, null, {
        join: JOIN,
      }),
    ),
  ],
  prickle_checkout: () => [
    variant(
      "default",
      "Near the end",
      "Sent a few minutes before a prickle ends; a banner for a few hours afterwards.",
      checkoutMessage({ id: "sample-prickle", typeName: "Sprint Prickle", title: "Sunday Sprint", startTime: minutes(-55), endTime: minutes(5) }, null, []),
    ),
  ],
  intro_nudge: () => [variant("default", "Weekly nudge", "For a new member, until they have said hello.", introNudgeMessage("C0SAMPLE000"))],
  prickle_nudge: () => [
    variant("first", "First prickle", "For a member with nothing on their calendar yet.", prickleNudgeMessage("first")),
    variant("lapsed", "Away for a while", "For a member who has not been to a prickle in a while.", prickleNudgeMessage("lapsed")),
    variant("next", "Next prickle", "For a member who has been recently and has nothing coming up.", prickleNudgeMessage("next")),
  ],
  big_sister_match: () => [
    variant("new-member", "To the new member", "Who their big sister is.", bigSisterMessageForNewMember("Cleo", "sample")),
    variant("big-sister", "To the big sister", "Who they are looking after.", bigSisterMessageForMentor("Cleo", "Ada", "sample")),
  ],
  changelog_digest: () => [variant("single", "One thing new", "A quiet week with one addition.", digestMessage([SAMPLE_ENTRY]))],
  welcome: () => [variant("default", "A new member's welcome", "Once, when a member joins: how to sign in and a few things to try first.", welcomeMessage())],
  marketing: () => [variant("default", "A note from the team", "A staff-written email to former members; the real ones have their own layout.", { text: "A note from the Quill & Cup team", url: APP_URL })],
  penned_ready: () => [variant("default", "Ready to look through", "Once a year, when the year in review is ready.", pennedReadyMessage(2026))],
  chat_dm: () => [
    variant("dm", "A direct message", "Someone wrote to the member and they have not read it.", chatNotificationMessage("chat_dm", { authorName: "Cleo", channelKind: "dm", channelName: null, channelId: null, threadRootId: null })),
    variant("group", "A group conversation", "A message in a conversation with several people.", chatNotificationMessage("chat_dm", { authorName: "Cleo", channelKind: "group_dm", channelName: null, channelId: null, threadRootId: null })),
  ],
  chat_mention: () => [
    variant("default", "Mentioned in a channel", "Someone mentioned the member in a channel.", chatNotificationMessage("chat_mention", { authorName: "Cleo", channelKind: "channel", channelName: "writing-sprints", channelId: null, threadRootId: null })),
  ],
  chat_channel_message: () => [
    variant("default", "A followed channel", "A new message in a channel the member follows closely.", chatNotificationMessage("chat_channel_message", { authorName: "Cleo", channelKind: "channel", channelName: "writing-sprints", channelId: null, threadRootId: null })),
  ],
  lesson_comment_reply: () => [
    variant("default", "A reply to your comment", "Someone replied under a lesson.", replyMessage("lesson_comment_reply", { authorName: "Cleo", lessonTitle: "Writing your first scene", url: LESSON_URL, lessonId: "sample-lesson" })),
  ],
  lesson_comment_instructor_reply: () => [
    variant("default", "An instructor answered", "An instructor replied to a question.", replyMessage("lesson_comment_instructor_reply", { authorName: "Linden", lessonTitle: "Writing your first scene", url: LESSON_URL, lessonId: "sample-lesson" })),
    variant("follower", "A thread you follow", "An instructor replied in a thread the member follows.", replyMessage("lesson_comment_instructor_reply", { authorName: "Linden", lessonTitle: "Writing your first scene", url: LESSON_URL, lessonId: "sample-lesson", audience: "follower" })),
  ],
  lesson_comment_mention: () => [
    variant("default", "Mentioned in a comment", "Someone mentioned the member with @.", mentionMessage({ authorName: "Cleo", lessonTitle: "Writing your first scene", url: LESSON_URL, lessonId: "sample-lesson" })),
  ],
  lesson_comment_activity: () => [
    variant(
      "default",
      "Once-a-day roundup",
      "Lessons the member follows have new comments.",
      activityMessage([
        { lessonId: "sample-lesson", title: "Writing your first scene", url: LESSON_URL, count: 3 },
        { lessonId: "sample-lesson-2", title: "Revising with fresh eyes", url: LESSON_URL, count: 1 },
      ]),
    ),
  ],
  lesson_comment_moderation: () => [
    variant(
      "default",
      "Comments waiting",
      "For staff: reported or held comments.",
      moderationMessage([
        { courseId: "sample-course", courseTitle: "Story Basics", reported: 1, held: 2 },
        { courseId: "sample-course-2", courseTitle: "Revision Basics", reported: 0, held: 1 },
      ]),
    ),
  ],
};

/** The gallery's samples, in the registry's order, as the real builders make them. */
export function buildNotificationFixtures(): NotificationFixture[] {
  return NOTIFICATION_KINDS.map((k) => ({ kind: k.id, sentAt: SENT_AT, variants: BUILDERS[k.id]() }));
}
