import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Repos } from "@/lib/data/repos";

const slackAddresses = vi.hoisted(() => vi.fn());
const emailAddresses = vi.hoisted(() => vi.fn());
vi.mock("@/lib/channels/index", () => ({
  CHANNEL_ADAPTERS: {
    slack: { id: "slack", resolveAddresses: slackAddresses },
    email: { id: "email", resolveAddresses: emailAddresses },
  },
}));

const { unreachableChannels } = await import("@/lib/channels/reach");

const repos = {} as Repos;

beforeEach(() => {
  slackAddresses.mockReset();
  emailAddresses.mockReset();
});

describe("unreachableChannels", () => {
  it("is empty when every channel has an address for the member", async () => {
    slackAddresses.mockResolvedValue(new Map([["member-1", "U1"]]));
    emailAddresses.mockResolvedValue(new Map([["member-1", "member1@example.com"]]));
    expect(await unreachableChannels(repos, "member-1")).toEqual([]);
  });

  it("names Slack when the member has no matched Slack account", async () => {
    slackAddresses.mockResolvedValue(new Map());
    emailAddresses.mockResolvedValue(new Map([["member-1", "member1@example.com"]]));
    expect(await unreachableChannels(repos, "member-1")).toEqual(["slack"]);
  });

  it("names email when the member has no address, and both when neither resolves", async () => {
    slackAddresses.mockResolvedValue(new Map());
    emailAddresses.mockResolvedValue(new Map());
    expect(await unreachableChannels(repos, "member-1")).toEqual(["slack", "email"]);
  });

  it("ignores another member's address", async () => {
    slackAddresses.mockResolvedValue(new Map([["member-2", "U2"]]));
    emailAddresses.mockResolvedValue(new Map([["member-1", "member1@example.com"]]));
    expect(await unreachableChannels(repos, "member-1")).toEqual(["slack"]);
  });

  it("does not call a channel unreachable when its lookup fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    slackAddresses.mockRejectedValue(new Error("slack down"));
    emailAddresses.mockResolvedValue(new Map());
    expect(await unreachableChannels(repos, "member-1")).toEqual(["email"]);
  });
});
