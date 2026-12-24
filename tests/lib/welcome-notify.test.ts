import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { APP_URL, WELCOME_WINDOW_DAYS } from "@/lib/config";
import { InMemoryDataset } from "@/lib/data/in-memory";
import { createInMemoryRepos, type Repos } from "@/lib/data/repos";
import { NOTIFICATION_KINDS } from "@/lib/notifications/registry";
import { setClock, resetClock } from "@/lib/clock";
import { FakeClock } from "@/tests/helpers/fake-clock";

// The welcome end to end on the in-memory repositories, with the email provider faked: who is welcomed, that nobody is welcomed twice, that
// a dry run changes nothing, and that the login exists before the message that tells the member to sign in.
const sendEmail = vi.fn(async (_p: unknown) => {});
vi.mock("@/lib/email", () => ({ sendEmail: (p: unknown) => sendEmail(p) }));
vi.mock("@/lib/supabase/service", () => ({ createServiceRoleClient: () => ({}) }));
let dataset: InMemoryDataset;
let repos: Repos;
vi.mock("@/lib/data/repos", async () => ({
  ...(await vi.importActual<typeof import("@/lib/data/repos")>("@/lib/data/repos")),
  createRepos: () => repos,
}));
vi.mock("@/lib/slack", async () => ({ ...(await vi.importActual<typeof import("@/lib/slack")>("@/lib/slack")), sendSlackDM: vi.fn(async () => {}) }));

const { sendWelcomes, welcomeMessage, joinedRecently, WELCOME_KIND, WELCOME_FLAG } = await import("@/lib/welcome-notify");

// Eastern 09:00 on 2027-01-15.
const NOW = new Date("2027-01-15T14:00:00Z");

const daysAgo = (days: number) => new Date(NOW.getTime() - days * 86_400_000).toISOString();
const flagOn = { feature_key: WELCOME_FLAG, enabled_globally: true, created_at: "2026-12-01T00:00:00Z", updated_at: "2026-12-01T00:00:00Z" };
const member = (id: string, over: Record<string, unknown> = {}) => ({ id, name: `Member ${id}`, email: `${id}@example.test`, firstJoinedAt: daysAgo(2), ...over });

function setup(seed: ConstructorParameters<typeof InMemoryDataset>[0] = {}, { live = true }: { live?: boolean } = {}) {
  dataset = new InMemoryDataset({ featureFlags: live ? [flagOn] : [], ...seed });
  repos = createInMemoryRepos(dataset);
}

