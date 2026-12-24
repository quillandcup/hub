import { beforeEach, describe, expect, it, vi } from "vitest";

const slack = vi.hoisted(() => ({
  auth: { test: vi.fn() },
  conversations: { open: vi.fn() },
  chat: { postMessage: vi.fn() },
  users: { getPresence: vi.fn() },
}));
const getCurrentUser = vi.hoisted(() => vi.fn());
const getEffectiveIdentity = vi.hoisted(() => vi.fn());
const matchSlackUsersToMembers = vi.hoisted(() => vi.fn());
const tables = vi.hoisted(() => ({ data: {} as Record<string, unknown[]>, dataset: null as import("@/lib/data/in-memory").InMemoryDataset | null }));

vi.mock("@slack/web-api", () => ({ WebClient: vi.fn(function () { return slack; }) }));
vi.mock("@/lib/auth", () => ({ getCurrentUser }));
vi.mock("@/lib/sudo", () => ({ getEffectiveIdentity }));
vi.mock("@/lib/slack-matching", () => ({ matchSlackUsersToMembers, loadVerifiedSlackLinks: async () => new Map() }));
vi.mock("@/lib/wheel-of-wonder-starters", () => ({ pickConversationStarter: () => "a starter" }));
vi.mock("@/lib/analytics/server", () => ({
  withAction: (_name: string, fn: () => unknown) => fn(),
  actionOutcome: () => ({ ok: true }),
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({}),
}));

/** A chainable, awaitable query whose result is the rows registered for its table. */
function query(table: string) {
  const chain: Record<string, unknown> = {};
  const result = { data: tables.data[table] ?? [] };
  for (const method of ["select", "eq", "neq", "gte", "range"]) chain[method] = () => chain;
  chain.then = (resolve: (value: unknown) => unknown) => resolve(result);
  return chain;
}
vi.mock("@/lib/supabase/service", () => ({
  createServiceRoleClient: () => ({
    from: (table: string) => query(table),
    schema: () => ({ from: (table: string) => query(table) }),
  }),
}));

// Members and attendance come from their repositories (src/lib/data/), in memory here: the members
// are the rows a test registers for the "members" table, and nobody has attended anything.
vi.mock("@/lib/data/repos", async () => {
  const { InMemoryDataset } = await import("@/lib/data/in-memory");
  const actual = await vi.importActual<typeof import("@/lib/data/repos")>("@/lib/data/repos");
  return {
    ...actual,
    createRepos: () => {
      const rows = (tables.data.members ?? []) as { id: string; name: string; display_name?: string | null; photo_url: string | null }[];
      // One dataset per test, so the match a spin records can be read back.
      tables.dataset ??= new InMemoryDataset({ members: rows.map((r) => ({ id: r.id, name: r.name, displayName: r.display_name ?? null, email: `${r.id}@example.test`, photoUrl: r.photo_url })) });
      return actual.createInMemoryRepos(tables.dataset);
    },
  };
});

import { InMemoryMemberStatusRepository } from "@/lib/data/member-status-overrides";
import { InMemoryWheelOfWonderRepository } from "@/lib/data/wheel-of-wonder";
import { introduceOnSlack, spinWheel } from "@/app/(member)/wheel-of-wonder/actions";

