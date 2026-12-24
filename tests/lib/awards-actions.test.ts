import { describe, it, expect, vi, beforeEach } from "vitest";
import { InMemoryDataset } from "@/lib/data/in-memory";
import { createInMemoryRepos, type Repos } from "@/lib/data/repos";

// The actions scope their reads to effectiveIdentity.memberId and rely on RLS for writes. These tests run
// them over the in-memory awards repository and cover the soft delete: a member's delete sets deleted_at
// (the row stays until they ask us to remove it, /privacy) and every read and edit skips a deleted award.

const mocks = vi.hoisted(() => ({ repos: undefined as unknown as Repos }));

vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn().mockResolvedValue({}),
}));

vi.mock("@/lib/data/repos", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/data/repos")>()),
  createRepos: () => mocks.repos,
}));

vi.mock("@/lib/auth", () => ({
  getCurrentUser: vi.fn().mockResolvedValue({ id: "auth-user-1", email: "m1@example.test" }),
}));

vi.mock("@/lib/sudo", () => ({
  getEffectiveIdentity: vi.fn(),
}));

vi.mock("next/cache", () => ({
  revalidatePath: vi.fn(),
}));

vi.mock("@/lib/slack", () => ({
  celebrateNewAward: vi.fn().mockResolvedValue(undefined),
}));

import { addAward, deleteAward, getMyAwards, setAwardVisibility, updateAward, type AwardInput } from "@/app/(member)/awards/actions";
import { getCurrentUser } from "@/lib/auth";
import { getEffectiveIdentity } from "@/lib/sudo";
import { celebrateNewAward } from "@/lib/slack";
import { revalidatePath } from "next/cache";

const MEMBER = "mbr_AAAAAAAAAAA1";
const IDENTITY = { memberId: MEMBER, memberName: "Member One", memberEmail: "m1@example.com", isSudo: false };

const VALID_INPUT: AwardInput = { awardName: "Best Poem", workTitle: "A Poem", awardDate: "2026-03-15" };

let data: InMemoryDataset;
const award = (id: string, fields: Partial<InMemoryDataset["awards"][number]> = {}) => ({
  id,
  member_id: MEMBER,
  award_name: "Best Poem",
  category: null,
  work_title: "A Poem",
  book_id: null,
  project_id: null,
  award_date: "2026-03-15",
  url: null,
  notes: null,
  visibility: "public",
  created_at: "2026-03-15T00:00:00Z",
  deleted_at: null,
  ...fields,
});

beforeEach(() => {
  vi.clearAllMocks();
  data = new InMemoryDataset({ members: [{ id: MEMBER, name: "Member One" }] });
  mocks.repos = createInMemoryRepos(data);
  vi.mocked(getEffectiveIdentity).mockResolvedValue(IDENTITY);
});

describe("getMyAwards", () => {
  it("lists only the member's live awards", async () => {
    data.awards = [award("award-1"), award("award-2", { deleted_at: "2026-04-01T00:00:00Z" }), award("award-3", { member_id: "mbr_AAAAAAAAAAA2" })];

    expect(await getMyAwards()).toEqual([expect.objectContaining({ id: "award-1", awardName: "Best Poem", workTitle: "A Poem" })]);
  });

  it("lists nothing without a member", async () => {
    vi.mocked(getEffectiveIdentity).mockResolvedValue(null);
    expect(await getMyAwards()).toEqual([]);
  });
});

describe("addAward", () => {
  it("saves the trimmed fields, tells staff and refreshes the pages", async () => {
    expect(await addAward({ ...VALID_INPUT, awardName: "  Best Poem  ", category: " Poetry ", url: "https://example.com/win" })).toEqual({ success: true });

    expect(data.awards).toEqual([expect.objectContaining({ member_id: MEMBER, award_name: "Best Poem", category: "Poetry", url: "https://example.com/win", notes: null })]);
    expect(celebrateNewAward).toHaveBeenCalledWith(expect.objectContaining({ awardName: "Best Poem", memberId: MEMBER }));
    expect(revalidatePath).toHaveBeenCalledWith("/awards");
  });

  it("surfaces a database error without telling staff", async () => {
    mocks.repos.awards.add = vi.fn().mockRejectedValue(new Error("boom"));

    expect(await addAward(VALID_INPUT)).toEqual({ error: "boom" });
    expect(celebrateNewAward).not.toHaveBeenCalled();
  });

  it("refuses a visitor who is not signed in", async () => {
    vi.mocked(getCurrentUser).mockResolvedValueOnce(null);
    expect(await addAward(VALID_INPUT)).toEqual({ error: "Not authenticated" });
  });
});

describe("updateAward", () => {
  it("replaces the fields of a live award", async () => {
    data.awards = [award("award-1")];

    expect(await updateAward("award-1", { ...VALID_INPUT, awardName: "Better Poem" })).toEqual({ success: true });
    expect(data.awards[0].award_name).toBe("Better Poem");
  });

  it("won't edit an award that was deleted", async () => {
    data.awards = [award("award-1", { deleted_at: "2026-04-01T00:00:00Z" })];

    expect(await updateAward("award-1", VALID_INPUT)).toEqual({ error: "Award not found" });
  });

  it("surfaces a database error", async () => {
    mocks.repos.awards.update = vi.fn().mockRejectedValue(new Error("boom"));
    expect(await updateAward("award-1", VALID_INPUT)).toEqual({ error: "boom" });
  });
});

