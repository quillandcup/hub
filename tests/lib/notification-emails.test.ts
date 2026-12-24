import { describe, it, expect, vi, beforeEach } from "vitest";
import { InMemoryDataset } from "@/lib/data/in-memory";
import { createInMemoryRepos, type Repos } from "@/lib/data/repos";
import { APP_URL, SUPPORT_EMAIL, postalAddress } from "@/lib/config";
import { oneClickUnsubscribeUrl, signUnsubscribeToken, unsubscribePageUrl } from "@/lib/email-unsubscribe";

const sendEmail = vi.fn(
  async (_params: { to: string; subject: string; html: string; text: string; headers?: Record<string, string>; tags?: Record<string, string> }) => {}
);
vi.mock("@/lib/email", () => ({ sendEmail: (p: any) => sendEmail(p) }));

// The in-app channel writes with its own service-role repositories: the same in-memory ones here.
let repos: Repos;
vi.mock("@/lib/data/repos", async () => ({
  ...(await vi.importActual<typeof import("@/lib/data/repos")>("@/lib/data/repos")),
  createRepos: () => repos,
}));
vi.mock("@/lib/supabase/service", () => ({ createServiceRoleClient: () => ({}) }));
vi.mock("@/lib/slack", () => ({ sendSlackDM: vi.fn() }));
vi.mock("@/lib/slack-member-ids", () => ({ resolveSlackUserIds: vi.fn(async () => new Map()) }));

const { NOTIFICATION_KINDS, effectiveChannels } = await import("@/lib/notifications/registry");
const { createNotifier, NOTIFICATION_SETTINGS_PATH } = await import("@/lib/notifications/notify");
const { renderNotificationEmail } = await import("@/emails/notifications");

const url = `${APP_URL}/prickles/p1/checkin`;
const settingsUrl = `${APP_URL}${NOTIFICATION_SETTINGS_PATH}`;
const world = (preferences: { memberId: string; kind: string; channel: string; enabled: boolean }[] = []) => {
  repos = createInMemoryRepos(
    new InMemoryDataset({
      members: [{ id: "m1", name: "Alice Example", email: "alice@example.com" }, { id: "m2", name: "Bea Example", email: null }],
      notificationPreferences: preferences,
    })
  );
  return repos;
};

beforeEach(() => sendEmail.mockClear());

describe("postal address in the footer (CAN-SPAM)", () => {
  it.each(NOTIFICATION_KINDS.map((k) => k.id))("%s carries the postal address in the HTML and the plain text", async (kind) => {
    const { html, text } = await renderNotificationEmail(kind, { text: "Ready for Morning Writing?", url });
    expect(html).toContain(postalAddress());
    expect(text).toContain(postalAddress());
  });

  it("keeps the footer to a links line, a support line and a plain address, never a map link", async () => {
    const { html } = await renderNotificationEmail("prickle_checkin", {
      text: "Ready?",
      url,
      footerLinks: [
        { label: "Notification settings", url: settingsUrl },
        { label: "Unsubscribe", url: `${APP_URL}/unsubscribe?t=x` },
      ],
    });
    expect(html).toContain("Notification settings</a> · <a");
    expect(html).toContain(`mailto:${SUPPORT_EMAIL}`);
    expect(html).toContain("aren&#x27;t monitored");
    expect(html).toContain("#postal-address a {");
    // Only the address element is restyled: a rule that reached every link (Gmail's `u + .body a`) turned the button's white text dark.
    const css = /<style>([^<]*)<\/style>/.exec(html)?.[1] ?? "";
    const selectors = [...css.matchAll(/(?:^|\})\s*([^{}]+)\{/g)].map((m) => m[1].trim());
    expect(selectors.length).toBeGreaterThan(0);
    expect(selectors.every((s) => s.startsWith("#postal-address"))).toBe(true);
    expect(html).toContain("background-color:#3d2b1f;color:#ffffff");
    expect(html).not.toContain(`>${postalAddress()}</a>`);
    expect(html).toContain(`<span id="postal-address">${postalAddress()}</span>`);
  });

  it("refuses to render without it, so an email never goes out with no address", async () => {
    vi.stubEnv("POSTAL_ADDRESS", "");
    await expect(renderNotificationEmail("prickle_checkin", { text: "Ready?", url })).rejects.toThrow("POSTAL_ADDRESS");
    vi.unstubAllEnvs();
  });
});

