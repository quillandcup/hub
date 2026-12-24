import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/badges", () => ({
  getAttendedPrickleCount: vi.fn(async () => 3),
  getMemberBadges: vi.fn(async () => [{ levelName: "Steady", badgeType: { icon: "🏅", category: "community", event_type: null }, firstAwardedAt: "2026-05-01", lastAwardedAt: "2026-05-01" }]),
}));

const { greetingName, loadPenned, membersWithSomethingToShow } = await import("@/lib/penned-data");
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
    awards: {
      ofMember: vi.fn(async () => [
        { id: "11111111-1111-4111-8111-111111111111", award_name: "Pen Prize", category: "Finalist", work_title: "Ada's Debut", award_date: "2026-04-01", visibility: "public" },
        { id: "22222222-2222-4222-8222-222222222222", award_name: "Quiet Prize", category: null, work_title: "Ada's Draft", award_date: "2026-02-01", visibility: "private" },
        { id: "33333333-3333-4333-8333-333333333333", award_name: "Last Year Prize", category: null, work_title: "Old Book", award_date: "2025-12-31", visibility: "public" },
      ]),
    },
    books: { publishedBetween: vi.fn(async () => [{ id: "book_AAAAAAAAAAA1", member_id: "m1", title: "Ada's Debut", published_date: "2026-03-05", visibility: "public", cover_url: "/api/media/media_AAAAAAAAAAA1/book_cover_shelf" }, { id: "book_AAAAAAAAAAA2", member_id: "m1", title: "Ada's Draft", published_date: "2026-03-06", visibility: "private", cover_url: "" }]) },
    programs: { enrollmentsOf: vi.fn(async () => []), names: vi.fn(async () => []) },
    badges: { types: vi.fn(async () => []), awardsOf: vi.fn(async () => []) },
    courses: { purchasedBy: vi.fn(async () => []) },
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

