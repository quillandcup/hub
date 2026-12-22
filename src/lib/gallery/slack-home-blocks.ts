import type { KnownBlock } from "@slack/types";
import { buildSlackSignInBlocks } from "@/lib/slack-sign-in";
import { SLACK_HOME_NOW, SLACK_HOME_ORIGIN, SLACK_HOME_VERSIONS } from "./slack-home";

/** The blocks the app publishes to the Home tab for one version; the first when the id is unknown. */
export function slackHomeBlocks(versionId: string | undefined): KnownBlock[] {
  const version = SLACK_HOME_VERSIONS.find((v) => v.id === versionId) ?? SLACK_HOME_VERSIONS[0];
  const issued = version.signedIn
    ? { url: `${SLACK_HOME_ORIGIN}/auth/slack?token=invented-token`, code: "DEMO000000", expiresAt: new Date(Date.parse(SLACK_HOME_NOW) + 3_600_000), ttlMinutes: 60 }
    : null;
  return buildSlackSignInBlocks(version.resolution, issued, SLACK_HOME_ORIGIN, { withRefresh: true, messagesLink: null });
}

