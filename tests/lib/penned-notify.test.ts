import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { APP_URL } from "@/lib/config";
import { InMemoryDataset } from "@/lib/data/in-memory";
import { createInMemoryRepos, type Repos } from "@/lib/data/repos";
import { NOTIFICATION_KINDS } from "@/lib/notifications/registry";

// "Your year is ready" end to end on the in-memory repositories, with Slack faked: who is told, that nobody is told twice, that a dry
// run sends and records nothing, and that nothing runs unless an admin opens the route.
const sendSlackDM = vi.fn(async (_p: unknown) => {});
vi.mock("@/lib/slack", async () => ({ ...(await vi.importActual<typeof import("@/lib/slack")>("@/lib/slack")), sendSlackDM: (p: unknown) => sendSlackDM(p) }));
vi.mock("@/lib/email", () => ({ sendEmail: vi.fn(async () => {}) }));
const captureMessage = vi.fn();
vi.mock("@sentry/nextjs", () => ({ captureMessage: (...a: unknown[]) => captureMessage(...a), captureException: vi.fn() }));
vi.mock("@/lib/supabase/service", () => ({ createServiceRoleClient: () => ({}) }));
const requireApiPermission = vi.fn();
vi.mock("@/lib/supabase/api-auth", () => ({ requireApiPermission: (r: unknown) => requireApiPermission(r) }));
vi.mock("@/lib/slack-matching", () => ({
  matchSlackUsersToMembers: (_slack: unknown, members: { id: string }[]) => new Map(members.map((m) => [`U-${m.id}`, m.id])),
}));

let dataset: InMemoryDataset;
let repos: Repos;
vi.mock("@/lib/data/repos", async () => ({
  ...(await vi.importActual<typeof import("@/lib/data/repos")>("@/lib/data/repos")),
  createRepos: () => repos,
}));

const { sendPennedReady, pennedReadyMessage, PENNED_READY_KIND } = await import("@/lib/penned-notify");
const { GET } = await import("@/app/api/internal/penned-ready/route");

const AT = "2026-11-01T00:00:00Z";
const member = (id: string, userId: string | null = `user-${id}`) => ({ id, name: `Member ${id}`, firstJoinedAt: "2024-01-01", userId });
const attended = (memberId: string, at = "2026-04-06T14:00:00Z") => ({ id: `a-${memberId}`, memberId, prickleId: `p-${memberId}`, joinTime: at, leaveTime: at, confidenceScore: "high" });
const flag = (feature_key: string, enabled_globally: boolean) => ({ feature_key, enabled_globally, created_at: AT, updated_at: AT });

function setup(seed: ConstructorParameters<typeof InMemoryDataset>[0] = {}) {
  dataset = new InMemoryDataset({ members: [member("m1"), member("m2")], ...seed });
  repos = createInMemoryRepos(dataset);
}

const everyone = async (ids: string[]) => new Set(ids);

beforeEach(() => {
  vi.restoreAllMocks();
  vi.spyOn(console, "log").mockImplementation(() => {});
  sendSlackDM.mockClear();
  captureMessage.mockClear();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-28T15:00:00Z"));
  requireApiPermission.mockResolvedValue({ user: { id: "admin" }, forbidden: false });
  setup();
});

