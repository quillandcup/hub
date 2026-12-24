export type FeatureKey = 'browser_notifications' | 'big_sisters' | 'hosting' | 'writing_journey' | 'chat_notifications' | 'writer_profiles' | 'welcome_email';

export interface FeaturePreview {
  key: FeatureKey;
  name: string;
  description: string;
}

export const FEATURE_PREVIEWS: FeaturePreview[] = [
  {
    key: 'browser_notifications',
    name: 'Browser Notifications',
    description: 'Desktop and phone notifications from your browser, even when the Hub is closed (Web Push). Adds a "Browser" switch and a per-device "Turn on for this device" button to Settings → Notifications; a device only receives them once it has turned them on',
  },
  {
    key: 'big_sisters',
    name: 'Big Sisters',
    description: 'Every new member gets a big sister for their first 30 days: matching, volunteers and effectiveness for staff, plus a Big Sisters card on the dashboard, a Big Sisters page, an introduction message and a Getting Started step for members. Staff see who is waiting for a match in the Work Queue',
  },
  {
    key: 'chat_notifications',
    name: 'Send chat notifications',
    description: 'Tells you about new direct messages, mentions and messages in the channels you follow in Hub Chat, on the channels you choose in Settings → Notifications, so Hub Chat can replace Slack for you. For members this covers (everyone when switched on globally, otherwise only members in a linked segment or with their own preview) the notifications go out for real and the Hub chat settings appear; for everyone else the sender only logs who it would have told and why (see the logs of the Slack webhook and the chat actions). Nothing is sent to a member who has not turned on "Hub chat is my main place" in Settings → Notifications, since Slack already tells them',
  },
  {
    key: 'hosting',
    name: 'Hosting',
    description: 'Hosting for members: the Hosting tab in My Prickles (stats, monthly slot requests), the host vibe settings, and the hosting steps of the Getting started tour. Hidden until the change of process is agreed with the staff who run it; staff-side host tools are unaffected',
  },
  {
    key: 'writing_journey',
    name: 'Journey',
    description: 'The Journey tab in My Writing: the stages a book goes through at Quill & Cup (draft, edits, beta readers, publishing) with the Quill & Cup offer at each, and where each of your projects is on it',
  },
  {
    key: 'writer_profiles',
    name: 'Writer profiles on the web',
    description: 'Lets a member have a page of their own on the open web (/w/<handle>), shown to anyone without signing in and listed by search engines. This is decided for the page\'s owner, not for the visitor: for a member it covers (everyone when switched on globally, otherwise members in a linked segment or with their own preview) Settings → Profile shows the page\'s section and they can switch it on. For everyone else the section is hidden, the page and its preview answer as if there were none, and the sitemap leaves it out. Turning this off never deletes or changes a page\'s settings: the page just stops being served, and comes back when the flag is on again',
  },
  {
    key: 'welcome_email',
    name: 'Send welcome emails',
    description: 'The welcome email for new members, with their sign-in. While this is off for a member the nightly member job only logs who it would welcome and what it would say (no email, no login created, nothing recorded), so switching it on later starts from a clean slate. Covers everyone when switched on globally, otherwise members in a linked segment (a new member has no account yet, so a personal preview does not apply)',
  },
];
