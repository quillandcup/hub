/**
 * The contract between the Demo gallery's notification fixtures and the real message code. A fixture is the message a kind's own builder
 * makes from invented inputs; this runs the builders again and fails when the committed file says anything else, so a change to a
 * message's wording or a block cannot leave the gallery showing the old one: run `pnpm gallery:fixtures` and review the diff.
 * It also fails when a notification kind has no gallery entry (a kind added to the registry), unless it is listed below with its reason.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { NOTIFICATION_FIXTURES } from "@/content/gallery/notifications";
import { GALLERY_ENTRIES, galleryEntry } from "@/lib/gallery/registry";
import { NOTIFICATION_FIXTURE_FILE, notificationFixtureModule } from "@/lib/gallery/notification-files";
import { GALLERY_CHANNEL_VIEWS, GALLERY_IN_APP_OPTION, GALLERY_IN_APP_SURFACES } from "@/lib/gallery/notification-channels";
import { NOTIFICATION_GALLERY_ENTRIES, notificationEntryId, notificationKindOfEntry, notificationNote } from "@/lib/gallery/notification-entries";
import { buildNotificationFixtures } from "@/lib/gallery/notification-samples";
import { NOTIFICATION_CHANNELS, NOTIFICATION_KINDS } from "@/lib/notifications/registry";
import { CHANNELS } from "@/lib/channels/catalog";
import { SLACK_BOT_COLOR, SLACK_BOT_NAME } from "@/lib/config";

/** Kinds the gallery does not show, with why. Empty today: every kind has a sample. A kind that goes here needs a reason a reader can check. */
const NOT_IN_GALLERY: Record<string, string> = {};

describe("the notification fixtures match what the real message code produces", () => {
  it("the committed file is exactly what the command writes", () => {
    expect(readFileSync(path.resolve(__dirname, "../..", NOTIFICATION_FIXTURE_FILE), "utf8"), "run pnpm gallery:fixtures").toBe(notificationFixtureModule());
  });

  it("the data equals the builders' output, through JSON as the file is", () => {
    expect(JSON.parse(JSON.stringify(buildNotificationFixtures()))).toEqual(NOTIFICATION_FIXTURES);
  });

  it("is pinned: building twice gives the same messages", () => {
    expect(buildNotificationFixtures()).toEqual(buildNotificationFixtures());
  });

  it("has a record for every kind, in the registry's order, each with a message", () => {
    expect(NOTIFICATION_FIXTURES.map((f) => f.kind)).toEqual(NOTIFICATION_KINDS.map((k) => k.id));
    for (const fixture of NOTIFICATION_FIXTURES) {
      expect(fixture.variants.length, fixture.kind).toBeGreaterThan(0);
      expect(new Set(fixture.variants.map((v) => v.id)).size, `${fixture.kind} variant ids are unique`).toBe(fixture.variants.length);
      for (const v of fixture.variants) {
        expect(v.message.text, `${fixture.kind}/${v.id}`).not.toBe("");
        // As members receive it: not the admin test send's "[Test]" copy, and carrying the settings link of a real send.
        expect(JSON.stringify(v.message), `${fixture.kind}/${v.id}`).not.toContain("[Test]");
        expect(v.message.footerLinks?.[0]?.label, `${fixture.kind}/${v.id}`).toBe("Notification settings");
      }
    }
  });

  it("holds no member data: only invented first names appear", () => {
    const text = JSON.stringify(NOTIFICATION_FIXTURES);
    expect(text).not.toMatch(/@(?!example\.)[a-z0-9-]+\.[a-z]{2,}/i);
  });
});

describe("every notification kind has a gallery entry", () => {
  it("lists each kind in the Notifications folder, unless it is named in NOT_IN_GALLERY with a reason", () => {
    for (const kind of NOTIFICATION_KINDS) {
      const entry = galleryEntry(notificationEntryId(kind.id));
      if (NOT_IN_GALLERY[kind.id]) {
        expect(entry, `${kind.id} is listed as not shown, but has an entry: take it off the list`).toBeUndefined();
        expect(NOT_IN_GALLERY[kind.id].length, `${kind.id} needs a reason`).toBeGreaterThan(10);
      } else {
        expect(entry, `notification kind "${kind.id}" has no gallery entry: add a sample in src/lib/gallery/notification-samples.ts and run pnpm gallery:fixtures`).toBeDefined();
        expect(entry!.section).toBe("Notifications");
        expect(entry!.title).toBe(kind.label);
      }
    }
  });

  it("does not exempt a kind that no longer exists", () => {
    for (const id of Object.keys(NOT_IN_GALLERY)) expect(NOTIFICATION_KINDS.map((k) => k.id), id).toContain(id);
  });

  it("is part of the registry, and the entries' steps are the channel views", () => {
    for (const entry of NOTIFICATION_GALLERY_ENTRIES) {
      expect(GALLERY_ENTRIES).toContain(entry);
      expect(entry.stepLabel).toBe("Channel");
      for (const persona of entry.personas) expect(persona.steps).toEqual(GALLERY_CHANNEL_VIEWS.map((c) => c.label));
      // The Surface control is for the In the Hub step alone, and every surface the frame draws is offered; there is no Platform control (push follows the device and model).
      expect(entry.options).toEqual([GALLERY_IN_APP_OPTION]);
      expect(GALLERY_IN_APP_OPTION.shownOnSteps).toEqual(["In the Hub"]);
      expect(GALLERY_CHANNEL_VIEWS.map((c) => c.label)).toContain(GALLERY_IN_APP_OPTION.shownOnSteps[0]);
      expect(GALLERY_IN_APP_OPTION.choices.map((c) => c.id)).toEqual(GALLERY_IN_APP_SURFACES.map((p) => p.id));
    }
  });

  it("has a view for every delivery channel", () => {
    expect(new Set(GALLERY_CHANNEL_VIEWS.map((c) => c.channel))).toEqual(new Set(CHANNELS.map((c) => c.id)));
    expect(NOTIFICATION_CHANNELS.length).toBe(CHANNELS.length);
  });

  it("maps an entry id back to its kind, and nothing else to one", () => {
    expect(notificationEntryId("prickle_checkin")).toBe("notification-prickle-checkin");
    expect(notificationKindOfEntry("notification-prickle-checkin")).toBe("prickle_checkin");
    expect(notificationKindOfEntry("penned")).toBeUndefined();
    expect(notificationKindOfEntry("notification-nothing")).toBeUndefined();
  });

  it("says who a kind goes to until a member chooses", () => {
    expect(notificationNote("prickle_checkin")).toContain("Goes to Slack, In the Hub, Browser until a member chooses.");
    expect(notificationNote("chat_dm")).toContain("Off until a member turns it on.");
    expect(notificationNote("prickle_nudge")).toContain("except for new members");
    expect(notificationNote("lesson_comment_moderation")).toContain("Staff only.");
  });
});

describe("the Slack bot the gallery draws", () => {
  it("is the name and colour the Slack app manifest gives it", () => {
    const manifest = readFileSync(path.resolve(__dirname, "../..", "config/slack-app-manifest.yml"), "utf8");
    expect(manifest.match(/^\s*display_name:\s*(.+)$/m)?.[1].trim()).toBe(SLACK_BOT_NAME);
    expect(manifest.match(/^\s*background_color:\s*"?(#[0-9a-fA-F]{6})"?/m)?.[1]).toBe(SLACK_BOT_COLOR);
  });
});
