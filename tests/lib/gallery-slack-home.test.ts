import { afterEach, describe, expect, it, vi } from "vitest";
import { SLACK_HOME_ENTRY_ID, SLACK_HOME_GALLERY_ENTRY, SLACK_HOME_VERSIONS } from "@/lib/gallery/slack-home";
import { slackHomeBlocks } from "@/lib/gallery/slack-home-blocks";
import { galleryEntry } from "@/lib/gallery/registry";

afterEach(() => vi.unstubAllEnvs());

describe("the Slack Home tab in the gallery", () => {
  it("is an entry with one persona per version and no steps", () => {
    expect(galleryEntry(SLACK_HOME_ENTRY_ID)).toBe(SLACK_HOME_GALLERY_ENTRY);
    expect(SLACK_HOME_GALLERY_ENTRY.personas.map((p) => p.id)).toEqual(SLACK_HOME_VERSIONS.map((v) => v.id));
    for (const persona of SLACK_HOME_GALLERY_ENTRY.personas) expect(persona.steps).toEqual([]);
  });

  it("is drawn by the real builder: the button, the code context and the iPhone hint for a connected member", () => {
    const text = JSON.stringify(slackHomeBlocks("signed-in"));
    expect(text).toContain("Open Hedgie Hub");
    expect(text).toContain("ada@example.com");
    expect(text).toContain("On iPhone?");
  });

  it("says to connect Slack, or to sign in by email, for the other two versions", () => {
    expect(JSON.stringify(slackHomeBlocks("no-account"))).toContain("match your Slack account");
    expect(JSON.stringify(slackHomeBlocks("admin"))).toContain("Admins sign in");
  });

  it("starts on the first version when the id is missing or unknown", () => {
    expect(slackHomeBlocks(undefined)).toEqual(slackHomeBlocks("signed-in"));
    expect(slackHomeBlocks("nope")).toEqual(slackHomeBlocks("signed-in"));
  });

  it("does not differ between environments: the Slack team and app ids never reach the blocks", () => {
    const without = JSON.stringify(slackHomeBlocks("signed-in"));
    vi.stubEnv("SLACK_TEAM_ID", "T123");
    vi.stubEnv("SLACK_APP_ID", "A456");
    expect(JSON.stringify(slackHomeBlocks("signed-in"))).toBe(without);
    expect(without).not.toContain("slack://");
  });
});
