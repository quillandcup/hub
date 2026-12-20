import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/badges", () => ({
  getAttendedPrickleCount: vi.fn(async () => 3),
  getMemberBadges: vi.fn(async () => [{ levelName: "Steady", firstAwardedAt: "2026-05-01", lastAwardedAt: "2026-05-01" }]),
}));

const { greetingName, loadWrapped, membersWithSomethingToShow } = await import("@/lib/wrapped-data");
const badges = await import("@/lib/badges");

const NOW = new Date("2026-12-28T15:00:00Z");
const joined = (prickleId: string, joinTime: string, startTime = joinTime) => ({
  id: `a-${prickleId}-${joinTime}`,
  prickleId,
  joinTime,
  leaveTime: joinTime,
  confidenceScore: "high",
  prickle: { id: prickleId, startTime, type: { name: "Writing" } },
});

function repos(overrides: Record<string, unknown> = {}) {
  const forMemberWithPrickles = vi.fn(async () => [
    joined("p1", "2026-04-06T14:00:00Z"),
    joined("p1", "2026-04-06T14:30:00Z", "2026-04-06T14:00:00Z"),
    joined("p2", "2026-04-13T14:00:00Z"),
    joined("old", "2026-01-01T04:48:00Z"),
  ]);
  const startingBetween = vi.fn(async () => [
    { id: "p1", startTime: "2026-04-06T14:00:00Z" },
    { id: "future", startTime: "2026-12-30T14:00:00Z" },
  ]);
  const built = {
    members: { byId: vi.fn(async (id: string) => (id === "m1" ? { id, name: "Ada Example", displayName: null, firstJoinedAt: "2024-03-10" } : null)) },
    attendance: { forMemberWithPrickles },
    prickles: { startingBetween },
    writing: {
      entries: vi.fn(async () => [{ project_id: "w1", entry_date: "2026-05-01", measure: "words", mode: "delta", amount: 800 }]),
      projectSummaries: vi.fn(async (_id: string, opts?: { past?: boolean }) => (opts?.past ? [] : [{ id: "w1", title: "Ada's Novel" }])),
    },
    milestones: { ofMember: vi.fn(async () => [{ kind: "the_end", status: "confirmed", achievedOn: "2026-06-01" }]) },
    awards: { ofMember: vi.fn(async () => [{ award_name: "Pen Prize", award_date: "2026-04-01" }]) },
    ...overrides,
  };
  return { built, forMemberWithPrickles, startingBetween };
}

describe("greetingName", () => {
  it("is the first word of the name the member is known by", () => {
    expect(greetingName({ name: "Ada Lovelace Example", displayName: null })).toBe("Ada");
    expect(greetingName({ name: "Ada Example", displayName: "Penny Pen" })).toBe("Penny");
    expect(greetingName({ name: "   ", displayName: null })).toBe("friend");
  });
});

describe("loadWrapped", () => {
  it("brings the member's reads together into their year", async () => {
    const { built } = repos();
    const result = await loadWrapped(built as never, "m1", 2026, NOW);
    expect(result?.name).toBe("Ada");
    expect(result?.wrapped.prickles).toEqual({ count: 2, days: 2 });
    expect(result?.wrapped.hosted).toBe(1);
    expect(result?.wrapped.writing).toMatchObject({ words: 800, topProject: "Ada's Novel" });
    expect(result?.wrapped.finished).toEqual(["the_end"]);
    expect(result?.wrapped.badges).toEqual(["Steady"]);
    expect(result?.wrapped.awards).toEqual(["Pen Prize"]);
  });

  it("asks only for the member's own rows, from a day before the Eastern year", async () => {
    const { built, forMemberWithPrickles, startingBetween } = repos();
    await loadWrapped(built as never, "m1", 2026, NOW);
    expect(forMemberWithPrickles).toHaveBeenCalledWith("m1", { prickleStartedSince: "2025-12-31T05:00:00.000Z" });
    expect(startingBetween).toHaveBeenCalledWith({ from: "2026-01-01T05:00:00.000Z", to: "2027-01-01T05:00:00.000Z", hostId: "m1" });
  });

  it("does not count a prickle that has not started yet as hosted", async () => {
    const { built } = repos({ attendance: { forMemberWithPrickles: async () => [joined("future", "2026-12-30T14:00:00Z")] } });
    const result = await loadWrapped(built as never, "m1", 2026, NOW);
    expect(result?.wrapped.hosted).toBeNull();
  });

  it("has nothing for someone who is not a member", async () => {
    const { built } = repos();
    expect(await loadWrapped(built as never, "nobody", 2026, NOW)).toBeNull();
  });

  it("copes with a prickle hidden from the member", async () => {
    const { built } = repos({ attendance: { forMemberWithPrickles: async () => [{ ...joined("p1", "2026-04-06T14:00:00Z"), prickle: null }] } });
    const result = await loadWrapped(built as never, "m1", 2026, NOW);
    expect(result?.wrapped.prickles?.count).toBe(1);
  });
});

