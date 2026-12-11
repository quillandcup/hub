import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { InMemoryDataset } from "@/lib/data/in-memory";
import { createInMemoryRepos } from "@/lib/data/repos";
import { mergeFate } from "@/lib/member-merge-coverage";

// A merge moves the duplicate's Slack account links and the profile fields it set to the kept member
// instead of deleting them with the duplicate (both cascade on delete).

const state = vi.hoisted(() => ({ repos: null as unknown, serviceRepos: null as unknown }));
vi.mock("@/lib/data/server", () => ({ getServiceRepos: () => state.serviceRepos }));
vi.mock("@/lib/supabase/api-auth", () => ({ requireApiPermission: async () => ({ user: { id: "admin" }, supabase: {} }) }));
vi.mock("@/lib/data/repos", async () => ({
  ...(await vi.importActual<typeof import("@/lib/data/repos")>("@/lib/data/repos")),
  createRepos: () => state.repos,
}));

import { POST } from "@/app/api/admin/members/merge/route";

const KEEP = "mbr_AAAAAAAAAAA1";
const DUP = "mbr_AAAAAAAAAAA2";
const OTHER = "mbr_AAAAAAAAAAA3";

const override = (memberId: string, extra: Record<string, unknown> = {}) => ({
  member_id: memberId,
  bio: null,
  instagram_url: null,
  facebook_url: null,
  twitter_url: null,
  photo_path: null,
  bio_visibility: "community",
  photo_visibility: "community",
  instagram_visibility: "community",
  facebook_visibility: "community",
  twitter_visibility: "community",
  updated_by: null,
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
  ...extra,
});

let dataset: InMemoryDataset;

beforeEach(() => {
  dataset = new InMemoryDataset({
    members: [
      { id: KEEP, name: "Ada Example", email: "ada@example.com" },
      { id: DUP, name: "Ada E", email: "ada.old@example.com", status: "lead" },
      { id: OTHER, name: "Other Member", email: "other@example.com" },
    ],
  } as never);
  // chat_slack_authors is granted to the service role only: the signed-in admin's client is refused.
  const repos = createInMemoryRepos(dataset);
  state.serviceRepos = repos;
  state.repos = {
    ...repos,
    chat: {
      moveSlackAuthors: async () => {
        throw { message: "permission denied for table chat_slack_authors" };
      },
    },
  };
});

const merge = () =>
  POST(new NextRequest("http://localhost/api/admin/members/merge", { method: "POST", body: JSON.stringify({ primaryId: KEEP, secondaryId: DUP }) }));

describe("POST /api/admin/members/merge moves Slack links and profile overrides", () => {
  it("repoints the duplicate's Slack users to the kept member and leaves other members' alone", async () => {
    dataset.chatSlackAuthors = [
      { slack_user_id: "U_TEST_1", member_id: DUP },
      { slack_user_id: "U_TEST_2", member_id: DUP },
      { slack_user_id: "U_TEST_3", member_id: KEEP },
      { slack_user_id: "U_TEST_4", member_id: OTHER },
    ] as never;
    expect((await merge()).status).toBe(200);
    expect(dataset.chatSlackAuthors.map((a) => [a.slack_user_id, a.member_id])).toEqual([
      ["U_TEST_1", KEEP],
      ["U_TEST_2", KEEP],
      ["U_TEST_3", KEEP],
      ["U_TEST_4", OTHER],
    ]);
    expect(mergeFate("chat_slack_authors")).toBe("moved");
  });

  it("gives the kept member the duplicate's override when it has none, visibility included, but not the photo file", async () => {
    dataset.memberProfileOverrides = [override(DUP, { bio: "Dup bio", bio_visibility: "private", photo_path: `${DUP}/p.webp` }), override(OTHER, { bio: "Other bio" })] as never;
    expect((await merge()).status).toBe(200);
    const kept = dataset.memberProfileOverrides.find((p) => p.member_id === KEEP);
    expect(kept).toMatchObject({ bio: "Dup bio", bio_visibility: "private", photo_path: null });
    expect(dataset.memberProfileOverrides.find((p) => p.member_id === OTHER)).toMatchObject({ bio: "Other bio" });
    expect(mergeFate("member_profile_overrides")).toBe("moved");
  });

  it("fills only the kept member's empty fields, each with its visibility, and never overwrites a value", async () => {
    dataset.memberProfileOverrides = [
      override(KEEP, { bio: "Kept bio", bio_visibility: "public", twitter_url: "https://x.example/ada", twitter_visibility: "private" }),
      override(DUP, {
        bio: "Dup bio",
        bio_visibility: "private",
        twitter_url: "https://x.example/dup",
        twitter_visibility: "public",
        instagram_url: "https://instagram.example/dup",
        instagram_visibility: "private",
        photo_path: `${DUP}/p.webp`,
      }),
    ] as never;
    expect((await merge()).status).toBe(200);
    // The in-memory twin does not cascade the member delete, so look at the kept member's row only.
    expect(dataset.memberProfileOverrides.find((p) => p.member_id === KEEP)).toMatchObject({
      member_id: KEEP,
      bio: "Kept bio",
      bio_visibility: "public",
      twitter_url: "https://x.example/ada",
      twitter_visibility: "private",
      instagram_url: "https://instagram.example/dup",
      instagram_visibility: "private",
      photo_path: null,
      facebook_url: null,
      facebook_visibility: "community",
    });
  });
});