describe("loadPenned", () => {
  it("brings the member's reads together into their year", async () => {
    const { built } = repos();
    const result = await loadPenned(built as never, "m1", 2026, NOW);
    expect(result?.name).toBe("Ada");
    expect(result?.penned.prickles).toEqual({ count: 2, days: 2 });
    expect(result?.penned.hosted).toBe(1);
    expect(result?.penned.writing).toMatchObject({ words: 800, topProject: "Ada's Novel" });
    expect(result?.penned.finished).toEqual(["the_end"]);
    expect(result?.penned.badges).toEqual([{ name: "Steady", icon: "🏅", category: "community", setting: null }]);
    // On the member's own page every award of the year is named, whatever its level (the viewer is the member).
    expect(result?.penned.awards).toEqual([
      { name: "Pen Prize", category: "Finalist", work: "Ada's Debut", date: "2026-04-01" },
      { name: "Quiet Prize", category: null, work: "Ada's Draft", date: "2026-02-01" },
    ]);
    // The cover is the address the member's own pages show, whatever the book's visibility; no cover (an empty address) is null, and an unsafe link is dropped.
    expect(result?.penned.books).toEqual([{ title: "Ada's Debut", coverUrl: "/api/media/media_AAAAAAAAAAA1/book_cover_shelf" }, { title: "Ada's Draft", coverUrl: null }]);
    // For the share step: the awards of the year only (by the slides' own rule), latest first, with whether each is public; never an award of another year.
    expect(result?.shareAwards).toEqual([
      { id: "11111111-1111-4111-8111-111111111111", name: "Pen Prize", isPublic: true },
      { id: "22222222-2222-4222-8222-222222222222", name: "Quiet Prize", isPublic: false },
    ]);
    // For the share step: the ids and whether each may be ticked (only a public one), never anything beyond the member's own page.
    expect(result?.shareBooks).toEqual([
      { id: "book_AAAAAAAAAAA1", title: "Ada's Debut", isPublic: true },
      { id: "book_AAAAAAAAAAA2", title: "Ada's Draft", isPublic: false },
    ]);
  });

  it("carries each book's cover address, a private book's included, and drops one that is not a safe link", async () => {
    const { built } = repos();
    built.books.publishedBetween = vi.fn(async () => [
      { id: "book_AAAAAAAAAAA1", member_id: "m1", title: "Fake One", published_date: "2026-03-05", visibility: "private", cover_url: "/api/media/media_AAAAAAAAAAA1/book_cover_shelf" },
      { id: "book_AAAAAAAAAAA2", member_id: "m1", title: "Fake Two", published_date: "2026-03-06", visibility: "public", cover_url: "https://example.com/cover.png" },
      { id: "book_AAAAAAAAAAA3", member_id: "m1", title: "Fake Three", published_date: "2026-03-07", visibility: "public", cover_url: "javascript:alert(1)" },
    ]) as never;
    const result = await loadPenned(built as never, "m1", 2026, NOW);
    expect(result?.penned.books).toEqual([
      { title: "Fake One", coverUrl: "/api/media/media_AAAAAAAAAAA1/book_cover_shelf" },
      { title: "Fake Two", coverUrl: "https://example.com/cover.png" },
      { title: "Fake Three", coverUrl: null },
    ]);
    expect(JSON.stringify(result?.shareBooks)).not.toMatch(/cover|media_/);
  });

  it("reads only this member's own books, from the first day of the year to today", async () => {
    const { built } = repos();
    await loadPenned(built as never, "m1", 2026, NOW);
    expect((built.books as { publishedBetween: ReturnType<typeof vi.fn> }).publishedBetween).toHaveBeenCalledWith("2026-01-01", "2026-12-28", "m1");
    const older = repos();
    await loadPenned(older.built as never, "m1", 2025, NOW);
    expect((older.built.books as { publishedBetween: ReturnType<typeof vi.fn> }).publishedBetween).toHaveBeenCalledWith("2025-01-01", "2025-12-31", "m1");
  });

  it("does not ask for books of a year that has not started", async () => {
    const { built } = repos();
    const result = await loadPenned(built as never, "m1", 2027, NOW);
    expect((built.books as { publishedBetween: ReturnType<typeof vi.fn> }).publishedBetween).not.toHaveBeenCalled();
    expect(result?.penned.books).toBeNull();
  });

  it("asks only for the member's own rows, from a day before the Eastern year", async () => {
    const { built, forMemberWithPrickles, startingBetween } = repos();
    await loadPenned(built as never, "m1", 2026, NOW);
    expect(forMemberWithPrickles).toHaveBeenCalledWith("m1", { prickleStartedSince: "2025-12-31T05:00:00.000Z" });
    expect(startingBetween).toHaveBeenCalledWith({ from: "2026-01-01T05:00:00.000Z", to: "2027-01-01T05:00:00.000Z", hostId: "m1" });
  });

  it("does not count a prickle that has not started yet as hosted", async () => {
    const { built } = repos({ attendance: { forMemberWithPrickles: async () => [joined("future", "2026-12-30T14:00:00Z")] } });
    const result = await loadPenned(built as never, "m1", 2026, NOW);
    expect(result?.penned.hosted).toBeNull();
  });

  it("has nothing for someone who is not a member", async () => {
    const { built } = repos();
    expect(await loadPenned(built as never, "nobody", 2026, NOW)).toBeNull();
  });

  it("copes with a prickle hidden from the member", async () => {
    const { built } = repos({ attendance: { forMemberWithPrickles: async () => [{ ...joined("p1", "2026-04-06T14:00:00Z"), prickle: null }] } });
    const result = await loadPenned(built as never, "m1", 2026, NOW);
    expect(result?.penned.prickles?.count).toBe(1);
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
      books: { publishedBetween: vi.fn(async () => []) },
      programs: { enrollmentsOf: vi.fn(async () => []), names: vi.fn(async () => []) },
      badges: { types: vi.fn(async () => []), awardsOf: vi.fn(async () => []) },
      courses: { purchasedBy: vi.fn(async () => []) },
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

  it("settles a member whose only news is a published book from one batched read, without loading them", async () => {
    const { built } = emptyYear();
    const rows = [
      { member_id: "m1", title: "Ada's Debut", published_date: "2026-03-05" },
      { member_id: "someone-else", title: "Not Asked About", published_date: "2026-03-05" },
    ];
    built.books.publishedBetween = vi.fn(async (_from: string, _to: string, id?: string) => rows.filter((r) => !id || r.member_id === id));
    vi.mocked(badges.getMemberBadges).mockResolvedValue([]);
    const found = await membersWithSomethingToShow(built as never, ["m1", "m2", "m3"], 2026, NOW);
    expect([...found]).toEqual(["m1"]);
    expect(built.books.publishedBetween).toHaveBeenCalledTimes(3);
    expect(built.books.publishedBetween).toHaveBeenNthCalledWith(1, "2026-01-01", "2026-12-28");
  });

  it("does not count a book dated last year, or one not published yet", async () => {
    const { built } = emptyYear();
    built.books.publishedBetween = vi.fn(async (from: string, to: string, id?: string) => [{ member_id: "m1", title: "Old", published_date: "2025-03-05" }, { member_id: "m1", title: "Soon", published_date: "2026-12-30" }].filter((b) => b.published_date >= from && b.published_date <= to && (!id || b.member_id === id)));
    vi.mocked(badges.getMemberBadges).mockResolvedValue([]);
    expect((await membersWithSomethingToShow(built as never, ["m1"], 2026, NOW)).size).toBe(0);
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
    vi.mocked(badges.getMemberBadges).mockImplementation(async (_r, id) => (id === "badge" ? ([{ levelName: "Steady", badgeType: { icon: "🏅", category: "community" }, firstAwardedAt: "2026-05-01", lastAwardedAt: "2026-05-01" }] as never) : []));
    const found = await membersWithSomethingToShow(built as never, ["award", "finish", "badge", "nothing"], 2026, NOW);
    expect([...found].sort()).toEqual(["award", "badge", "finish"]);
    expect(built.members.byId).toHaveBeenCalledTimes(4);
  });

  it("tells a member whose only news is a program, a bought course or a retreat", async () => {
    const { built } = emptyYear();
    built.programs.enrollmentsOf = vi.fn(async (id: string) => (id === "program" ? [{ id: "e", createdAt: "2026-10-05", cohortId: "c", programId: "p", programName: "Memoir Sprint", includesMembership: false, startsAt: "2026-10-05", expiresAt: "2027-04-05" }] : []));
    built.courses.purchasedBy = vi.fn(async (id: string) => (id === "course" ? [{ courseId: "c1", title: "The Craft Course", startsAt: "2026-05-08T19:18:00Z" }] : []));
    vi.mocked(badges.getMemberBadges).mockImplementation(async (_r, id) => (id === "retreat" ? ([{ levelName: "Spring Gathering", badgeType: { icon: "🏕️", category: "retreat", event_type: "in_person_retreat", program_id: null }, firstAwardedAt: "2026-05-01", lastAwardedAt: "2026-05-01" }] as never) : []));
    const found = await membersWithSomethingToShow(built as never, ["program", "course", "retreat", "nothing"], 2026, NOW);
    expect([...found].sort()).toEqual(["course", "program", "retreat"]);
  });

  it("does not tell a member whose program began and ended in other years", async () => {
    const { built } = emptyYear();
    built.programs.enrollmentsOf = vi.fn(async () => [{ id: "e", createdAt: "2025-01-05", cohortId: "c", programId: "p", programName: "Memoir Sprint", includesMembership: false, startsAt: "2025-01-05", expiresAt: "2025-07-05" }]);
    vi.mocked(badges.getMemberBadges).mockResolvedValue([]);
    expect((await membersWithSomethingToShow(built as never, ["m1"], 2026, NOW)).size).toBe(0);
  });

  it("does not count a badge, an award or a finish line from another year", async () => {
    const { built } = emptyYear();
    built.awards.ofMember = vi.fn(async () => [{ award_name: "Old", award_date: "2025-04-01" }]);
    vi.mocked(badges.getMemberBadges).mockResolvedValue([{ levelName: "Steady", badgeType: { icon: "🏅", category: "community" }, firstAwardedAt: "2025-05-01", lastAwardedAt: "2025-05-01" }] as never);
    expect((await membersWithSomethingToShow(built as never, ["m1"], 2026, NOW)).size).toBe(0);
  });
});

describe("programs and courses in a member's year", () => {
  const enrollment = (programId: string, programName: string, startsAt: string, expiresAt: string) => ({ id: `e-${programId}-${startsAt}`, createdAt: startsAt, cohortId: `c-${programId}-${startsAt}`, programId, programName, includesMembership: false, startsAt, expiresAt });
  const programBadgeType = { id: "bt-prog", icon: "🌱", category: "course", event_type: null, program_id: "prog-1" };

  it("reads a program from the member's enrollments and takes it out of the badges, so it is one chip and not two", async () => {
    vi.mocked(badges.getMemberBadges).mockResolvedValueOnce([
      { levelName: "Memoir Sprint", badgeType: programBadgeType, firstAwardedAt: "2026-08-01", lastAwardedAt: "2026-08-01" },
      { levelName: "Steady", badgeType: { icon: "🏅", category: "community", event_type: null, program_id: null }, firstAwardedAt: "2026-05-01", lastAwardedAt: "2026-05-01" },
    ] as never);
    const { built } = repos({
      programs: { enrollmentsOf: vi.fn(async () => [enrollment("prog-1", "Memoir Sprint", "2026-02-01", "2026-08-01")]), names: vi.fn(async () => [{ id: "prog-1", name: "Memoir Sprint" }]) },
      badges: { types: vi.fn(async () => [programBadgeType]), awardsOf: vi.fn(async () => []) },
    });
    const result = await loadPenned(built as never, "m1", 2026, NOW);
    expect(result?.penned.badges?.map((b) => b.name)).toEqual(["Steady"]);
    expect(result?.penned.programs).toEqual([{ kind: "program", name: "Memoir Sprint", icon: "🌱", completed: false, badge: true }]);
  });

  it("shows a program with no badge type, still running, without a badge", async () => {
    const { built } = repos({ programs: { enrollmentsOf: vi.fn(async () => [enrollment("prog-2", "Outline Studio", "2026-10-05", "2027-04-05")]), names: vi.fn(async () => []) } });
    const result = await loadPenned(built as never, "m1", 2026, NOW);
    expect(result?.penned.programs).toEqual([{ kind: "program", name: "Outline Studio", icon: "🎓", completed: false, badge: false }]);
  });

  it("calls a program completed only from a row a person recorded, named from the programs list when there is no enrollment", async () => {
    const { built } = repos({
      programs: { enrollmentsOf: vi.fn(async () => []), names: vi.fn(async () => [{ id: "prog-1", name: "Memoir Sprint" }]) },
      badges: { types: vi.fn(async () => [programBadgeType]), awardsOf: vi.fn(async () => [{ badgeTypeId: "bt-prog", occurredAt: "2026-06-01", note: null }, { badgeTypeId: "bt-other", occurredAt: "2026-06-01", note: null }]) },
    });
    const result = await loadPenned(built as never, "m1", 2026, NOW);
    expect(result?.penned.programs).toEqual([{ kind: "program", name: "Memoir Sprint", icon: "🌱", completed: true, badge: true }]);
  });

  it("takes bought courses from the repository, and not one the member never bought", async () => {
    const { built } = repos({ courses: { purchasedBy: vi.fn(async () => [{ courseId: "c1", title: "The Craft Course", startsAt: "2026-05-08T19:18:00Z" }]) } });
    const result = await loadPenned(built as never, "m1", 2026, NOW);
    expect(result?.penned.programs).toEqual([{ kind: "course", name: "The Craft Course", icon: "📚", completed: false, badge: false }]);
    expect((built.courses as { purchasedBy: ReturnType<typeof vi.fn> }).purchasedBy).toHaveBeenCalledWith("m1");
  });

  it("builds the programs of a member from enrollments, badge types and records", async () => {
    const { programInputs } = await import("@/lib/penned-data");
    expect(programInputs([], [], [], [])).toEqual([]);
    expect(programInputs([enrollment("p", "A", "2026-01-01", "2026-02-01"), enrollment("p", "A", "2026-03-01", "2026-04-01")], [], [{ id: "t", icon: "x", program_id: "p" }], [])).toEqual([
      { id: "p", name: "A", icon: "x", hasBadge: true, cohorts: [{ startsAt: "2026-01-01", expiresAt: "2026-02-01" }, { startsAt: "2026-03-01", expiresAt: "2026-04-01" }], recordedAt: [] },
    ]);
    // A recorded row for a program nobody can name is dropped rather than shown with a blank name.
    expect(programInputs([], [], [{ id: "t", icon: "x", program_id: "p" }], [{ badgeTypeId: "t", occurredAt: "2026-01-01" }])).toEqual([]);
  });
});

describe("badgeSetting", () => {
  it("is in person or virtual from the event's own type, and nothing for any other", async () => {
    const { badgeSetting } = await import("@/lib/penned-data");
    expect(badgeSetting("in_person_retreat")).toBe("in_person");
    expect(badgeSetting("virtual_retreat")).toBe("virtual");
    expect(badgeSetting("workshop")).toBeNull();
    expect(badgeSetting(null)).toBeNull();
    expect(badgeSetting(undefined)).toBeNull();
  });

  it("reaches the year's badges with the badge's icon, category and setting", async () => {
    vi.mocked(badges.getMemberBadges).mockResolvedValueOnce([{ levelName: "Spring Gathering", badgeType: { icon: "🏕️", category: "retreat", event_type: "virtual_retreat" }, firstAwardedAt: "2026-05-01", lastAwardedAt: "2026-05-01" }] as never);
    const { built } = repos();
    const result = await loadPenned(built as never, "m1", 2026, NOW);
    expect(result?.penned.badges).toEqual([{ name: "Spring Gathering", icon: "🏕️", category: "retreat", setting: "virtual" }]);
  });
});