describe("notification email templates", () => {
  it.each(NOTIFICATION_KINDS.map((k) => k.id))("renders %s with the message, its link and the settings link", async (kind) => {
    const { subject, html, text } = await renderNotificationEmail(kind, {
      text: "Ready for Morning Writing?",
      url,
      footerLinks: [{ label: "Notification settings", url: settingsUrl }],
    });

    expect(subject).toBe("Ready for Morning Writing?");
    expect(html).toContain("Ready for Morning Writing?");
    expect(html).toContain(`href="${url}"`);
    expect(html).toContain(`href="${settingsUrl}"`);
    expect(html).toContain(SUPPORT_EMAIL);
    expect(text).toContain("Ready for Morning Writing?");
    expect(text).toContain(url);
    expect(text).not.toContain("<");
  });

  it("shows the note as a link under the explanation, in both versions", async () => {
    const note = { text: "Next time: set a goal", url: `${APP_URL}/projects` };
    const { html, text } = await renderNotificationEmail("prickle_checkout", { text: "Checking out", url, note });

    expect(html).toContain(`href="${note.url}"`);
    expect(html).toContain(note.text);
    expect(text).toContain(note.text);
    const without = await renderNotificationEmail("prickle_checkout", { text: "Checking out", url });
    expect(without.html).not.toContain(note.text);
  });

  it("uses the title as the subject and heading and keeps the text as the body", async () => {
    const { subject, html } = await renderNotificationEmail("intro_nudge", {
      title: "Say hello in #start-here",
      text: "A few lines about what you write is plenty.",
      url,
    });

    expect(subject).toBe("Say hello in #start-here");
    expect(html).toContain("Say hello in #start-here");
    expect(html).toContain("A few lines about what you write is plenty.");
  });

  it("puts the text before the template's own explanation when there's a title", async () => {
    const { html } = await renderNotificationEmail("prickle_checkin", {
      title: "Check in: Pomodoro",
      text: "Ready for Pomodoro in ~20 min?",
      url,
    });

    expect(html).toContain("Check in: Pomodoro");
    expect(html.indexOf("Ready for Pomodoro in ~20 min?")).toBeLessThan(html.indexOf("A quick check-in helps you notice"));
  });

  it("leaves out the button when the message has no link", async () => {
    const { html } = await renderNotificationEmail("prickle_checkin", { text: "No link" });

    expect(html).toContain("No link");
    expect(html).not.toContain("Button not working");
  });
});

describe("email channel", () => {
  const optIn = (memberId: string) => ({ memberId, kind: "prickle_checkin", channel: "email", enabled: true });

  // The owner chose email on by default for the one-time year in review, the welcome email and marketing email (it has no other channel, and its audience also needs Kajabi consent); every other kind waits for the member to opt in.
  const EMAIL_ON_BY_DEFAULT = ["penned_ready", "marketing", "welcome"];

  it("is off by default: no kind sends it until the member opts in, except the ones listed as on", () => {
    for (const kind of NOTIFICATION_KINDS) {
      const channels = effectiveChannels(kind.id, []);
      if (EMAIL_ON_BY_DEFAULT.includes(kind.id)) expect(channels).toContain("email");
      else expect(channels).not.toContain("email");
    }
  });

  it("doesn't email a member who never chose", async () => {
    const notifier = await createNotifier(world(), "prickle_checkin", ["m1"]);
    await notifier.send("m1", { text: "Hello" });

    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("emails a member who opted in, at the address on their record", async () => {
    const notifier = await createNotifier(world([optIn("m1")]), "prickle_checkin", ["m1"]);

    expect(notifier.channelsFor("m1")).toContain("email");
    const delivered = await notifier.send("m1", { text: "Ready for Morning Writing?", url });

    expect(delivered).toContain("email");
    expect(sendEmail).toHaveBeenCalledTimes(1);
    const sent = sendEmail.mock.calls[0][0];
    expect(sent.to).toBe("alice@example.com");
    expect(sent.subject).toBe("Ready for Morning Writing?");
    expect(sent.html).toContain(`href="${settingsUrl}"`);

    // A per-kind unsubscribe: footer link to the page, plus the headers behind mail clients' own button.
    const token = signUnsubscribeToken("m1", "prickle_checkin");
    expect(sent.html).toContain(`href="${unsubscribePageUrl(token)}"`);
    expect(sent.html).toContain("Unsubscribe from “Prickle check-ins” emails");
    // The postal address sits in the same footer (CAN-SPAM), in the plain-text copy too.
    expect(sent.html).toContain(postalAddress());
    expect(sent.text).toContain(postalAddress());
    expect(sent.headers).toEqual({
      "List-Unsubscribe": `<${oneClickUnsubscribeUrl(token)}>`,
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
    });
    // Tagged with the kind and the member, so Resend's events land on that member's timeline.
    expect(sent.tags).toEqual({ kind: "prickle_checkin", member: "m1" });
  });

  it("can't reach an opted-in member with no email address", async () => {
    const notifier = await createNotifier(world([optIn("m2")]), "prickle_checkin", ["m2"]);

    expect(notifier.channelsFor("m2")).not.toContain("email");
  });
});