describe("the message", () => {
  it("says the year is ready, links to that year, and does not promise anything it cannot keep", () => {
    const m = pennedReadyMessage(2026);
    expect(m.title).toBe("Your 2026 Penned is ready");
    expect(m.url).toBe(`${APP_URL}/penned/2026`);
    expect(m.text).toMatch(/just for you/);
    expect(m.text).not.toMatch(/\bAI\b/i);
  });

  it("shows on Slack as the title and text, the gift GIF and an Open your gift button, the same for every member", async () => {
    const { slackBlocks } = await import("@/lib/channels/slack");
    const m = pennedReadyMessage(2026);
    expect(m.slackBlocks).toEqual([
      { type: "section", text: { type: "mrkdwn", text: `*${m.title}*\n${m.text}` } },
      { type: "image", image_url: `${APP_URL}/penned/gift.gif`, alt_text: "A gift envelope opening, with the Quill & Cup hedgehog inside" },
      { type: "actions", elements: [{ type: "button", text: { type: "plain_text", text: "Open your gift" }, url: `${APP_URL}/penned/2026`, style: "primary" }] },
    ]);
    expect(m.slackBlocks![1].image_url).toMatch(/^https:\/\//);
    expect(m.text).toMatch(/^Grab a coffee: your 2026 is ready/);
    // The notifier's preferences footer still comes last, and the message stays inside Slack's limits.
    const withFooter = slackBlocks({ ...m, footerLinks: [{ label: "Notification settings", url: `${APP_URL}/settings` }] });
    expect(withFooter).toHaveLength(4);
    expect(withFooter[3]).toMatchObject({ type: "context" });
    expect(withFooter.length).toBeLessThanOrEqual(50);
    expect(m.slackBlocks![0].text.text.length).toBeLessThan(3000);
    // Email and in-app carry no Slack blocks of their own: they read title, text and url.
    expect(m.linkLabel).toBe("See your year");
  });

  it("is a registered kind that only members with the page see in settings", () => {
    expect(NOTIFICATION_KINDS.find((k) => k.id === PENNED_READY_KIND)).toMatchObject({ feature: "penned", defaultChannels: ["slack", "in_app", "email"] });
  });
});

describe("sendPennedReady", () => {
  it("tells each member once, claiming the year, and not again", async () => {
    const opts = { year: 2026, canOpen: everyone, withSomething: everyone, liveFor: everyone };
    expect(await sendPennedReady(repos, opts)).toEqual({ sent: 2, dryRun: 0, alreadySent: 0, nothingToShow: 0, channelFailures: {}, partiallyDelivered: 0, failures: [], failuresTruncated: false });
    expect(dataset.notificationLog.map((r) => [r.recipient, r.kind, r.dedupKey])).toEqual([
      ["m1", "penned_ready", "2026"],
      ["m2", "penned_ready", "2026"],
    ]);
    expect(sendSlackDM).toHaveBeenCalledTimes(2);
    expect(await sendPennedReady(repos, opts)).toEqual({ sent: 0, dryRun: 0, alreadySent: 2, nothingToShow: 0, channelFailures: {}, partiallyDelivered: 0, failures: [], failuresTruncated: false });
    expect(sendSlackDM).toHaveBeenCalledTimes(2);
  });

  it("tells them again for another year", async () => {
    await sendPennedReady(repos, { year: 2026, canOpen: everyone, withSomething: everyone, liveFor: everyone });
    expect(await sendPennedReady(repos, { year: 2027, canOpen: everyone, withSomething: everyone, liveFor: everyone })).toMatchObject({ sent: 2 });
  });

  it("tells only members who can open the page, so the link always works", async () => {
    const result = await sendPennedReady(repos, { year: 2026, canOpen: async () => new Set(["m2"]), withSomething: everyone, liveFor: everyone });
    expect(result.sent).toBe(1);
    expect(sendSlackDM.mock.calls).toHaveLength(1);
    expect(dataset.notificationLog.map((r) => r.recipient)).toEqual(["m2"]);
  });

  it("does nothing when nobody can open the page", async () => {
    expect(await sendPennedReady(repos, { year: 2026, canOpen: async () => new Set(), withSomething: everyone, liveFor: everyone })).toEqual({ sent: 0, dryRun: 0, alreadySent: 0, nothingToShow: 0, channelFailures: {}, partiallyDelivered: 0, failures: [], failuresTruncated: false });
  });

  it("only logs for members it is not live for, recording and sending nothing", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const result = await sendPennedReady(repos, { year: 2026, canOpen: everyone, withSomething: everyone, liveFor: async () => new Set(["m2"]) });
    expect(result).toEqual({ sent: 1, dryRun: 1, alreadySent: 0, nothingToShow: 0, channelFailures: {}, partiallyDelivered: 0, failures: [], failuresTruncated: false });
    expect(dataset.notificationLog.map((r) => r.recipient)).toEqual(["m2"]);
    expect(log.mock.calls.some((c) => String(c[0]).includes("DRY RUN") && String(c[1]).includes('"memberId":"m1"') && String(c[1]).includes("/penned/2026"))).toBe(true);
  });

  it("skips a member who opted out everywhere, without claiming, so turning it on later still sends", async () => {
    setup({
      members: [member("m1")],
      notificationPreferences: [
        { memberId: "m1", kind: "penned_ready", channel: "slack", enabled: false },
        { memberId: "m1", kind: "penned_ready", channel: "in_app", enabled: false },
      ],
    });
    expect(await sendPennedReady(repos, { year: 2026, canOpen: everyone, withSomething: everyone, liveFor: everyone })).toEqual({ sent: 0, dryRun: 0, alreadySent: 0, nothingToShow: 0, channelFailures: {}, partiallyDelivered: 0, failures: [], failuresTruncated: false });
    expect(dataset.notificationLog).toEqual([]);
  });

  it("gives the claim back when the message reached no channel, so the next run tries again", async () => {
    sendSlackDM.mockRejectedValueOnce(new Error("slack down"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    setup({ members: [member("m1")], notificationPreferences: [{ memberId: "m1", kind: "penned_ready", channel: "in_app", enabled: false }] });
    const opts = { year: 2026, canOpen: everyone, withSomething: everyone, liveFor: everyone };
    expect(await sendPennedReady(repos, opts)).toMatchObject({ sent: 0 });
    expect(dataset.notificationLog).toEqual([]);
    expect(await sendPennedReady(repos, opts)).toMatchObject({ sent: 1 });
  });
});

describe("seeing a channel fail", () => {
  const withEmails = (extra: Record<string, unknown> = {}) =>
    setup({ members: [{ ...member("m1"), email: "ada@example.com" }, { ...member("m2"), email: "bea@example.com" }], ...extra });
  const opts = { year: 2026, canOpen: everyone, withSomething: everyone, liveFor: everyone };
  const sendEmail = async () => vi.mocked((await import("@/lib/email")).sendEmail);

  it("counts nothing and sends no alert when every channel delivered", async () => {
    withEmails();
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await sendPennedReady(repos, opts)).toEqual({ sent: 2, dryRun: 0, alreadySent: 0, nothingToShow: 0, channelFailures: {}, partiallyDelivered: 0, failures: [], failuresTruncated: false });
    expect(captureMessage).not.toHaveBeenCalled();
    expect(error.mock.calls.filter((c) => String(c[0]).includes("[penned-ready]"))).toEqual([]);
  });

  it("counts a member whose email failed while Slack worked: still sent and claimed, named in one log line, one alert for the run", async () => {
    withEmails();
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    (await sendEmail()).mockRejectedValueOnce(new Error("daily quota exceeded for ada@example.com"));
    const result = await sendPennedReady(repos, opts);
    expect(result).toEqual({ sent: 2, dryRun: 0, alreadySent: 0, nothingToShow: 0, channelFailures: { email: 1 }, partiallyDelivered: 1, failures: [{ memberId: expect.stringMatching(/^m[12]$/), channels: ["email"] }], failuresTruncated: false });
    expect(dataset.notificationLog.map((r) => r.recipient).sort()).toEqual(["m1", "m2"]);
    const partial = error.mock.calls.filter((c) => c[0] === "[penned-ready] partial");
    expect(partial).toHaveLength(1);
    expect(JSON.parse(String(partial[0][1]))).toMatchObject({ failed: ["email"], delivered: expect.arrayContaining(["slack"]) });
    expect(String(partial[0][1])).not.toContain("@example.com");
    expect(String(partial[0][1])).not.toContain(pennedReadyMessage(2026).text);
    expect(captureMessage).toHaveBeenCalledTimes(1);
    const [, context] = captureMessage.mock.calls[0];
    expect(context).toMatchObject({ tags: { notification_kind: PENNED_READY_KIND }, extra: { channelFailures: { email: 1 }, partiallyDelivered: 1 } });
    expect(JSON.stringify(context)).not.toMatch(/m1|m2|example\.com/);
    // A rerun does not retry the one whose email failed: it was reached.
    expect(await sendPennedReady(repos, opts)).toMatchObject({ sent: 0, alreadySent: 2 });
  });

  it("sends one alert for the run however many members fail, and releases a member nothing reached", async () => {
    setup({
      members: [{ ...member("m1"), email: "ada@example.com" }, { ...member("m2"), email: "bea@example.com" }],
      notificationPreferences: ["m1", "m2"].map((memberId) => ({ memberId, kind: "penned_ready", channel: "in_app", enabled: false })),
    });
    vi.spyOn(console, "error").mockImplementation(() => {});
    (await sendEmail()).mockRejectedValueOnce(new Error("quota")).mockRejectedValueOnce(new Error("quota"));
    sendSlackDM.mockRejectedValueOnce(new Error("slack down")).mockRejectedValueOnce(new Error("slack down"));
    const result = await sendPennedReady(repos, opts);
    expect(result).toEqual({ sent: 0, dryRun: 0, alreadySent: 0, nothingToShow: 0, channelFailures: { slack: 2, email: 2 }, partiallyDelivered: 0, failures: [{ memberId: "m1", channels: ["slack", "email"] }, { memberId: "m2", channels: ["slack", "email"] }], failuresTruncated: false });
    expect(dataset.notificationLog).toEqual([]);
    expect(captureMessage).toHaveBeenCalledTimes(1);
  });

  it("lists at most 200 members who missed a channel, says when it cut the list, and still counts them all; the alert carries counts and no member id", async () => {
    const ids = Array.from({ length: 205 }, (_, i) => `mm${i}`);
    setup({
      members: ids.map((id) => ({ ...member(id), email: `${id}@example.com` })),
      notificationPreferences: ids.flatMap((memberId) =>
        (["slack", "in_app"] as const).map((channel) => ({ memberId, kind: "penned_ready", channel, enabled: false }))
      ),
    });
    vi.spyOn(console, "error").mockImplementation(() => {});
    const mail = await sendEmail();
    mail.mockRejectedValue(new Error("quota"));
    try {
      const result = await sendPennedReady(repos, opts);
      expect(result).toMatchObject({ sent: 0, channelFailures: { email: 205 }, partiallyDelivered: 0, failuresTruncated: true });
      expect(result.failures).toHaveLength(200);
      expect(result.failures[0]).toEqual({ memberId: expect.stringMatching(/^mm\d+$/), channels: ["email"] });
      expect(captureMessage).toHaveBeenCalledTimes(1);
      const context = captureMessage.mock.calls[0][1];
      expect(context.extra).toEqual({ year: 2026, channelFailures: { email: 205 }, partiallyDelivered: 0, sent: 0 });
      expect(JSON.stringify(context)).not.toMatch(/mm\d|example\.com/);
    } finally {
      mail.mockReset().mockResolvedValue(undefined);
    }
  });

  it("does not mark a short list as cut", async () => {
    withEmails();
    vi.spyOn(console, "error").mockImplementation(() => {});
    (await sendEmail()).mockRejectedValueOnce(new Error("quota")).mockRejectedValueOnce(new Error("quota"));
    const result = await sendPennedReady(repos, opts);
    expect(result.failures).toHaveLength(2);
    expect(result.failuresTruncated).toBe(false);
  });

  it("returns the counts from the route", async () => {
    setup({
      members: [{ ...member("m1"), email: "ada@example.com" }],
      attendance: [attended("m1")],
      featureFlags: [flag("penned", true), flag("penned_notifications", true)],
    });
    vi.spyOn(console, "error").mockImplementation(() => {});
    (await sendEmail()).mockRejectedValueOnce(new Error("quota"));
    const body = await (await GET(new NextRequest("http://localhost/api/internal/penned-ready"))).json();
    expect(body).toMatchObject({ sent: 1, channelFailures: { email: 1 }, partiallyDelivered: 1, failures: [{ memberId: "m1", channels: ["email"] }], failuresTruncated: false });
  });

  it("leaves a dry run alone: no failures, no alert", async () => {
    withEmails();
    vi.spyOn(console, "log").mockImplementation(() => {});
    expect(await sendPennedReady(repos, { ...opts, liveFor: async () => new Set() })).toEqual({ sent: 0, dryRun: 2, alreadySent: 0, nothingToShow: 0, channelFailures: {}, partiallyDelivered: 0, failures: [], failuresTruncated: false });
    expect(captureMessage).not.toHaveBeenCalled();
  });
});

describe("only members with something to show", () => {
  const request = () => new NextRequest("http://localhost/api/internal/penned-ready");
  const onlyM1 = async (ids: string[]) => new Set(ids.filter((id) => id === "m1"));

  it("skips a member whose year is the quiet slide: not told, not logged as a dry run, no claim", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const live = await sendPennedReady(repos, { year: 2026, canOpen: everyone, withSomething: onlyM1, liveFor: everyone });
    expect(live).toEqual({ sent: 1, dryRun: 0, alreadySent: 0, nothingToShow: 1, channelFailures: {}, partiallyDelivered: 0, failures: [], failuresTruncated: false });
    expect(dataset.notificationLog.map((r) => r.recipient)).toEqual(["m1"]);
    expect(sendSlackDM).toHaveBeenCalledTimes(1);

    const dry = await sendPennedReady(repos, { year: 2027, canOpen: everyone, withSomething: onlyM1, liveFor: async () => new Set() });
    expect(dry).toEqual({ sent: 0, dryRun: 1, alreadySent: 0, nothingToShow: 1, channelFailures: {}, partiallyDelivered: 0, failures: [], failuresTruncated: false });
    const dryLines = log.mock.calls.filter((c) => String(c[0]).includes("DRY RUN"));
    expect(dryLines).toHaveLength(1);
    expect(String(dryLines[0][1])).toContain('"memberId":"m1"');
  });

  it("does nothing, and asks nothing further, when nobody has anything to show", async () => {
    const result = await sendPennedReady(repos, { year: 2026, canOpen: everyone, withSomething: async () => new Set(), liveFor: everyone });
    expect(result).toEqual({ sent: 0, dryRun: 0, alreadySent: 0, nothingToShow: 2, channelFailures: {}, partiallyDelivered: 0, failures: [], failuresTruncated: false });
    expect(sendSlackDM).not.toHaveBeenCalled();
    expect(dataset.notificationLog).toEqual([]);
  });

  it("is idempotent: a second run sends nothing new, and the skipped member is skipped again", async () => {
    const opts = { year: 2026, canOpen: everyone, withSomething: onlyM1, liveFor: everyone };
    await sendPennedReady(repos, opts);
    expect(await sendPennedReady(repos, opts)).toEqual({ sent: 0, dryRun: 0, alreadySent: 1, nothingToShow: 1, channelFailures: {}, partiallyDelivered: 0, failures: [], failuresTruncated: false });
    expect(sendSlackDM).toHaveBeenCalledTimes(1);
  });

  it("tells a member as soon as their year has something, even a single prickle (end to end through the route)", async () => {
    setup({ attendance: [attended("m2")], featureFlags: [flag("penned", true), flag("penned_notifications", true)] });
    expect(await (await GET(request())).json()).toEqual({ year: 2026, channels: "all", sent: 1, dryRun: 0, alreadySent: 0, nothingToShow: 1, channelFailures: {}, partiallyDelivered: 0, failures: [], failuresTruncated: false });
    expect(dataset.notificationLog.map((r) => r.recipient)).toEqual(["m2"]);
  });

  it("does not count a prickle from the year before or after, in Eastern time", async () => {
    setup({
      attendance: [attended("m1", "2026-01-01T04:59:00Z"), attended("m2", "2027-01-01T05:00:00Z")],
      featureFlags: [flag("penned", true), flag("penned_notifications", true)],
    });
    expect(await (await GET(request())).json()).toEqual({ year: 2026, channels: "all", sent: 0, dryRun: 0, alreadySent: 0, nothingToShow: 2, channelFailures: {}, partiallyDelivered: 0, failures: [], failuresTruncated: false });
  });
});

