import { describe, it, expect, vi, beforeEach } from "vitest";
import { useFakeClock } from "../helpers/fake-clock";

const m = vi.hoisted(() => ({
  writes: true,
  status: { connected: true, hasDmScopes: true, slackUserId: "USELF" } as Record<string, unknown>,
  token: { token: "xoxp-test", slackUserId: "USELF" } as { token: string; slackUserId: string } | null,
  claimed: true,
  list: vi.fn(),
  history: vi.fn(),
  open: vi.fn(),
  replies: vi.fn(),
  ensureFile: vi.fn(),
  rpc: vi.fn(),
  dataset: null as unknown,
}));

vi.mock("@slack/web-api", () => ({
  WebClient: class {
    conversations = { list: m.list, history: m.history, open: m.open, replies: m.replies };
  },
}));
vi.mock("@/lib/slack-capture", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/slack-capture")>()), ensureSlackFileCopied: m.ensureFile }));
vi.mock("@/modules/chat/slack/post", () => ({ chatSlackWritesEnabled: () => m.writes }));
vi.mock("@/lib/slack-connect", () => ({
  SLACK_DM_SCOPES: ["im:read", "im:history", "im:write", "mpim:history", "files:read"],
  getSlackConnectionStatus: async () => m.status,
  getSlackUserToken: async () => m.token,
  isDeadTokenError: (e: unknown) => (e as { data?: { error?: string } })?.data?.error === "token_revoked",
}));
vi.mock("@/lib/data/repos", async () => {
  const actual = await vi.importActual<typeof import("@/lib/data/repos")>("@/lib/data/repos");
  return { ...actual, createRepos: () => actual.createInMemoryRepos(m.dataset as never) };
});

const notifyPulled = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("@/lib/chat/notifications", () => ({ notifyPulledMessages: notifyPulled }));

import { openSlackDm, pullDmsForCoveredMembers, pullMemberDms, SLACK_DM_PULL_INTERVAL_SECONDS, waitOutRateLimits } from "@/modules/chat/slack/dms";
import { InMemoryDataset } from "@/lib/data/in-memory";
import { InMemorySlackWorkspaceRepository } from "@/lib/data/slack-workspace";

const service = { rpc: (...args: unknown[]) => m.rpc(...args) } as never;
const MEMBER = "mbr_AAAAAAAAAAF1";
const GALE = "mbr_AAAAAAAAAAG1";
const CHAT = "chn_AAAAAAAAAAC1";
const rpcCalls = (name: string) => m.rpc.mock.calls.filter(([n]) => n === name);

/** What project_slack_dm does in the database: the chat conversation for a Slack one (the first, D1, is CHAT) and the members who pulled it in it. */
function registerChat(slackId: string, memberIds: string[]): string {
  const ds = m.dataset as InstanceType<typeof InMemoryDataset>;
  let channel = ds.chatChannels.find((c) => c.slack_channel_id === slackId);
  if (!channel) {
    channel = { id: slackId === "D1" ? CHAT : `chn_${slackId}`, kind: "dm", slack_channel_id: slackId } as never;
    ds.chatChannels.push(channel as never);
  }
  for (const member_id of memberIds) {
    if (!ds.chatChannelMembers.some((x) => x.channel_id === channel!.id && x.member_id === member_id)) ds.chatChannelMembers.push({ channel_id: channel!.id, member_id } as never);
  }
  return channel!.id;
}

beforeEach(() => {
  m.writes = true;
  m.status = { connected: true, hasDmScopes: true, slackUserId: "USELF" };
  m.token = { token: "xoxp-test", slackUserId: "USELF" };
  m.claimed = true;
  m.dataset = new InMemoryDataset({ chatSlackAuthors: [{ slack_user_id: "UGALE", member_id: GALE }] });
  m.list.mockReset().mockResolvedValue({ channels: [{ id: "D1", user: "UGALE", created: 1_700_000_000 }] });
  m.history.mockReset().mockResolvedValue({ messages: [], has_more: false });
  m.ensureFile.mockReset().mockResolvedValue({ ok: true, path: "F/x", mimetype: "image/png" });
  m.replies.mockReset().mockResolvedValue({ messages: [], has_more: false });
  m.open.mockReset().mockResolvedValue({ ok: true, channel: { id: "D1" } });
  m.rpc.mockReset().mockImplementation(async (name: string, args?: unknown) => {
    if (name === "chat_claim_slack_dm_pull") return { data: m.claimed, error: null };
    if (name === "project_slack_dm") return { data: { channel: registerChat((args as { p_channel_id: string; p_members: Record<string, string> }).p_channel_id, Object.values((args as { p_members: Record<string, string> }).p_members)) }, error: null };
    return { data: { projected: true }, error: null };
  });
});

describe("pullMemberDms", () => {
  const fake = useFakeClock(() => Date.parse("2026-11-03T12:00:00Z"));

  it("lists the member's DMs with their own token and stores the conversation, its two people and its messages", async () => {
    m.history.mockResolvedValue({
      messages: [
        { ts: "1762170000.000200", user: "UGALE", text: "second" },
        { ts: "1762170000.000100", user: "USELF", text: "first &amp; <b>" },
        { ts: "1762170000.000300", subtype: "channel_join", user: "UGALE" },
        { ts: "1762170000.000400", subtype: "bot_message", bot_id: "B1", text: "skipped" },
      ],
      has_more: false,
    });
    const ds = m.dataset as InMemoryDataset;
    await expect(pullMemberDms(service, MEMBER)).resolves.toEqual({ conversations: 1, messages: 3, incomplete: false, errors: [] });

    expect(m.list).toHaveBeenCalledWith(expect.objectContaining({ types: "im" }));
    expect(ds.slackChannels).toEqual([expect.objectContaining({ channel_id: "D1", is_im: true, is_mpim: false, is_private: true, im_user_id: "UGALE" })]);
    expect(ds.slackChannelMembers.map((r) => r.user_id).sort()).toEqual(["UGALE", "USELF"]);
    expect(ds.slackMessages.map((r) => [r.message_ts, r.channel_type]).sort()).toEqual([
      ["1762170000.000100", "im"],
      ["1762170000.000200", "im"],
      ["1762170000.000300", "im"],
    ]);
    // Into the chat: the conversation with both people, then each message oldest first.
    expect(rpcCalls("project_slack_dm")[0][1]).toEqual({ p_channel_id: "D1", p_members: { USELF: MEMBER, UGALE: GALE } });
    expect(rpcCalls("project_slack_chat_message").map(([, args]) => args.p_message_ts).sort()).toEqual([
      "1762170000.000100",
      "1762170000.000200",
      "1762170000.000300",
    ]);
  });

  it("hands the messages it just stored to the notifier, once they are in the chat", async () => {
    notifyPulled.mockClear();
    m.history.mockResolvedValue({ messages: [{ ts: "1762170000.000200", user: "UGALE", text: "new" }, { ts: "1762170000.000100", user: "USELF", text: "old" }], has_more: false });
    await pullMemberDms(service, MEMBER);
    expect(notifyPulled).toHaveBeenCalledTimes(1);
    expect(notifyPulled).toHaveBeenCalledWith(expect.anything(), "D1", ["1762170000.000200", "1762170000.000100"]);
  });

  it.each(["pull", "open"] as const)("stores a self-DM with one participant during %s", async (action) => {
    const memberships = vi.spyOn(InMemorySlackWorkspaceRepository.prototype, "upsertMemberships");
    try {
      const ds = m.dataset as InMemoryDataset;
      ds.chatSlackAuthors.push({ slack_user_id: "USELF", member_id: MEMBER });
      m.list.mockResolvedValue({ channels: [{ id: "DSELF", user: "USELF" }] });
      m.open.mockResolvedValue({ ok: true, channel: { id: "DSELF" } });
      m.history.mockResolvedValue({ messages: [{ ts: "1762170000.000100", user: "USELF", text: "note to self" }], has_more: false });

      if (action === "pull") {
        await expect(pullMemberDms(service, MEMBER)).resolves.toEqual({ conversations: 1, messages: 1, incomplete: false, errors: [] });
      } else {
        await expect(openSlackDm(service, MEMBER, MEMBER)).resolves.toEqual({ ok: true, channelId: "chn_DSELF" });
      }

      // The in-memory repo accepts repeats; Postgres rejects duplicate keys in a single upsert.
      expect(memberships).toHaveBeenCalledExactlyOnceWith([
        { channel_id: "DSELF", user_id: "USELF", left_at: null, imported_at: "2026-11-03T12:00:00.000Z" },
      ]);
      expect(ds.slackChannels).toEqual([expect.objectContaining({ channel_id: "DSELF", member_count: 1 })]);
      expect(rpcCalls("project_slack_dm")[0][1]).toEqual({ p_channel_id: "DSELF", p_members: { USELF: MEMBER } });
      expect(ds.slackMessages).toHaveLength(1);
    } finally {
      memberships.mockRestore();
    }
  });

  it("skips the interval when forced (a live event named a DM we hadn't seen)", async () => {
    await pullMemberDms(service, MEMBER, { force: true });
    expect(rpcCalls("chat_claim_slack_dm_pull")[0][1]).toEqual({ p_member: MEMBER, p_min_seconds: 0 });
  });

  it("goes back 90 days on the first pull, then only past what the chat already has", async () => {
    m.history.mockResolvedValue({ messages: [{ ts: "1762170000.000100", user: "UGALE", text: "hi" }], has_more: false });
    await pullMemberDms(service, MEMBER);
    const ninetyDaysAgo = Math.floor(Date.parse("2026-11-03T12:00:00Z") / 1000) - 90 * 86400;
    expect(m.history).toHaveBeenLastCalledWith(expect.objectContaining({ channel: "D1", oldest: String(ninetyDaysAgo) }));

    (m.dataset as InMemoryDataset).chatMessages.push({ id: "msg_AAAAAAAAAAD1", channel_id: CHAT, slack_ts: "1762170000.000200", created_at: "2026-11-03T11:00:00Z" } as never);
    (m.dataset as InMemoryDataset).chatChannels.find((c) => c.id === CHAT)!.last_message_at = "2026-11-03T11:00:00Z";
    fake.clock.advance(11 * 60 * 1000);
    await pullMemberDms(service, MEMBER);
    expect(m.history).toHaveBeenLastCalledWith(expect.objectContaining({ oldest: "1762170000.000200", inclusive: false }));
  });

  it("only knows the other person as a Hub member when they are one", async () => {
    m.list.mockResolvedValue({ channels: [{ id: "D2", user: "USTRANGER" }] });
    m.history.mockResolvedValue({ messages: [{ ts: "1762170000.000100", user: "USTRANGER", text: "hi" }], has_more: false });
    await pullMemberDms(service, MEMBER);
    expect(rpcCalls("project_slack_dm")[0][1].p_members).toEqual({ USELF: MEMBER });
  });

  it("skips Slackbot's conversation and a deactivated person's", async () => {
    m.list.mockResolvedValue({ channels: [{ id: "D3", user: "USLACKBOT" }, { id: "D4", user: "UGONE", is_user_deleted: true }, { id: "D5" }] });
    await expect(pullMemberDms(service, MEMBER)).resolves.toEqual({ conversations: 0, messages: 0, incomplete: false, errors: [] });
    expect(m.history).not.toHaveBeenCalled();
  });

  it("does nothing off production, without the DM scopes or a connection, when pulled a moment ago, or without a usable token", async () => {
    m.writes = false;
    await expect(pullMemberDms(service, MEMBER)).resolves.toBeNull();
    m.writes = true;
    m.status = { connected: true, hasDmScopes: false, slackUserId: "USELF" };
    await expect(pullMemberDms(service, MEMBER)).resolves.toBeNull();
    m.status = { connected: false, hasDmScopes: false, slackUserId: null };
    await expect(pullMemberDms(service, MEMBER)).resolves.toBeNull();
    m.status = { connected: true, hasDmScopes: true, slackUserId: "USELF" };
    m.claimed = false;
    await expect(pullMemberDms(service, MEMBER)).resolves.toBeNull();
    expect(rpcCalls("chat_claim_slack_dm_pull")[0][1]).toEqual({ p_member: MEMBER, p_min_seconds: SLACK_DM_PULL_INTERVAL_SECONDS });
    m.claimed = true;
    m.token = null;
    await expect(pullMemberDms(service, MEMBER)).resolves.toBeNull();
    expect(m.list).not.toHaveBeenCalled();
  });

  it("revokes a connection Slack no longer honours, and stops on a missing scope or a rate limit", async () => {
    m.list.mockRejectedValue({ data: { error: "token_revoked" } });
    await pullMemberDms(service, MEMBER);
    expect(rpcCalls("slack_connection_revoke")).toHaveLength(1);

    m.rpc.mockClear();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    m.list.mockResolvedValue({ channels: [{ id: "D1", user: "UGALE" }, { id: "D6", user: "UOTHER" }] });
    m.history.mockRejectedValue({ data: { error: "missing_scope" } });
    await expect(pullMemberDms(service, MEMBER)).resolves.toEqual({ conversations: 0, messages: 0, incomplete: false, errors: [`member ${MEMBER}: stopped on missing_scope`] });
    expect(m.history).toHaveBeenCalledTimes(1); // the second DM was not tried
    expect(rpcCalls("slack_connection_revoke")).toHaveLength(0);
    warn.mockRestore();
  });

  it("logs one DM failing and goes on with the next", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    m.list.mockResolvedValue({ channels: [{ id: "D1", user: "UGALE" }, { id: "D6", user: "UOTHER" }] });
    m.history.mockRejectedValueOnce(new Error("boom")).mockResolvedValue({ messages: [{ ts: "1762170000.000100", user: "UOTHER", text: "hi" }], has_more: false });
    await expect(pullMemberDms(service, MEMBER)).resolves.toEqual({ conversations: 1, messages: 1, incomplete: false, errors: [expect.stringContaining("boom")] });
    expect(error).toHaveBeenCalled();
    error.mockRestore();
  });

  it("reads further pages of a long DM", async () => {
    m.history
      .mockResolvedValueOnce({ messages: [{ ts: "1762170000.000100", user: "UGALE", text: "a" }], has_more: true, response_metadata: { next_cursor: "c2" } })
      .mockResolvedValueOnce({ messages: [{ ts: "1762170000.000200", user: "UGALE", text: "b" }], has_more: false });
    await expect(pullMemberDms(service, MEMBER)).resolves.toEqual({ conversations: 1, messages: 2, incomplete: false, errors: [] });
    expect(m.history).toHaveBeenLastCalledWith(expect.objectContaining({ cursor: "c2" }));
  });
});