describe("Wheel of Wonder actions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.SLACK_BOT_TOKEN = "xoxb-test";
    getCurrentUser.mockResolvedValue({ id: "u1", email: "viewer@example.com" });
    getEffectiveIdentity.mockResolvedValue({ memberId: "mbr_viewer", memberName: "Ada Example" });
    tables.dataset = null;
    tables.data = {
      members: [{ id: "mbr_winner", name: "Fern Example", photo_url: null }],
    };
    matchSlackUsersToMembers.mockResolvedValue(
      new Map([
        ["U_VIEWER", "mbr_viewer"],
        ["U_WINNER", "mbr_winner"],
      ])
    );
    slack.auth.test.mockResolvedValue({ team_id: "T1" });
    slack.conversations.open.mockResolvedValue({ channel: { id: "C1" } });
    slack.chat.postMessage.mockResolvedValue({});
    slack.users.getPresence.mockResolvedValue({ presence: "active" });
  });

  describe("spinWheel", () => {
    it("picks a match without opening a room or posting anything", async () => {
      const result = await spinWheel();

      expect(result).toMatchObject({ winner: { memberId: "mbr_winner", memberName: "Fern Example" } });
      expect(slack.conversations.open).not.toHaveBeenCalled();
      expect(slack.chat.postMessage).not.toHaveBeenCalled();
      expect(tables.dataset?.wheelMatches ?? []).toEqual([]);
    });

    it("names the match by display name", async () => {
      tables.data = { members: [{ id: "mbr_winner", name: "Rosa May Fenwick", display_name: "Booker", photo_url: null }] };

      expect(await spinWheel()).toMatchObject({ winner: { memberId: "mbr_winner", memberName: "Booker" } });
    });

    it("shows a match's photo only when they have not made it private", async () => {
      const { InMemoryDataset } = await import("@/lib/data/in-memory");
      const member = { id: "mbr_winner", name: "Fern Example", photoUrl: "https://photos.example.com/fern.png" };
      tables.dataset = new InMemoryDataset({ members: [member] });
      expect(await spinWheel()).toMatchObject({ winner: { memberId: "mbr_winner", photoUrl: "https://photos.example.com/fern.png" } });

      tables.dataset = new InMemoryDataset({ members: [member] });
      await new InMemoryMemberStatusRepository(tables.dataset).saveProfileVisibility("mbr_winner", "photo", "private", null);
      expect(await spinWheel()).toMatchObject({ winner: { memberId: "mbr_winner", photoUrl: null } });
    });

    it("reports no one available when nobody is active on Slack", async () => {
      slack.users.getPresence.mockResolvedValue({ presence: "away" });

      expect(await spinWheel()).toEqual({ noOneAvailable: true });
    });

    it("rejects signed-out and member-less callers", async () => {
      getCurrentUser.mockResolvedValueOnce(null);
      expect(await spinWheel()).toEqual({ error: "Not authenticated" });
      getEffectiveIdentity.mockResolvedValueOnce(null);
      expect(await spinWheel()).toEqual({ error: "No member record" });
    });
  });

  describe("introduceOnSlack", () => {
    it("opens the room, posts the icebreaker and records the match", async () => {
      const result = await introduceOnSlack("mbr_winner");

      expect(result).toEqual({ url: "slack://channel?team=T1&id=C1", roomCreated: true, starterText: null });
      expect(slack.conversations.open).toHaveBeenCalledWith({ users: "U_VIEWER,U_WINNER" });
      expect(slack.chat.postMessage).toHaveBeenCalledWith(
        expect.objectContaining({ channel: "C1", unfurl_links: false, unfurl_media: false })
      );
      expect(tables.dataset!.wheelMatches).toEqual([
        expect.objectContaining({
          spinner_member_id: "mbr_viewer",
          matched_member_id: "mbr_winner",
          slack_channel_id: "C1",
          spinner_slack_user_id: "U_VIEWER",
          matched_slack_user_id: "U_WINNER",
          status: "proposed",
        }),
      ]);
    });

    it("still sends the member to the room when the tracking insert fails", async () => {
      vi.spyOn(InMemoryWheelOfWonderRepository.prototype, "recordProposed").mockRejectedValueOnce(new Error("db down"));
      vi.spyOn(console, "error").mockImplementation(() => {});

      expect(await introduceOnSlack("mbr_winner")).toMatchObject({ url: "slack://channel?team=T1&id=C1", roomCreated: true });
    });

    it("falls back to the 1:1 DM and a copyable icebreaker when the room fails", async () => {
      slack.conversations.open.mockRejectedValue(new Error("missing_scope"));
      vi.spyOn(console, "error").mockImplementation(() => {});

      expect(await introduceOnSlack("mbr_winner")).toEqual({
        url: "slack://user?team=T1&id=U_WINNER",
        roomCreated: false,
        starterText: "a starter",
      });
      expect(slack.chat.postMessage).not.toHaveBeenCalled();
    });

    it("falls back when the room has no channel id", async () => {
      slack.conversations.open.mockResolvedValue({});
      vi.spyOn(console, "error").mockImplementation(() => {});

      expect(await introduceOnSlack("mbr_winner")).toMatchObject({ roomCreated: false });
    });

    it("uses the workspace URL when the team id can't be resolved", async () => {
      slack.auth.test.mockRejectedValue(new Error("nope"));
      vi.spyOn(console, "error").mockImplementation(() => {});

      const result = await introduceOnSlack("mbr_winner");

      expect(result).toMatchObject({ url: "https://quillandcup.slack.com", roomCreated: false });
      expect(slack.conversations.open).not.toHaveBeenCalled();
    });

    it("refuses a member who isn't in the pool or has no Slack account", async () => {
      expect(await introduceOnSlack("mbr_stranger")).toEqual({ error: "Couldn't find that member on Slack" });
      expect(slack.conversations.open).not.toHaveBeenCalled();
    });

    it("rejects signed-out callers, member-less callers and missing Slack config", async () => {
      getCurrentUser.mockResolvedValueOnce(null);
      expect(await introduceOnSlack("mbr_winner")).toEqual({ error: "Not authenticated" });
      getEffectiveIdentity.mockResolvedValueOnce(null);
      expect(await introduceOnSlack("mbr_winner")).toEqual({ error: "No member record" });
      delete process.env.SLACK_BOT_TOKEN;
      expect(await introduceOnSlack("mbr_winner")).toEqual({ error: "Slack isn't configured for this workspace yet" });
    });
  });
});