describe("email by default", () => {
  it("is on in the kind's defaults with slack and in-app, and the email carries the link and a way out", async () => {
    const { effectiveChannels } = await import("@/lib/notifications/registry");
    const kind = NOTIFICATION_KINDS.find((k) => k.id === PENNED_READY_KIND)!;
    expect(kind.defaultChannels).toEqual(["slack", "in_app", "email"]);
    expect(effectiveChannels(PENNED_READY_KIND, [])).toEqual(expect.arrayContaining(["slack", "in_app", "email"]));

    const { renderNotificationEmail } = await import("@/emails/notifications");
    const message = pennedReadyMessage(2026);
    const { html, text } = await renderNotificationEmail(PENNED_READY_KIND, { text: message.text, url: message.url, title: message.title });
    expect(html).toContain("See your year");
    expect(html).toContain(`${APP_URL}/penned/2026`);
    expect(text).toContain(`${APP_URL}/penned/2026`);
  });

  it("sends the email to a member who never chose, and not to one who turned it off", async () => {
    const sendEmail = vi.mocked((await import("@/lib/email")).sendEmail);
    sendEmail.mockClear();
    setup({
      members: [{ ...member("m1"), email: "ada@example.com" }, { ...member("m2"), email: "bea@example.com" }],
      notificationPreferences: [{ memberId: "m2", kind: "penned_ready", channel: "email", enabled: false }],
    });
    await sendPennedReady(repos, { year: 2026, canOpen: everyone, withSomething: everyone, liveFor: everyone });
    expect(sendEmail.mock.calls.map((c) => (c[0] as { to: string }).to)).toEqual(["ada@example.com"]);
    expect((sendEmail.mock.calls[0][0] as { subject: string }).subject).toContain("2026");
  });
});