describe("what a pull keeps up with: replies, reactions, edits and deletions", () => {
  useFakeClock(() => Date.parse("2026-11-03T12:00:00Z"));
  const NOW_S = Math.floor(Date.parse("2026-11-03T12:00:00Z") / 1000);
  const ts = (secondsAgo: number, micro = "000100") => `${NOW_S - secondsAgo}.${micro}`;
  const stored = (message_ts: string, extra: Record<string, unknown> = {}) =>
    ({ channel_id: "D1", message_ts, user_id: "UGALE", text: "old text", message_type: "message", occurred_at: new Date(Number(message_ts.split(".")[0]) * 1000).toISOString(), channel_type: "im", raw_payload: {}, imported_at: "2026-11-03T00:00:00Z", ...extra }) as never;
  const ds = () => m.dataset as InstanceType<typeof InMemoryDataset>;
  beforeEach(() => {
    registerChat("D1", [MEMBER, GALE]);
  });

  it("stores every message and reply as a DM (so the activity rebuild keeps their text out)", async () => {
    const root = ts(3600);
    m.history.mockResolvedValue({ messages: [{ ts: root, user: "UGALE", text: "root", thread_ts: root, reply_count: 2 }], has_more: false });
    m.replies.mockResolvedValue({ messages: [{ ts: root, user: "UGALE", text: "root", thread_ts: root }, { ts: ts(3000), user: "USELF", text: "r1", thread_ts: root }, { ts: ts(2000), user: "UGALE", text: "r2", thread_ts: root }], has_more: false });
    await pullMemberDms(service, MEMBER);
    expect(ds().slackMessages.map((r) => r.channel_type)).toEqual(["im", "im", "im"]);
    expect(m.replies).toHaveBeenCalledWith(expect.objectContaining({ channel: "D1", ts: root }));
    expect(rpcCalls("project_slack_chat_message")).toHaveLength(3);
  });

  it("fetches a thread's replies only when Slack has more than the Hub", async () => {
    const root = ts(3600);
    ds().slackMessages.push(stored(root, { thread_ts: root }), stored(ts(3000), { thread_ts: root }));
    m.history.mockResolvedValue({ messages: [{ ts: root, user: "UGALE", text: "root", thread_ts: root, reply_count: 1 }], has_more: false });
    await pullMemberDms(service, MEMBER);
    expect(m.replies).not.toHaveBeenCalled();
    m.history.mockResolvedValue({ messages: [{ ts: root, user: "UGALE", text: "root", thread_ts: root, reply_count: 2 }], has_more: false });
    await pullMemberDms(service, MEMBER, { force: true, only: "D1" });
    expect(m.replies).toHaveBeenCalledTimes(1);
  });

  it("keeps reactions, and takes back one Slack no longer lists", async () => {
    const t = ts(3600);
    ds().slackMessages.push(stored(t));
    ds().slackReactions.push({ channel_id: "D1", message_ts: t, user_id: "USELF", reaction: "tada", occurred_at: "2026-11-03T10:30:00Z", deleted_at: null, raw_payload: {} } as never);
    m.history.mockResolvedValue({ messages: [{ ts: t, user: "UGALE", text: "hi", reactions: [{ name: "heart", users: ["UGALE", "USELF"], count: 2 }] }], has_more: false });
    await pullMemberDms(service, MEMBER);
    const live = ds().slackReactions.filter((r) => !r.deleted_at).map((r) => `${r.reaction}:${r.user_id}`).sort();
    expect(live).toEqual(["heart:UGALE", "heart:USELF"]);
    expect(ds().slackReactions.find((r) => r.reaction === "tada")?.deleted_at).toEqual(expect.any(String));
  });

  describe("files", () => {
    const file = (id: string) => ({ id, name: `${id}.png`, mimetype: "image/png", size: 100, url_private: `https://files.slack.test/${id}` });

    it("records the files on a message and copies them with the member's own token", async () => {
      m.history.mockResolvedValue({ messages: [{ ts: ts(3600), user: "UGALE", text: "look", subtype: "file_share", files: [file("F1"), file("F2")] }], has_more: false });
      await pullMemberDms(service, MEMBER);
      expect(ds().slackFiles.map((f) => f.file_id).sort()).toEqual(["F1", "F2"]);
      expect(m.ensureFile).toHaveBeenCalledTimes(2);
      expect(m.ensureFile).toHaveBeenCalledWith(service, "xoxp-test", { fileId: "F1", channelId: "D1", messageTs: ts(3600) });
    });

    it("leaves alone a file already copied or deleted, and copies no more than its budget", async () => {
      ds().slackFiles.push(
        { file_id: "FDONE", channel_id: "D1", message_ts: ts(3600), storage_path: "FDONE/x", deleted_at: null, raw_payload: {} } as never,
        { file_id: "FGONE", channel_id: "D1", message_ts: ts(3600), storage_path: null, deleted_at: "2026-11-03T00:00:00Z", raw_payload: {} } as never
      );
      const many = Array.from({ length: 14 }, (_, i) => file(`FM${i}`));
      m.history.mockResolvedValue({ messages: [{ ts: ts(3600), user: "UGALE", text: "many", files: [file("FDONE"), file("FGONE"), ...many] }], has_more: false });
      await pullMemberDms(service, MEMBER);
      expect(m.ensureFile).toHaveBeenCalledTimes(10);
      expect(m.ensureFile.mock.calls.map(([, , ref]) => ref.fileId)).not.toContain("FDONE");
      expect(m.ensureFile.mock.calls.map(([, , ref]) => ref.fileId)).not.toContain("FGONE");
      m.ensureFile.mockClear();
      await pullMemberDms(service, MEMBER, { force: true, only: "D1", lookbackDays: 7, fileCopies: Number.MAX_SAFE_INTEGER });
      expect(m.ensureFile.mock.calls.length).toBe(14); // every one still pending (the mock copies nothing)
    });

    it("sweeps every pending DM file, oldest first, even from a message the pull no longer re-reads, and only this member's DMs", async () => {
      const oldTs = ts(60 * 86400);
      const pending = (file_id: string, channel_id: string, message_ts: string, extra: Record<string, unknown> = {}) =>
        ({ file_id, channel_id, message_ts, storage_path: null, deleted_at: null, copy_error: null, raw_payload: {}, ...extra }) as never;
      ds().slackFiles.push(
        pending("FNEW", "D1", ts(3600)),
        pending("FOLD", "D1", oldTs),
        pending("FELSEWHERE", "C9", oldTs),
        pending("FSKIPPED", "D1", oldTs, { copy_error: "skipped: larger than 20 MB" }),
        pending("FRETRY", "D1", ts(7200), { copy_error: "download failed with HTTP 500" })
      );
      await pullMemberDms(service, MEMBER, { force: true, lookbackDays: 7, fileCopies: Number.MAX_SAFE_INTEGER });
      expect(m.ensureFile.mock.calls.map(([, token, ref]) => [token, ref.fileId])).toEqual([
        ["xoxp-test", "FOLD"],
        ["xoxp-test", "FRETRY"],
        ["xoxp-test", "FNEW"],
      ]);
    });

    it("stops copying when the time is up, and when opening chat has copied its few", async () => {
      for (let i = 0; i < 12; i++) ds().slackFiles.push({ file_id: `FP${i}`, channel_id: "D1", message_ts: ts(3600 + i), storage_path: null, deleted_at: null, copy_error: null, raw_payload: {} } as never);
      await pullMemberDms(service, MEMBER, { force: true, fileCopies: Number.MAX_SAFE_INTEGER, deadline: Date.parse("2026-11-03T11:59:00Z") });
      expect(m.ensureFile).not.toHaveBeenCalled();
      await pullMemberDms(service, MEMBER, { force: true });
      expect(m.ensureFile).toHaveBeenCalledTimes(10);
    });

    it("doesn't fail the pull when a file can't be copied (it is tried again when someone opens it)", async () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      m.ensureFile.mockResolvedValue({ ok: false, reason: "download failed with HTTP 403" });
      m.history.mockResolvedValue({ messages: [{ ts: ts(3600), user: "UGALE", text: "x", files: [file("F1")] }], has_more: false });
      await expect(pullMemberDms(service, MEMBER)).resolves.toMatchObject({ conversations: 1, errors: [] });
      expect(warn).toHaveBeenCalled();
      warn.mockRestore();
    });
  });

  it("updates an edited message", async () => {
    const t = ts(3600);
    ds().slackMessages.push(stored(t));
    m.history.mockResolvedValue({ messages: [{ ts: t, user: "UGALE", text: "new text", edited: { user: "UGALE", ts: String(NOW_S - 60) } }], has_more: false });
    await pullMemberDms(service, MEMBER);
    expect(ds().slackMessages.find((r) => r.message_ts === t)).toMatchObject({ text: "new text", edited_at: expect.any(String) });
  });

  it("re-reads a day back when opened and a week back for the nightly run, never earlier than the newest message", async () => {
    ds().chatMessages.push({ id: "msg_AAAAAAAAAAD1", channel_id: CHAT, slack_ts: ts(3600), created_at: "2026-11-03T11:00:00Z" } as never);
    await pullMemberDms(service, MEMBER);
    expect(m.history).toHaveBeenLastCalledWith(expect.objectContaining({ oldest: String(NOW_S - 86400) }));
    await pullMemberDms(service, MEMBER, { force: true, only: "D1", lookbackDays: 7 });
    expect(m.history).toHaveBeenLastCalledWith(expect.objectContaining({ oldest: String(NOW_S - 7 * 86400) }));
    // A newest message older than the lookback is the bound, as Slack wrote it.
    ds().chatMessages.push({ id: "msg_AAAAAAAAAAD2", channel_id: CHAT, slack_ts: "1762170000.000200", created_at: "2026-11-03T11:30:00Z" } as never);
    ds().chatMessages.splice(0, 1);
    await pullMemberDms(service, MEMBER, { force: true, only: "D1" });
    expect(m.history).toHaveBeenLastCalledWith(expect.objectContaining({ oldest: "1762170000.000200" }));
  });

  describe("deleted messages", () => {
    const seed = () => {
      ds().chatMessages.push({ id: "msg_AAAAAAAAAAD1", channel_id: CHAT, slack_ts: ts(600), created_at: "2026-11-03T11:50:00Z" } as never);
      ds().slackMessages.push(stored(ts(7200, "000100")), stored(ts(7000, "000200")));
    };

    it("marks a message in the window that Slack no longer returns as deleted, and updates the chat", async () => {
      seed();
      m.history.mockResolvedValue({ messages: [{ ts: ts(7200, "000100"), user: "UGALE", text: "still here" }], has_more: false });
      await pullMemberDms(service, MEMBER);
      expect(ds().slackMessages.find((r) => r.message_ts === ts(7000, "000200"))?.deleted_at).toEqual(expect.any(String));
      expect(ds().slackMessages.find((r) => r.message_ts === ts(7200, "000100"))?.deleted_at ?? null).toBeNull();
      expect(rpcCalls("project_slack_chat_message").map(([, a]) => a.p_message_ts)).toContain(ts(7000, "000200"));
    });

    it("judges nothing when the window wasn't fetched completely", async () => {
      seed();
      m.history.mockResolvedValue({ messages: [], has_more: true, response_metadata: { next_cursor: "more" } });
      await pullMemberDms(service, MEMBER);
      expect(ds().slackMessages.filter((r) => r.deleted_at)).toHaveLength(0);
    });

    it("believes a sudden mass disappearance no more than the import does", async () => {
      ds().chatMessages.push({ id: "msg_AAAAAAAAAAD1", channel_id: CHAT, slack_ts: ts(600), created_at: "2026-11-03T11:50:00Z" } as never);
      for (let i = 0; i < 12; i++) ds().slackMessages.push(stored(ts(7200 - i, "000100")));
      m.history.mockResolvedValue({ messages: [], has_more: false });
      await pullMemberDms(service, MEMBER);
      expect(ds().slackMessages.filter((r) => r.deleted_at)).toHaveLength(0);
    });
  });
});

