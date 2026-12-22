import type { SlackSignInResolution } from "@/lib/slack-sign-in";
import type { GalleryEntry } from "./entry-types";

/**
 * The Slack app's Home tab ("Sign in from Slack"), as the Demo gallery shows it. The blocks are the real builder's
 * (`buildSlackSignInBlocks`), given invented inputs below, and are drawn by the same Slack frame as the notification messages. Nothing
 * here reads the environment: the builder is handed no deep link (`messagesLink: null`), so the picture does not differ between
 * a machine that has `SLACK_TEAM_ID` and `SLACK_APP_ID` set and one that has not.
 */
export const SLACK_HOME_ENTRY_ID = "slack-home-tab";

/** The pinned day the tab is drawn as of; the viewer shows it as it does for every entry. */
export const SLACK_HOME_NOW = "2026-12-28T15:00:00.000Z";

export const SLACK_HOME_ORIGIN = "https://hub.example.com";

/** Light on purpose, like the other entry files: the viewer (a client component) imports the registry, so the builder, which reaches server-only code, is in `slack-home-blocks.ts`. */
interface SlackHomeVersion {
  id: string;
  label: string;
  description: string;
  resolution: SlackSignInResolution;
  signedIn: boolean;
}

export const SLACK_HOME_VERSIONS: readonly SlackHomeVersion[] = [
  {
    id: "signed-in",
    label: "Member with a connected account",
    description: "A member whose Slack account is matched to a Hub account: the one-click button and the sign-in code for another browser.",
    resolution: { status: "ok", userId: "invented-user", email: "ada@example.com" },
    signedIn: true,
  },
  {
    id: "no-account",
    label: "Slack account not connected",
    description: "A Slack account that matches no Hub account: asked to connect Slack in Settings once.",
    resolution: { status: "no_account" },
    signedIn: false,
  },
  {
    id: "admin",
    label: "Admin (email sign-in)",
    description: "Admins sign in by email unless they turn on Slack Sign-In for Admins in their feature previews.",
    resolution: { status: "admin" },
    signedIn: false,
  },
];

export const SLACK_HOME_GALLERY_ENTRY: GalleryEntry = {
  id: SLACK_HOME_ENTRY_ID,
  section: "Slack",
  title: "Slack Home tab",
  keywords: ["slack", "home", "sign in", "sign-in", "button", "code", "app"],
  personaLabel: "Version",
  note: "The Home tab of the Slack app, with the button that signs a member in to the Hub. The blocks are the app's own; the window and the phone around them are drawn here, not Slack's. The link and code are invented.",
  personas: SLACK_HOME_VERSIONS.map((v) => ({ id: v.id, label: v.label, description: v.description, now: SLACK_HOME_NOW, steps: [] })),
};