describe("who can see an award", () => {
  it("starts a new award public when no level is given, and keeps the level the member chose", async () => {
    await addAward(VALID_INPUT);
    await addAward({ ...VALID_INPUT, awardName: "Quiet", visibility: "private" });

    expect(data.awards.map((a) => [a.award_name, a.visibility])).toEqual([["Best Poem", "public"], ["Quiet", "private"]]);
  });

  it("refuses a level that is not private, community or public", async () => {
    expect(await addAward({ ...VALID_INPUT, visibility: "everyone" as never })).toEqual({ error: "That choice is not available." });
    expect(data.awards).toEqual([]);
  });

  it("keeps the level when an edit names none, and changes it when one is given", async () => {
    data.awards = [award("award-1", { visibility: "community" })];

    await updateAward("award-1", { ...VALID_INPUT, awardName: "Better Poem" });
    expect(data.awards[0].visibility).toBe("community");
    await updateAward("award-1", { ...VALID_INPUT, visibility: "private" });
    expect(data.awards[0].visibility).toBe("private");
  });

  it("never lets staff acting as the member change the level, on add or edit", async () => {
    vi.mocked(getEffectiveIdentity).mockResolvedValue({ ...IDENTITY, isSudo: true });
    data.awards = [award("award-1", { visibility: "community" })];

    await updateAward("award-1", { ...VALID_INPUT, visibility: "public" });
    expect(data.awards[0].visibility).toBe("community");
    await addAward({ ...VALID_INPUT, awardName: "Added by staff", visibility: "private" });
    expect(data.awards[1].visibility).toBe("public");
  });

  it("lists the level in the member's own awards, private ones included", async () => {
    data.awards = [award("award-1", { visibility: "private" })];
    expect(await getMyAwards()).toEqual([expect.objectContaining({ id: "award-1", visibility: "private" })]);
  });
});

describe("setAwardVisibility", () => {
  it("saves the level the member clicked and refreshes the pages", async () => {
    data.awards = [award("award-1")];

    expect(await setAwardVisibility("award-1", "community")).toEqual({ success: true });
    expect(data.awards[0]).toMatchObject({ visibility: "community", award_name: "Best Poem", work_title: "A Poem" });
    expect(revalidatePath).toHaveBeenCalledWith(`/members/${MEMBER}`);
  });

  it("writes nothing when the level is already that one", async () => {
    data.awards = [award("award-1")];
    mocks.repos.awards.update = vi.fn();

    expect(await setAwardVisibility("award-1", "public")).toEqual({ success: true });
    expect(mocks.repos.awards.update).not.toHaveBeenCalled();
  });

  it("refuses staff acting as the member, an unknown level, and someone else's award", async () => {
    data.awards = [award("award-1"), award("award-2", { member_id: "mbr_AAAAAAAAAAA2" })];

    expect(await setAwardVisibility("award-1", "banana")).toEqual({ error: "That choice is not available." });
    expect(await setAwardVisibility("award-2", "private")).toEqual({ error: "Award not found" });
    expect(await setAwardVisibility("", "private")).toEqual({ error: "Award not found" });
    vi.mocked(getEffectiveIdentity).mockResolvedValue({ ...IDENTITY, isSudo: true });
    expect(await setAwardVisibility("award-1", "private")).toEqual({ error: "Only the member can change who sees their award." });
    expect(data.awards.map((a) => a.visibility)).toEqual(["public", "public"]);
  });

  it("answers a visitor who is not signed in, and a database error, without a detail", async () => {
    vi.mocked(getCurrentUser).mockResolvedValueOnce(null);
    expect(await setAwardVisibility("award-1", "private")).toEqual({ error: "Not authenticated" });

    data.awards = [award("award-1")];
    mocks.repos.awards.update = vi.fn().mockRejectedValue(new Error("boom"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await setAwardVisibility("award-1", "private")).toEqual({ error: "We couldn't save that. Please try again in a moment." });
  });

  it("reports award not found when the update changes no row", async () => {
    data.awards = [award("award-1")];
    mocks.repos.awards.update = vi.fn().mockResolvedValue(false);
    expect(await setAwardVisibility("award-1", "private")).toEqual({ error: "Award not found" });
  });
});

describe("deleteAward", () => {
  it("soft-deletes the award (sets deleted_at, keeps the row) and refreshes the pages", async () => {
    data.awards = [award("award-1")];

    expect(await deleteAward("award-1")).toEqual({ success: true });
    expect(data.awards).toEqual([expect.objectContaining({ id: "award-1", deleted_at: expect.any(String) })]);
    expect(revalidatePath).toHaveBeenCalledWith("/awards");
  });

  it("reports 'Award not found' when the row isn't the member's or is already deleted", async () => {
    expect(await deleteAward("someone-elses-award")).toEqual({ error: "Award not found" });
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("surfaces a database error", async () => {
    mocks.repos.awards.remove = vi.fn().mockRejectedValue(new Error("boom"));
    expect(await deleteAward("award-1")).toEqual({ error: "boom" });
  });
});