describe("waiting out Slack's rate limit", () => {
  const fake = useFakeClock(() => Date.parse("2026-11-03T12:00:00Z"));
  const limited = (retryAfter = 30) => Object.assign(new Error("rate limited"), { code: "slack_webapi_rate_limited_error", retryAfter });

  it("waits Retry-After and tries again, as many times as the time allows", async () => {
    m.list.mockRejectedValueOnce(limited()).mockRejectedValueOnce(limited(20)).mockResolvedValue({ channels: [{ id: "D1" }] });
    const client = waitOutRateLimits({ conversations: { list: m.list } } as never, fake.clock.now() + 300_000);
    await expect(client.conversations.list({ types: "im" })).resolves.toEqual({ channels: [{ id: "D1" }] });
    expect(m.list).toHaveBeenCalledTimes(3);
    expect(fake.clock.slept).toBe(50_000);
  });

  it("gives up with the rate-limit error when waiting would pass the deadline, without sleeping", async () => {
    m.list.mockRejectedValue(limited(30));
    const client = waitOutRateLimits({ conversations: { list: m.list } } as never, fake.clock.now() + 20_000);
    await expect(client.conversations.list({})).rejects.toMatchObject({ code: "slack_webapi_rate_limited_error" });
    expect(fake.clock.slept).toBe(0);
  });

  it("passes any other error straight through", async () => {
    m.list.mockRejectedValue(new Error("boom"));
    const client = waitOutRateLimits({ conversations: { list: m.list } } as never, undefined);
    await expect(client.conversations.list({})).rejects.toThrow("boom");
    expect(m.list).toHaveBeenCalledTimes(1);
  });

  it("ends the member incomplete, with no error, when the nightly pull is rate limited out of time", async () => {
    m.list.mockRejectedValue(limited(30));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await expect(pullMemberDms(service, MEMBER, { force: true, patient: true, deadline: fake.clock.now() + 10_000 })).resolves.toEqual({ conversations: 0, messages: 0, incomplete: true, errors: [] });
    warn.mockRestore();
  });

  it("still reports a rate limit as an error when opening chat (it never waits there)", async () => {
    m.list.mockRejectedValue(limited(30));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await expect(pullMemberDms(service, MEMBER)).resolves.toMatchObject({ incomplete: false, errors: [`member ${MEMBER}: stopped on a rate limit`] });
    warn.mockRestore();
  });
});