describe("GET /api/internal/penned-ready", () => {
  const request = (query = "") => new NextRequest(`http://localhost/api/internal/penned-ready${query}`);

  it("refuses a visitor who is signed out, and one who is not an admin", async () => {
    requireApiPermission.mockResolvedValueOnce({ user: null });
    expect((await GET(request())).status).toBe(401);
    requireApiPermission.mockResolvedValueOnce({ user: { id: "u" }, forbidden: true });
    expect((await GET(request())).status).toBe(403);
    expect(sendSlackDM).not.toHaveBeenCalled();
  });

  it("sends nothing while the page is off for everyone", async () => {
    setup({ featureFlags: [flag("penned", false), flag("penned_notifications", true)] });
    expect(await (await GET(request())).json()).toEqual({ year: 2026, channels: "all", sent: 0, dryRun: 0, alreadySent: 0, nothingToShow: 0, channelFailures: {}, partiallyDelivered: 0, failures: [], failuresTruncated: false });
    expect(sendSlackDM).not.toHaveBeenCalled();
  });

  it("only logs while the notification flag is off: nothing sent or recorded", async () => {
    setup({ attendance: [attended("m1"), attended("m2")], featureFlags: [flag("penned", true), flag("penned_notifications", false)] });
    expect(await (await GET(request())).json()).toEqual({ year: 2026, channels: "all", sent: 0, dryRun: 2, alreadySent: 0, nothingToShow: 0, channelFailures: {}, partiallyDelivered: 0, failures: [], failuresTruncated: false });
    expect(sendSlackDM).not.toHaveBeenCalled();
    expect(dataset.notificationLog).toEqual([]);
  });

  it("sends once the flags are on, and not twice, for the year asked", async () => {
    setup({ attendance: [attended("m1"), attended("m2")], featureFlags: [flag("penned", true), flag("penned_notifications", true)] });
    expect(await (await GET(request("?year=2026"))).json()).toEqual({ year: 2026, channels: "all", sent: 2, dryRun: 0, alreadySent: 0, nothingToShow: 0, channelFailures: {}, partiallyDelivered: 0, failures: [], failuresTruncated: false });
    expect(await (await GET(request())).json()).toEqual({ year: 2026, channels: "all", sent: 0, dryRun: 0, alreadySent: 2, nothingToShow: 0, channelFailures: {}, partiallyDelivered: 0, failures: [], failuresTruncated: false });
    expect(sendSlackDM).toHaveBeenCalledTimes(2);
  });

  it("uses the year just ending when none or a year the Hub has no data for is given", async () => {
    setup({ featureFlags: [flag("penned", false)] });
    expect((await (await GET(request("?year=1999"))).json()).year).toBe(2026);
  });
});

