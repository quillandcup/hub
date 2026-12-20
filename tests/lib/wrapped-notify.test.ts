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

const { sendWrappedReady, wrappedReadyMessage, WRAPPED_READY_KIND } = await import("@/lib/wrapped-notify");
const { GET } = await import("@/app/api/internal/wrapped-ready/route");

const AT = "2026-11-01T00:00:00Z";
const member = (id: string, userId: string | null = `user-${id}`) => ({ id, name: `Member ${id}`, firstJoinedAt: "2024-01-01", userId });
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
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-28T15:00:00Z"));
  requireApiPermission.mockResolvedValue({ user: { id: "admin" }, forbidden: false });
  setup();
});

describe("the message", () => {
  it("says the year is ready, links to that year, and does not promise anything it cannot keep", () => {
    const m = wrappedReadyMessage(2026);
    expect(m.title).toBe("Your 2026 in review is ready");
    expect(m.url).toBe(`${APP_URL}/wrapped?year=2026`);
    expect(m.text).toMatch(/just for you/);
    expect(m.text).not.toMatch(/\bAI\b/i);
  });

  it("is a registered kind that only members with the page see in settings", () => {
    expect(NOTIFICATION_KINDS.find((k) => k.id === WRAPPED_READY_KIND)).toMatchObject({ feature: "wrapped", defaultChannels: ["slack", "in_app"] });
  });
});

describe("sendWrappedReady", () => {
  it("tells each member once, claiming the year, and not again", async () => {
    const opts = { year: 2026, canOpen: everyone, liveFor: everyone };
    expect(await sendWrappedReady(repos, opts)).toEqual({ sent: 2, dryRun: 0, alreadySent: 0 });
    expect(dataset.notificationLog.map((r) => [r.recipient, r.kind, r.dedupKey])).toEqual([
      ["m1", "wrapped_ready", "2026"],
      ["m2", "wrapped_ready", "2026"],
    ]);
    expect(sendSlackDM).toHaveBeenCalledTimes(2);
    expect(await sendWrappedReady(repos, opts)).toEqual({ sent: 0, dryRun: 0, alreadySent: 2 });
    expect(sendSlackDM).toHaveBeenCalledTimes(2);
  });

  it("tells them again for another year", async () => {
    await sendWrappedReady(repos, { year: 2026, canOpen: everyone, liveFor: everyone });
    expect(await sendWrappedReady(repos, { year: 2027, canOpen: everyone, liveFor: everyone })).toMatchObject({ sent: 2 });
  });

  it("tells only members who can open the page, so the link always works", async () => {
    const result = await sendWrappedReady(repos, { year: 2026, canOpen: async () => new Set(["m2"]), liveFor: everyone });
    expect(result.sent).toBe(1);
    expect(sendSlackDM.mock.calls).toHaveLength(1);
    expect(dataset.notificationLog.map((r) => r.recipient)).toEqual(["m2"]);
  });

  it("does nothing when nobody can open the page", async () => {
    expect(await sendWrappedReady(repos, { year: 2026, canOpen: async () => new Set(), liveFor: everyone })).toEqual({ sent: 0, dryRun: 0, alreadySent: 0 });
  });

  it("only logs for members it is not live for, recording and sending nothing", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const result = await sendWrappedReady(repos, { year: 2026, canOpen: everyone, liveFor: async () => new Set(["m2"]) });
    expect(result).toEqual({ sent: 1, dryRun: 1, alreadySent: 0 });
    expect(dataset.notificationLog.map((r) => r.recipient)).toEqual(["m2"]);
    expect(log.mock.calls.some((c) => String(c[0]).includes("DRY RUN") && String(c[1]).includes('"memberId":"m1"') && String(c[1]).includes("/wrapped?year=2026"))).toBe(true);
  });

  it("skips a member who opted out everywhere, without claiming, so turning it on later still sends", async () => {
    setup({
      members: [member("m1")],
      notificationPreferences: [
        { memberId: "m1", kind: "wrapped_ready", channel: "slack", enabled: false },
        { memberId: "m1", kind: "wrapped_ready", channel: "in_app", enabled: false },
      ],
    });
    expect(await sendWrappedReady(repos, { year: 2026, canOpen: everyone, liveFor: everyone })).toEqual({ sent: 0, dryRun: 0, alreadySent: 0 });
    expect(dataset.notificationLog).toEqual([]);
  });

  it("gives the claim back when the message reached no channel, so the next run tries again", async () => {
    sendSlackDM.mockRejectedValueOnce(new Error("slack down"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    setup({ members: [member("m1")], notificationPreferences: [{ memberId: "m1", kind: "wrapped_ready", channel: "in_app", enabled: false }] });
    const opts = { year: 2026, canOpen: everyone, liveFor: everyone };
    expect(await sendWrappedReady(repos, opts)).toMatchObject({ sent: 0 });
    expect(dataset.notificationLog).toEqual([]);
    expect(await sendWrappedReady(repos, opts)).toMatchObject({ sent: 1 });
  });
});

describe("GET /api/internal/wrapped-ready", () => {
  const request = (query = "") => new NextRequest(`http://localhost/api/internal/wrapped-ready${query}`);

  it("refuses a visitor who is signed out, and one who is not an admin", async () => {
    requireApiPermission.mockResolvedValueOnce({ user: null });
    expect((await GET(request())).status).toBe(401);
    requireApiPermission.mockResolvedValueOnce({ user: { id: "u" }, forbidden: true });
    expect((await GET(request())).status).toBe(403);
    expect(sendSlackDM).not.toHaveBeenCalled();
  });

  it("sends nothing while the page is off for everyone", async () => {
    setup({ featureFlags: [flag("wrapped", false), flag("wrapped_notifications", true)] });
    expect(await (await GET(request())).json()).toEqual({ year: 2026, sent: 0, dryRun: 0, alreadySent: 0 });
    expect(sendSlackDM).not.toHaveBeenCalled();
  });

  it("only logs while the notification flag is off: nothing sent or recorded", async () => {
    setup({ featureFlags: [flag("wrapped", true), flag("wrapped_notifications", false)] });
    expect(await (await GET(request())).json()).toEqual({ year: 2026, sent: 0, dryRun: 2, alreadySent: 0 });
    expect(sendSlackDM).not.toHaveBeenCalled();
    expect(dataset.notificationLog).toEqual([]);
  });

  it("sends once the flags are on, and not twice, for the year asked", async () => {
    setup({ featureFlags: [flag("wrapped", true), flag("wrapped_notifications", true)] });
    expect(await (await GET(request("?year=2026"))).json()).toEqual({ year: 2026, sent: 2, dryRun: 0, alreadySent: 0 });
    expect(await (await GET(request())).json()).toEqual({ year: 2026, sent: 0, dryRun: 0, alreadySent: 2 });
    expect(sendSlackDM).toHaveBeenCalledTimes(2);
  });

  it("uses the year just ending when none or a year the Hub has no data for is given", async () => {
    setup({ featureFlags: [flag("wrapped", false)] });
    expect((await (await GET(request("?year=1999"))).json()).year).toBe(2026);
  });
});