describe("how much a pull reads", () => {
  const fake = useFakeClock(() => Date.parse("2026-11-03T12:00:00Z"));
  const ds = () => m.dataset as InstanceType<typeof InMemoryDataset>;
  const hi = { messages: [{ ts: "1762170000.000100", user: "UGALE", text: "hi" }], has_more: false };
  const dms = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `DX${i}`, user: "UGALE" }));
  const historyCalls = () => m.history.mock.calls.map(([a]) => a.channel as string);

  it("remembers an empty DM without creating a chat conversation, and does not ask Slack about it again on opening chat", async () => {
    await expect(pullMemberDms(service, MEMBER)).resolves.toEqual({ conversations: 0, messages: 0, incomplete: false, errors: [] });
    expect(ds().chatChannels).toEqual([]);
    expect(rpcCalls("project_slack_dm")).toHaveLength(0);
    expect(ds().slackChannels[0]).toMatchObject({ channel_id: "D1", last_pulled_at: expect.any(String) });
    fake.clock.advance(60 * 60 * 1000);
    m.history.mockClear();
    await pullMemberDms(service, MEMBER);
    expect(m.history).not.toHaveBeenCalled();
    fake.clock.advance(6 * 60 * 60 * 1000);
    // The nightly run reads it anyway (it might have had a message since).
    m.history.mockResolvedValue(hi);
    await expect(pullMemberDms(service, MEMBER, { force: true, patient: true })).resolves.toMatchObject({ conversations: 1, messages: 1 });
    expect(ds().chatChannels).toHaveLength(1);
  });

  it("does not read a conversation someone read a moment ago, but still puts this member in it", async () => {
    m.history.mockResolvedValue(hi);
    ds().slackChannels.push({ channel_id: "D1", is_im: true, last_pulled_at: new Date(fake.clock.now() - 60_000).toISOString() } as never);
    registerChat("D1", [GALE]);
    await pullMemberDms(service, MEMBER);
    expect(m.history).not.toHaveBeenCalled();
    expect(rpcCalls("project_slack_dm")[0][1].p_members).toEqual({ USELF: MEMBER, UGALE: GALE });
    fake.clock.advance(11 * 60 * 1000);
    await pullMemberDms(service, MEMBER);
    expect(m.history).not.toHaveBeenCalled(); // joined now and read recently enough
  });

  it("reads again once the freshness window is over", async () => {
    m.history.mockResolvedValue(hi);
    await pullMemberDms(service, MEMBER);
    ds().chatChannels[0].last_message_at = new Date(fake.clock.now()).toISOString();
    m.history.mockClear();
    fake.clock.advance(11 * 60 * 1000);
    await pullMemberDms(service, MEMBER);
    expect(historyCalls()).toEqual(["D1"]);
  });

  it("opens only so many never-read conversations at a time, and carries on with the rest next time", async () => {
    m.list.mockResolvedValue({ channels: dms(25) });
    m.history.mockResolvedValue(hi);
    await pullMemberDms(service, MEMBER);
    expect(m.history).toHaveBeenCalledTimes(20);
    m.history.mockClear();
    fake.clock.advance(11 * 60 * 1000);
    await pullMemberDms(service, MEMBER);
    expect(historyCalls().filter((c) => ["DX20", "DX21", "DX22", "DX23", "DX24"].includes(c))).toHaveLength(5);
  });

  it("on opening chat skips a conversation with no activity for a month; the nightly run reads it once a week", async () => {
    m.history.mockResolvedValue(hi);
    await pullMemberDms(service, MEMBER);
    ds().chatChannels[0].last_message_at = "2026-09-01T00:00:00Z";
    m.history.mockClear();
    fake.clock.advance(24 * 60 * 60 * 1000);
    await pullMemberDms(service, MEMBER);
    expect(m.history).not.toHaveBeenCalled();
    // The nightly run read it a day ago, so it is not read again yet; a week later it is.
    await pullMemberDms(service, MEMBER, { force: true, patient: true });
    expect(m.history).not.toHaveBeenCalled();
    fake.clock.advance(7 * 24 * 60 * 60 * 1000);
    await pullMemberDms(service, MEMBER, { force: true, patient: true });
    expect(historyCalls()).toEqual(["D1"]);
  });

  it("nightly, reads a conversation with recent messages every time, and a dormant one only once a week", async () => {
    m.list.mockResolvedValue({ channels: [{ id: "DA", user: "UGALE" }, { id: "DB", user: "UGALE" }] });
    m.history.mockResolvedValue(hi);
    registerChat("DA", [MEMBER]);
    registerChat("DB", [MEMBER]);
    const set = (id: string, at: string, pulled: string) => {
      ds().chatChannels.find((c) => c.slack_channel_id === id)!.last_message_at = at;
      ds().slackChannels.push({ channel_id: id, is_im: true, last_pulled_at: pulled } as never);
    };
    // DA had a message 3 days ago, DB none for two months; both were read 2 days ago (past the 6 hour freshness window).
    set("DA", "2026-10-31T00:00:00Z", "2026-11-01T12:00:00Z");
    set("DB", "2026-09-01T00:00:00Z", "2026-11-01T12:00:00Z");
    await pullMemberDms(service, MEMBER, { force: true, patient: true });
    expect(historyCalls()).toEqual(["DA"]);

    // A week after DB was last read, it is read again.
    m.history.mockClear();
    ds().slackChannels.find((c) => c.channel_id === "DB")!.last_pulled_at = "2026-10-26T12:00:00Z";
    await pullMemberDms(service, MEMBER, { force: true, patient: true });
    expect(historyCalls()).toContain("DB");
  });

  it("reads the most recently active conversations first", async () => {
    m.list.mockResolvedValue({ channels: [{ id: "DA", user: "UGALE" }, { id: "DB", user: "UGALE" }] });
    m.history.mockResolvedValue(hi);
    registerChat("DA", [MEMBER]);
    registerChat("DB", [MEMBER]);
    ds().chatChannels.find((c) => c.slack_channel_id === "DA")!.last_message_at = "2026-11-01T00:00:00Z";
    ds().chatChannels.find((c) => c.slack_channel_id === "DB")!.last_message_at = "2026-11-02T00:00:00Z";
    await pullMemberDms(service, MEMBER);
    expect(historyCalls()).toEqual(["DB", "DA"]);
  });

  it("with `only`, reads just that conversation even if it was read a moment ago", async () => {
    m.list.mockResolvedValue({ channels: dms(3) });
    m.history.mockResolvedValue(hi);
    ds().slackChannels.push({ channel_id: "DX1", is_im: true, last_pulled_at: new Date(fake.clock.now()).toISOString() } as never);
    await pullMemberDms(service, MEMBER, { force: true, only: "DX1" });
    expect(historyCalls()).toEqual(["DX1"]);
  });

  it("says it is incomplete when the time runs out before every conversation was read", async () => {
    m.list.mockResolvedValue({ channels: dms(3) });
    m.history.mockImplementation(async () => {
      fake.clock.advance(30_000);
      return hi;
    });
    const result = await pullMemberDms(service, MEMBER, { force: true, patient: true, deadline: fake.clock.now() + 45_000 });
    expect(result).toMatchObject({ conversations: 2, incomplete: true });
  });
});