describe("limiting a run to some channels", () => {
  const emailOnly = ["slack", "in_app"].map((channel) => ({ memberId: "m2", kind: "penned_ready", channel, enabled: false }));
  const withMembers = () =>
    setup({ members: [{ ...member("m1"), email: "ada@example.com" }, { ...member("m2"), email: "bea@example.com" }], notificationPreferences: emailOnly });
  const opts = { year: 2026, canOpen: everyone, withSomething: everyone, liveFor: everyone };
  const sendEmail = async () => vi.mocked((await import("@/lib/email")).sendEmail);

  it("sends only on the allowed channel, claims who it reached and leaves the member with only email unclaimed", async () => {
    withMembers();
    (await sendEmail()).mockClear();
    const result = await sendPennedReady(repos, { ...opts, channels: ["in_app"] });
    expect(result).toMatchObject({ sent: 1, alreadySent: 0 });
    expect(sendSlackDM).not.toHaveBeenCalled();
    expect(await sendEmail()).not.toHaveBeenCalled();
    expect(dataset.notificationLog.map((r) => r.recipient)).toEqual(["m1"]);
    // A later run on other channels still reaches the member who was not told, and not the one who was.
    expect(await sendPennedReady(repos, { ...opts, channels: ["email"] })).toMatchObject({ sent: 1, alreadySent: 1 });
    expect(dataset.notificationLog.map((r) => r.recipient).sort()).toEqual(["m1", "m2"]);
  });

  it("a member told in-app only is not told again by an all-channels run", async () => {
    withMembers();
    await sendPennedReady(repos, { ...opts, channels: ["in_app"] });
    sendSlackDM.mockClear();
    expect(await sendPennedReady(repos, opts)).toMatchObject({ sent: 1, alreadySent: 1 });
    expect(sendSlackDM).not.toHaveBeenCalled();
  });

  it("honours the limit in a dry run: the log lists the restricted channels, nothing is recorded", async () => {
    withMembers();
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const result = await sendPennedReady(repos, { ...opts, liveFor: async () => new Set(), channels: ["in_app"] });
    expect(result).toMatchObject({ sent: 0, dryRun: 1 });
    const lines = log.mock.calls.filter((c) => String(c[0]).includes("DRY RUN")).map((c) => JSON.parse(String(c[1])));
    expect(lines.find((l) => l.memberId === "m1")).toMatchObject({ wouldSend: true, channels: ["in_app"] });
    expect(lines.find((l) => l.memberId === "m2")).toMatchObject({ wouldSend: false, channels: [] });
    expect(dataset.notificationLog).toEqual([]);
  });

  it("leaves a run without the parameter alone, and the route accepts channels and reports them", async () => {
    setup({ attendance: [attended("m1"), attended("m2")], featureFlags: [flag("penned", true), flag("penned_notifications", true)] });
    const body = await (await GET(new NextRequest("http://localhost/api/internal/penned-ready?channels=in_app"))).json();
    expect(body).toMatchObject({ year: 2026, channels: ["in_app"], sent: 2 });
    expect(sendSlackDM).not.toHaveBeenCalled();
  });

  it("reports channels as all when none were given", async () => {
    setup({ featureFlags: [flag("penned", false)] });
    expect((await (await GET(new NextRequest("http://localhost/api/internal/penned-ready"))).json()).channels).toBe("all");
  });

  it.each(["?channels=sms", "?channels=in_app,sms", "?channels=", "?channels=,"])("answers 400 with a clear error for %s and sends nothing", async (query) => {
    setup({ attendance: [attended("m1")], featureFlags: [flag("penned", true), flag("penned_notifications", true)] });
    const response = await GET(new NextRequest(`http://localhost/api/internal/penned-ready${query}`));
    expect(response.status).toBe(400);
    expect((await response.json()).error).toMatch(/Invalid channels.*slack, in_app/);
    expect(dataset.notificationLog).toEqual([]);
  });
});