beforeEach(() => {
  setClock(new FakeClock(NOW.getTime()));
  sendEmail.mockClear();
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => resetClock());

describe("the message", () => {
  it("welcomes, says how to sign in and links to the sign-in page, without promising anything it cannot keep", () => {
    const m = welcomeMessage();
    expect(m.title).toBe("Welcome home, Hedgie!");
    expect(m.url).toBe(`${APP_URL}/login`);
    expect(m.text).toMatch(/enter your email address on the sign-in page/);
    expect(m.text).toMatch(/writing home/);
    expect(m.text).toMatch(/magic link/);
    expect(m.text).not.toMatch(/\bAI\b|private|automatically/i);
  });

  it("is a registered kind that goes to email and the Hub, not Slack", () => {
    expect(NOTIFICATION_KINDS.find((k) => k.id === WELCOME_KIND)).toMatchObject({ defaultChannels: ["email", "in_app"] });
  });
});

describe("joinedRecently", () => {
  it("counts the window's last day and nothing older, and nothing without a date", () => {
    expect(joinedRecently(daysAgo(WELCOME_WINDOW_DAYS), NOW, WELCOME_WINDOW_DAYS)).toBe(true);
    expect(joinedRecently(daysAgo(WELCOME_WINDOW_DAYS + 1), NOW, WELCOME_WINDOW_DAYS)).toBe(false);
    expect(joinedRecently("2027-01-14", NOW, WELCOME_WINDOW_DAYS)).toBe(true);
    expect(joinedRecently(null, NOW, WELCOME_WINDOW_DAYS)).toBe(false);
    expect(joinedRecently("not a date", NOW, WELCOME_WINDOW_DAYS)).toBe(false);
  });
});

describe("who is welcomed", () => {
  it("is only an active, non-staff member with an address who joined recently", async () => {
    setup({
      members: [
        member("m1"),
        member("old", { firstJoinedAt: daysAgo(WELCOME_WINDOW_DAYS + 5) }),
        member("hiatus", { status: "on_hiatus" }),
        member("gone", { status: "cancelled" }),
        member("lead", { status: "lead" }),
        member("staff", { staffRole: "assistant" }),
        member("admin", { userId: "u-admin" }),
        member("noemail", { email: " " }),
        member("nojoin", { firstJoinedAt: null, joinedAt: daysAgo(400) }),
      ],
      userProfiles: [{ id: "u-admin", email: "admin@example.test" }],
      userRoles: [{ user_id: "u-admin", role: "admin" }],
    });
    const result = await sendWelcomes(repos);
    expect(result).toMatchObject({ eligible: 1, sent: 1, loginFailed: [] });
    expect(dataset.notificationLog.map((r) => [r.recipient, r.kind])).toEqual([["m1", "welcome"]]);
  });

  it("falls back to the join date when the first join is not known", async () => {
    setup({ members: [member("m1", { firstJoinedAt: null, joinedAt: daysAgo(3) })] });
    expect(await sendWelcomes(repos)).toMatchObject({ eligible: 1, sent: 1 });
  });
});

describe("live", () => {
  it("makes the login first, then claims and sends once, and a second run sends nothing", async () => {
    setup({ members: [member("m1")] });
    expect(dataset.authUsers).toEqual([]);
    const first = await sendWelcomes(repos);
    expect(first).toMatchObject({ eligible: 1, sent: 1, dryRun: 0, alreadySent: 0 });
    // An open login (no ban), created for the member's address and linked to them.
    expect(dataset.authUsers).toHaveLength(1);
    expect(dataset.authUsers[0]).toMatchObject({ email: "m1@example.test", bannedUntil: null });
    expect(dataset.members[0].userId).toBe(dataset.authUsers[0].id);
    expect(dataset.notificationLog.map((r) => [r.recipient, r.kind, r.dedupKey])).toEqual([["m1", "welcome", "welcome"]]);
    expect(sendEmail).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(sendEmail.mock.calls[0][0])).toContain(`${APP_URL}/login`);

    expect(await sendWelcomes(repos)).toMatchObject({ sent: 0, alreadySent: 1 });
    expect(sendEmail).toHaveBeenCalledTimes(1);
    expect(dataset.authUsers).toHaveLength(1);
  });

  it("opens a login that was created banned, so the sign-in works", async () => {
    const held = { id: "u-m1", email: "m1@example.test", confirmed: true, createdAt: daysAgo(1), bannedUntil: new Date(NOW.getTime() + 86_400_000 * 300).toISOString(), lastSignInAt: null, appMetadata: {} };
    setup({ members: [member("m1", { userId: "u-m1" })], authUsers: [held] });
    expect(await sendWelcomes(repos)).toMatchObject({ sent: 1 });
    expect(dataset.authUsers[0].bannedUntil).toBeNull();
  });

  it("sends nothing and claims nothing when the login cannot be made", async () => {
    setup({ members: [member("m1")] });
    vi.spyOn(repos.authUsers, "create").mockRejectedValue(new Error("auth down"));
    const result = await sendWelcomes(repos);
    expect(result).toMatchObject({ sent: 0, loginFailed: ["m1"] });
    expect(dataset.notificationLog).toEqual([]);
    expect(sendEmail).not.toHaveBeenCalled();
    // The next run tries again.
    vi.restoreAllMocks();
    vi.spyOn(console, "info").mockImplementation(() => {});
    expect(await sendWelcomes(repos)).toMatchObject({ sent: 1, loginFailed: [] });
  });

  it("treats a login lookup that throws as a failure, not a crash", async () => {
    setup({ members: [member("m1")] });
    vi.spyOn(repos.authUsers, "all").mockRejectedValue(new Error("auth down"));
    expect(await sendWelcomes(repos)).toMatchObject({ sent: 0, loginFailed: ["m1"] });
    expect(dataset.notificationLog).toEqual([]);
  });

  it("gives the claim back when no channel delivered, so the next run tries again", async () => {
    setup({
      members: [member("m1")],
      notificationPreferences: [{ memberId: "m1", kind: "welcome", channel: "in_app", enabled: false }],
    });
    sendEmail.mockRejectedValueOnce(new Error("provider down"));
    const failed = await sendWelcomes(repos);
    expect(failed).toMatchObject({ sent: 0, notDelivered: 1, channelFailures: { email: 1 } });
    expect(dataset.notificationLog).toEqual([]);
    expect(await sendWelcomes(repos)).toMatchObject({ sent: 1, notDelivered: 0 });
    expect(dataset.notificationLog).toHaveLength(1);
  });

  it("keeps the claim when one channel delivered and another did not", async () => {
    setup({ members: [member("m1")] });
    sendEmail.mockRejectedValueOnce(new Error("provider down"));
    expect(await sendWelcomes(repos)).toMatchObject({ sent: 1, channelFailures: { email: 1 } });
    expect(await sendWelcomes(repos)).toMatchObject({ sent: 0, alreadySent: 1 });
  });

  it("does not claim a member who turned the welcome off everywhere, so turning it on later still welcomes them", async () => {
    setup({
      members: [member("m1")],
      notificationPreferences: [
        { memberId: "m1", kind: "welcome", channel: "email", enabled: false },
        { memberId: "m1", kind: "welcome", channel: "in_app", enabled: false },
      ],
    });
    expect(await sendWelcomes(repos)).toMatchObject({ eligible: 1, sent: 0, unreachable: 1 });
    expect(dataset.notificationLog).toEqual([]);
    expect(dataset.authUsers).toEqual([]);
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("does not send when another run already claimed the member", async () => {
    setup({ members: [member("m1")] });
    vi.spyOn(repos.notificationLog, "claim").mockResolvedValue(false);
    expect(await sendWelcomes(repos)).toMatchObject({ sent: 0, alreadySent: 1 });
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("does nothing when nobody is eligible", async () => {
    setup({ members: [member("old", { firstJoinedAt: daysAgo(100) })] });
    expect(await sendWelcomes(repos)).toMatchObject({ eligible: 0, sent: 0 });
  });
});

describe("dry run", () => {
  it("logs who it would welcome and what it would say, and creates no login, claim or email", async () => {
    setup({ members: [member("m1")] }, { live: false });
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const result = await sendWelcomes(repos);
    expect(result).toMatchObject({ eligible: 1, dryRun: 1, sent: 0 });
    expect(dataset.authUsers).toEqual([]);
    expect(dataset.notificationLog).toEqual([]);
    expect(dataset.inAppNotifications).toEqual([]);
    expect(sendEmail).not.toHaveBeenCalled();
    expect(info).toHaveBeenCalledTimes(1);
    const line = info.mock.calls[0].map(String).join(" ");
    expect(line).toContain("m1");
    expect(line).toContain("welcome");
    expect(line).toContain("in_app, email");
    expect(line).not.toContain("@example.test");
    // Running again changes nothing either.
    expect(await sendWelcomes(repos)).toMatchObject({ dryRun: 1 });
    expect(dataset.notificationLog).toEqual([]);
  });

  it("is live only for members in a segment linked to the flag when the flag is off for everyone", async () => {
    setup(
      {
        members: [member("m1"), member("m2")],
        featureFlags: [{ ...flagOn, enabled_globally: false }],
        featureFlagSegments: [{ feature_key: WELCOME_FLAG, segment_id: "seg1" } as never],
        segmentMembers: [{ segment_id: "seg1", member_id: "m1" } as never],
      },
      { live: false }
    );
    const result = await sendWelcomes(repos);
    expect(result).toMatchObject({ sent: 1, dryRun: 1 });
    expect(dataset.notificationLog.map((r) => r.recipient)).toEqual(["m1"]);
  });
});