describe("membersWithSomethingToShow", () => {
  type Fakes = Record<string, Record<string, ReturnType<typeof vi.fn>>>;
  const emptyYear = (): { built: Fakes } => ({
    built: {
      members: { byId: vi.fn(async (id: string) => ({ id, name: "Ada Example", displayName: null, firstJoinedAt: "2024-03-10" })) },
      attendance: { forMemberWithPrickles: vi.fn(async () => []), joinedBetween: vi.fn(async () => []) },
      prickles: { startingBetween: vi.fn(async () => []) },
      writing: { entries: vi.fn(async () => []), projectSummaries: vi.fn(async () => []), wordsLoggedBetween: vi.fn(async () => []) },
      milestones: { ofMember: vi.fn(async () => []) },
      awards: { ofMember: vi.fn(async () => []) },
    },
  });

  it("settles the members with a prickle or words from two reads for everyone, without loading each one", async () => {
    const { built } = emptyYear();
    built.attendance.joinedBetween = vi.fn(async () => [{ memberId: "m1", joinTime: "2026-04-06T14:00:00Z", leaveTime: "2026-04-06T15:00:00Z" }, { memberId: "other", joinTime: "2026-04-06T14:00:00Z", leaveTime: "2026-04-06T15:00:00Z" }]);
    built.writing.wordsLoggedBetween = vi.fn(async () => [{ memberId: "m2", amount: 300 }, { memberId: "m3", amount: 0 }, { memberId: "m3", amount: 0 }]);
    vi.mocked(badges.getMemberBadges).mockResolvedValueOnce([]).mockResolvedValue([]);
    const found = await membersWithSomethingToShow(built as never, ["m1", "m2"], 2026, NOW);
    expect([...found].sort()).toEqual(["m1", "m2"]);
    expect(built.members.byId).not.toHaveBeenCalled();
    expect(built.attendance.joinedBetween).toHaveBeenCalledWith("2026-01-01T05:00:00.000Z", "2027-01-01T04:59:59.999Z");
    expect(built.writing.wordsLoggedBetween).toHaveBeenCalledWith("2026-01-01", "2026-12-31");
  });

  it("is one prickle that is enough, and words that add up to nothing are not", async () => {
    const { built } = emptyYear();
    built.attendance.joinedBetween = vi.fn(async () => [{ memberId: "m1", joinTime: "2026-12-31T23:30:00-05:00", leaveTime: "2026-12-31T23:40:00-05:00" }]);
    built.writing.wordsLoggedBetween = vi.fn(async () => [{ memberId: "m2", amount: 0 }]);
    vi.mocked(badges.getMemberBadges).mockResolvedValue([]);
    expect([...(await membersWithSomethingToShow(built as never, ["m1", "m2"], 2026, NOW))]).toEqual(["m1"]);
  });

  it("works out in full only the members the two reads did not settle, and finds an award, a badge or a finish line", async () => {
    const { built } = emptyYear();
    built.awards.ofMember = vi.fn(async (id: string) => (id === "award" ? [{ award_name: "Pen Prize", award_date: "2026-04-01" }] : []));
    built.milestones.ofMember = vi.fn(async (id: string) => (id === "finish" ? [{ kind: "the_end", status: "confirmed", achievedOn: "2026-06-01" }] : []));
    vi.mocked(badges.getMemberBadges).mockImplementation(async (_r, id) => (id === "badge" ? ([{ levelName: "Steady", firstAwardedAt: "2026-05-01", lastAwardedAt: "2026-05-01" }] as never) : []));
    const found = await membersWithSomethingToShow(built as never, ["award", "finish", "badge", "nothing"], 2026, NOW);
    expect([...found].sort()).toEqual(["award", "badge", "finish"]);
    expect(built.members.byId).toHaveBeenCalledTimes(4);
  });

  it("does not count a badge, an award or a finish line from another year", async () => {
    const { built } = emptyYear();
    built.awards.ofMember = vi.fn(async () => [{ award_name: "Old", award_date: "2025-04-01" }]);
    vi.mocked(badges.getMemberBadges).mockResolvedValue([{ levelName: "Steady", firstAwardedAt: "2025-05-01", lastAwardedAt: "2025-05-01" }] as never);
    expect((await membersWithSomethingToShow(built as never, ["m1"], 2026, NOW)).size).toBe(0);
  });
});