describe("openSlackDm", () => {
  useFakeClock(() => Date.parse("2026-11-03T12:00:00Z"));

  it("opens the member's DM with the other person using the member's own token, and brings it into the chat", async () => {
    m.history.mockResolvedValue({ messages: [{ ts: "1762170000.000100", user: "UGALE", text: "hi" }], has_more: false });
    await expect(openSlackDm(service, MEMBER, GALE)).resolves.toEqual({ ok: true, channelId: CHAT });
    expect(m.open).toHaveBeenCalledWith({ users: "UGALE", return_im: true });
    expect(rpcCalls("project_slack_dm")[0][1]).toEqual({ p_channel_id: "D1", p_members: { USELF: MEMBER, UGALE: GALE } });
    expect((m.dataset as InMemoryDataset).slackMessages).toHaveLength(1);
    // Opening a DM isn't throttled, and counts as the member having pulled (a Slack DM is in the chat of members who have).
    expect(rpcCalls("chat_claim_slack_dm_pull").map(([, args]) => args.p_min_seconds)).toEqual([0]);
    expect(m.rpc.mock.calls.findIndex(([name]) => name === "chat_claim_slack_dm_pull")).toBeLessThan(m.rpc.mock.calls.findIndex(([name]) => name === "project_slack_dm"));
  });

  it("does nothing off production, without the DM scopes or a token, or for a person with no known Slack id", async () => {
    m.writes = false;
    await expect(openSlackDm(service, MEMBER, GALE)).resolves.toEqual({ ok: false, reason: "not_production" });
    m.writes = true;
    m.status = { connected: true, hasDmScopes: false, slackUserId: "USELF" };
    await expect(openSlackDm(service, MEMBER, GALE)).resolves.toEqual({ ok: false, reason: "not_connected" });
    m.status = { connected: true, hasDmScopes: true, slackUserId: "USELF" };
    m.token = null;
    await expect(openSlackDm(service, MEMBER, GALE)).resolves.toEqual({ ok: false, reason: "not_connected" });
    m.token = { token: "xoxp-test", slackUserId: "USELF" };
    await expect(openSlackDm(service, MEMBER, "mbr_AAAAAAAAAAH1")).resolves.toEqual({ ok: false, reason: "unknown_person" });
    expect(m.open).not.toHaveBeenCalled();
  });

  it("revokes a connection Slack no longer honours, and reports Slack refusing or failing", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    m.open.mockRejectedValueOnce({ data: { error: "token_revoked" } });
    await expect(openSlackDm(service, MEMBER, GALE)).resolves.toEqual({ ok: false, reason: "not_connected" });
    expect(rpcCalls("slack_connection_revoke")).toHaveLength(1);
    m.open.mockRejectedValueOnce(new Error("boom"));
    await expect(openSlackDm(service, MEMBER, GALE)).resolves.toEqual({ ok: false, reason: "slack_refused" });
    m.open.mockResolvedValueOnce({ ok: true, channel: {} });
    await expect(openSlackDm(service, MEMBER, GALE)).resolves.toEqual({ ok: false, reason: "slack_refused" });
    m.rpc.mockImplementation(async (name: string) => (name === "project_slack_dm" ? { data: { channel: null }, error: null } : { data: true, error: null }));
    await expect(openSlackDm(service, MEMBER, GALE)).resolves.toEqual({ ok: false, reason: "slack_refused" });
    error.mockRestore();
  });
});

describe("pullDmsForCoveredMembers", () => {
  const fake = useFakeClock(() => Date.parse("2026-11-03T12:00:00Z"));
  const DM_SCOPES = ["im:read", "im:history", "im:write", "mpim:history", "files:read"];
  const OTHER = "mbr_AAAAAAAAAAH1";
  const later = () => Date.parse("2026-11-03T12:00:00Z") + 60_000;
  const connection = (member_id: string, scopes: string[], revoked_at: string | null = null) =>
    ({ member_id, slack_user_id: `U_${member_id}`, team_id: null, scopes, connected_at: "2026-11-01T00:00:00Z", revoked_at, expires_at: null, read_pulled_at: null, dms_completed_at: null, dms_pulled_at: null, access_secret_id: null, refresh_secret_id: null }) as never;

  beforeEach(() => {
    m.dataset = new InMemoryDataset({
      slackConnections: [connection(MEMBER, DM_SCOPES), connection(GALE, DM_SCOPES), connection(OTHER, DM_SCOPES.slice(1)), connection("mbr_AAAAAAAAAAJ1", DM_SCOPES, "2026-11-02T00:00:00Z")],
    });
  });

  it("pulls, ignoring the interval, the DMs of members with a working connection and the DM scopes", async () => {
    m.list.mockResolvedValue({ channels: [{ id: "D1", user: "UX" }] });
    m.history.mockResolvedValue({ messages: [{ ts: "1762170000.000100", user: "UX", text: "hi" }], has_more: false });
    const result = await pullDmsForCoveredMembers(service, { deadline: later() });
    // The member without every scope and the revoked connection are left out; the other two are pulled (each with a token mock).
    // Both pull the same Slack channel, so its one message is stored once.
    expect(result).toEqual({ members: 2, conversations: 2, messages: 1, deferred: 0, done: 0, incomplete: 0, stale: 0, skipped: {}, errors: [] });
    expect(rpcCalls("chat_claim_slack_dm_pull").map(([, args]) => args.p_min_seconds)).toEqual([0, 0]);
  });

  it("takes the member whose DMs were pulled longest ago first", async () => {
    const connections = (m.dataset as InMemoryDataset).slackConnections;
    connections.find((c) => c.member_id === MEMBER)!.dms_pulled_at = "2026-11-03T00:00:00Z";
    connections.find((c) => c.member_id === GALE)!.dms_pulled_at = "2026-11-01T00:00:00Z";
    await pullDmsForCoveredMembers(service, { deadline: later() });
    expect(rpcCalls("chat_claim_slack_dm_pull").map(([, args]) => args.p_member)).toEqual([GALE, MEMBER]);
  });

  it("remembers a member whose pull finished, and does not list their conversations again within the window", async () => {
    await pullDmsForCoveredMembers(service, { deadline: later() });
    const connections = (m.dataset as InMemoryDataset).slackConnections;
    expect(connections.filter((c) => c.dms_completed_at).map((c) => c.member_id).sort()).toEqual([GALE, MEMBER].sort());

    m.list.mockClear();
    fake.clock.advance(60 * 60 * 1000);
    const again = await pullDmsForCoveredMembers(service, { deadline: fake.clock.now() + 200_000 });
    expect(again).toMatchObject({ members: 2, done: 2, deferred: 0, incomplete: 0 });
    expect(m.list).not.toHaveBeenCalled();

    // After the freshness window they are pulled again (the nightly run, a day later, always is).
    fake.clock.advance(6 * 60 * 60 * 1000);
    const later6 = await pullDmsForCoveredMembers(service, { deadline: fake.clock.now() + 200_000 });
    expect(later6).toMatchObject({ done: 0 });
    expect(m.list).toHaveBeenCalled();
  });

  it("does not mark a member who was cut short, or whose pull had errors", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    m.list.mockRejectedValue(Object.assign(new Error("rate limited"), { code: "slack_webapi_rate_limited_error", retryAfter: 600 }));
    const result = await pullDmsForCoveredMembers(service, { deadline: fake.clock.now() + 100_000 });
    expect(result.incomplete).toBe(2);
    expect((m.dataset as InMemoryDataset).slackConnections.some((c) => c.dms_completed_at)).toBe(false);

    m.list.mockReset().mockRejectedValue({ data: { error: "missing_scope" } });
    await pullDmsForCoveredMembers(service, { deadline: fake.clock.now() + 100_000 });
    expect((m.dataset as InMemoryDataset).slackConnections.some((c) => c.dms_completed_at)).toBe(false);
    warn.mockRestore();
  });

  it("counts as stale the covered members not read completely for three days, not those read within it", async () => {
    const connections = (m.dataset as InstanceType<typeof InMemoryDataset>).slackConnections;
    m.list.mockRejectedValue(Object.assign(new Error("rate limited"), { code: "slack_webapi_rate_limited_error", retryAfter: 600 }));
    vi.spyOn(console, "warn").mockImplementation(() => {});
    connections.find((c) => c.member_id === MEMBER)!.dms_completed_at = "2026-11-02T12:00:00Z";
    connections.find((c) => c.member_id === GALE)!.dms_completed_at = "2026-10-30T12:00:00Z";
    const result = await pullDmsForCoveredMembers(service, { deadline: fake.clock.now() + 100_000 });
    expect(result).toMatchObject({ members: 2, stale: 1 });
  });

  it("stops starting members when the time is up, and says how many are left", async () => {
    const result = await pullDmsForCoveredMembers(service, { deadline: Date.parse("2026-11-03T11:59:00Z") });
    expect(result).toEqual({ members: 2, conversations: 0, messages: 0, deferred: 2, done: 0, incomplete: 0, stale: 2, skipped: {}, errors: [] });
    expect(m.list).not.toHaveBeenCalled();
  });

  it("gives each member a fair share of the time, so a slow first member does not starve the second", async () => {
    m.list.mockResolvedValue({ channels: ["D1", "D2", "D3"].map((id) => ({ id, user: "UX" })) });
    m.history.mockImplementation(async () => {
      fake.clock.advance(40_000);
      return { messages: [{ ts: "1762170000.000100", user: "UX", text: "hi" }], has_more: false };
    });
    const result = await pullDmsForCoveredMembers(service, { deadline: fake.clock.now() + 200_000 });
    // The first member's 100 s share ends after three conversations (40 s each, started while time is left); the second is still started.
    expect(result).toMatchObject({ members: 2, deferred: 0 });
    expect(m.history.mock.calls.length).toBeGreaterThanOrEqual(3);
  });

  it("gives every member at least a minute, even when the fair share is smaller (a rate limit asks 30 s at a time)", async () => {
    const limited = Object.assign(new Error("rate limited"), { code: "slack_webapi_rate_limited_error", retryAfter: 55 });
    // 100 s of run for two members: a fair share of 50 s cannot wait out a 55 s limit; the minute's floor lets the first wait and carry on.
    m.list.mockRejectedValueOnce(limited).mockResolvedValue({ channels: [] });
    const result = await pullDmsForCoveredMembers(service, { deadline: fake.clock.now() + 100_000 });
    expect(result.incomplete).toBe(0);
    expect(m.list.mock.calls.filter(([a]) => a.types === "im").length).toBeGreaterThanOrEqual(2);
  });

  it("reports what went wrong for a member and goes on with the next", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    m.list.mockRejectedValueOnce({ data: { error: "missing_scope" } }).mockResolvedValue({ channels: [] });
    const result = await pullDmsForCoveredMembers(service, { deadline: later() });
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toMatch(/stopped on missing_scope/);
    expect(m.list.mock.calls.filter(([a]) => a.types === "im")).toHaveLength(2);
    warn.mockRestore();
  });

  it("counts, per reason and without naming anyone, the members it skipped (and stays stale)", async () => {
    m.status = { connected: false, hasDmScopes: false, slackUserId: null };
    await expect(pullDmsForCoveredMembers(service, { deadline: later() })).resolves.toMatchObject({ members: 2, stale: 2, skipped: { no_connection: 2 } });
    m.status = { connected: true, hasDmScopes: true, slackUserId: "USELF" };
    m.claimed = false;
    await expect(pullDmsForCoveredMembers(service, { deadline: later() })).resolves.toMatchObject({ stale: 2, skipped: { claim_refused: 2 } });
    m.claimed = true;
    m.token = null;
    const result = await pullDmsForCoveredMembers(service, { deadline: later() });
    expect(result).toMatchObject({ stale: 2, skipped: { no_token: 2 } });
    expect((m.dataset as InMemoryDataset).slackConnections.some((c) => c.dms_completed_at)).toBe(false);
  });

  it("does not count a night with no skips, or a run off production", async () => {
    await expect(pullDmsForCoveredMembers(service, { deadline: later() })).resolves.toMatchObject({ skipped: {} });
    m.writes = false;
    await expect(pullDmsForCoveredMembers(service, { deadline: later() })).resolves.toMatchObject({ skipped: {} });
  });

  it("is not stopped by a member's pull throwing", async () => {
    m.rpc.mockImplementationOnce(async () => {
      throw new Error("db down");
    });
    const result = await pullDmsForCoveredMembers(service, { deadline: later() });
    expect(result.errors).toEqual([expect.stringContaining("db down")]);
    expect(m.list.mock.calls.filter(([a]) => a.types === "im")).toHaveLength(1);
  });
});
