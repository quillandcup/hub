import { describe, it, expect } from "vitest";
import fc from "fast-check";
import {
  BREAKDOWN_GROUPS,
  breakdownCounts,
  breakdownSentence,
  classifyMembers,
  type BreakdownGroup,
  type BreakdownInput,
} from "@/lib/active-member-breakdown";
import type { RevenueSubscription } from "@/lib/revenue-metrics";
import type { SponsoredAccess } from "@/lib/sponsored-access";

// 2026-05-20 noon Eastern.
const NOW = Date.parse("2026-05-20T16:00:00Z");

const member = (id: string, extra: Partial<BreakdownInput["members"][number]> = {}) => ({ id, name: `Member ${id}`, status: "active", staffRole: null, ...extra });
const charged = (id: string, customerId: string, extra: Partial<RevenueSubscription> = {}): RevenueSubscription => ({ id, customerId, status: "active", paused: false, monthlyCents: 4700, membership: true, ...extra });
const sponsor = (memberId: string, extra: Partial<SponsoredAccess> = {}): SponsoredAccess => ({
  id: `sp_${memberId}`,
  memberId,
  covers: "membership",
  startsOn: "2026-01-01",
  endsOn: null,
  kajabiPurchaseId: null,
  eventId: null,
  kind: "comped",
  giverMemberId: null,
  inExchangeFor: null,
  note: null,
  createdBy: null,
  createdAt: "2026-01-01T00:00:00Z",
  ...extra,
});

const input = (extra: Partial<BreakdownInput> = {}): BreakdownInput => ({
  members: [],
  staffIds: new Set(),
  subscriptions: [],
  memberByCustomer: new Map(),
  resumesAt: new Map(),
  programWindows: [],
  sponsored: [],
  giverNames: new Map(),
  hiatuses: [],
  nowMs: NOW,
  ...extra,
});

const idsOf = (b: ReturnType<typeof classifyMembers>, g: BreakdownGroup) => b.groups[g].map((r) => r.memberId);

describe("classifyMembers", () => {
  it("puts a member with a charged membership in Paying, with the price", () => {
    const b = classifyMembers(input({ members: [member("a")], subscriptions: [charged("s1", "c1")], memberByCustomer: new Map([["c1", "a"]]) }));
    expect(idsOf(b, "paying")).toEqual(["a"]);
    expect(b.groups.paying[0]).toMatchObject({ monthlyCents: 4700, reason: "Pays $47.00 a month" });
  });

  it("keeps staff who pay in Paying, marked as on the team", () => {
    const b = classifyMembers(input({ members: [member("a", { staffRole: "admin" })], staffIds: new Set(["a"]), subscriptions: [charged("s1", "c1")], memberByCustomer: new Map([["c1", "a"]]) }));
    expect(idsOf(b, "paying")).toEqual(["a"]);
    expect(b.groups.paying[0].reason).toContain("on the team");
    expect(b.groups.staff).toEqual([]);
  });

  it("puts staff in sponsored access in Sponsored, not Staff", () => {
    const b = classifyMembers(input({ members: [member("a")], staffIds: new Set(["a"]), sponsored: [sponsor("a", { endsOn: "2026-12-31" })] }));
    expect(idsOf(b, "sponsored")).toEqual(["a"]);
    expect(b.groups.sponsored[0]).toMatchObject({ endsOn: "2026-12-31", reason: "Comped through 2026-12-31 (on the team)" });
    expect(b.groups.staff).toEqual([]);
  });

  it("names who gifted a sponsored membership", () => {
    const b = classifyMembers(input({ members: [member("a")], sponsored: [sponsor("a", { kind: "gifted", giverMemberId: "g" })], giverNames: new Map([["g", "Gia Example"]]) }));
    expect(b.groups.sponsored[0].reason).toBe("Gifted by Gia Example, open-ended");
  });

  it("ignores sponsored access that is over, not started, or covers something else", () => {
    const b = classifyMembers(
      input({
        members: [member("a"), member("b"), member("c")],
        sponsored: [sponsor("a", { endsOn: "2026-05-19" }), sponsor("b", { startsOn: "2026-05-21" }), sponsor("c", { covers: "event", startsOn: null, eventId: "e" })],
      })
    );
    expect(idsOf(b, "unexplained")).toEqual(["a", "b", "c"]);
  });

  it("puts a program member with a paused membership in Program, with the program and cohort end", () => {
    const b = classifyMembers(
      input({
        members: [member("a")],
        subscriptions: [charged("s1", "c1", { paused: true })],
        memberByCustomer: new Map([["c1", "a"]]),
        programWindows: [{ memberId: "a", startsAt: "2026-03-01", expiresAt: "2026-09-01", programName: "The Ready Writer" }],
      })
    );
    expect(idsOf(b, "program")).toEqual(["a"]);
    expect(b.groups.program[0]).toMatchObject({ endsOn: "2026-09-01", reason: "The Ready Writer, cohort ends 2026-09-01" });
  });

  it("does not count a cohort that ended or has not begun, and counts the cohort end day as not covered", () => {
    const b = classifyMembers(
      input({
        members: [member("a"), member("b"), member("c")],
        programWindows: [
          { memberId: "a", startsAt: "2026-01-01", expiresAt: "2026-05-20", programName: "P" },
          { memberId: "b", startsAt: "2026-05-21", expiresAt: "2026-09-01", programName: "P" },
          { memberId: "c", startsAt: "2026-05-20", expiresAt: "2026-09-01", programName: "P" },
        ],
      })
    );
    expect(idsOf(b, "program")).toEqual(["c"]);
  });

  it("puts a staff member who pays nothing in Staff with the role", () => {
    const b = classifyMembers(input({ members: [member("a", { staffRole: "assistant" })], staffIds: new Set(["a"]) }));
    expect(b.groups.staff[0].reason).toBe("Team role: assistant, not paying");
  });

  it("puts a paused membership with nothing recorded in Unexplained, with what Stripe shows and the last hiatus end", () => {
    const b = classifyMembers(
      input({
        members: [member("a"), member("b")],
        subscriptions: [charged("s1", "c1", { paused: true })],
        memberByCustomer: new Map([["c1", "a"]]),
        resumesAt: new Map([["s1", "2026-07-01T04:00:00Z"]]),
        hiatuses: [{ member_id: "a", start_date: "2025-01-01", end_date: "2025-03-01" }],
      })
    );
    expect(b.groups.unexplained.find((r) => r.memberId === "a")).toMatchObject({
      monthlyCents: 4700,
      endsOn: "2026-07-01",
      reason: "Stripe membership paused ($47.00 a month listed, resumes 2026-07-01); last hiatus ended 2025-03-01",
    });
    expect(b.groups.unexplained.find((r) => r.memberId === "b")?.reason).toBe("No running Stripe membership; no hiatus ever recorded");
  });

  it("says a paused membership has no resume date when Stripe has none", () => {
    const b = classifyMembers(input({ members: [member("a")], subscriptions: [charged("s1", "c1", { paused: true })], memberByCustomer: new Map([["c1", "a"]]) }));
    expect(b.groups.unexplained[0].reason).toContain("no resume date");
  });

  it("does not count a cancelled, other-product or free subscription as paying", () => {
    const b = classifyMembers(
      input({
        members: [member("a"), member("b"), member("c")],
        subscriptions: [charged("s1", "c1", { status: "canceled" }), charged("s2", "c2", { membership: false }), charged("s3", "c3", { monthlyCents: 0 })],
        memberByCustomer: new Map([["c1", "a"], ["c2", "b"], ["c3", "c"]]),
      })
    );
    expect(b.groups.paying).toEqual([]);
    expect(idsOf(b, "unexplained")).toEqual(["a", "b", "c"]);
  });

  it("puts everyone whose status is on hiatus in On hiatus first, saying what else covers them", () => {
    const b = classifyMembers(
      input({
        members: [member("a", { status: "on_hiatus" }), member("b", { status: "on_hiatus" }), member("c", { status: "on_hiatus" })],
        subscriptions: [charged("s1", "c1")],
        memberByCustomer: new Map([["c1", "a"]]),
        programWindows: [{ memberId: "b", startsAt: "2026-03-01", expiresAt: "2026-09-01", programName: "The Ready Writer" }],
        sponsored: [sponsor("b")],
        hiatuses: [{ member_id: "a", start_date: "2026-05-01", end_date: "2026-06-01" }],
      })
    );
    expect(idsOf(b, "hiatus")).toEqual(["a", "b", "c"]);
    expect(b.active).toBe(0);
    expect(b.groups.hiatus[0]).toMatchObject({ endsOn: "2026-06-01", reason: "On hiatus since 2026-05-01, expected back 2026-06-01; also a Stripe membership is still being charged" });
    expect(b.groups.hiatus[1].reason).toBe("Marked on hiatus, but no recorded hiatus covers today; also The Ready Writer covers them and sponsored access covers them");
    expect(b.groups.hiatus[2].reason).toBe("Marked on hiatus, but no recorded hiatus covers today");
  });

  it("says when a hiatus has no end date", () => {
    const b = classifyMembers(input({ members: [member("a", { status: "on_hiatus" })], hiatuses: [{ member_id: "a", start_date: "2026-05-01", end_date: null }] }));
    expect(b.groups.hiatus[0]).toMatchObject({ endsOn: null, reason: "On hiatus since 2026-05-01, no end date set" });
  });

  it("leaves leads and cancelled members out", () => {
    const b = classifyMembers(input({ members: [member("a", { status: "lead" }), member("b", { status: "cancelled" }), member("c")] }));
    expect(b.total).toBe(1);
  });

  it("orders each group by name and builds the sentence without empty groups", () => {
    const b = classifyMembers(
      input({
        members: [member("z", { name: "Zed Example" }), member("y", { name: "Amy Example" }), member("h", { status: "on_hiatus" })],
        sponsored: [sponsor("z")],
      })
    );
    expect(b.groups.unexplained.map((r) => r.name)).toEqual(["Amy Example"]);
    expect(breakdownCounts(b)).toEqual([
      { group: "sponsored", count: 1 },
      { group: "unexplained", count: 1 },
    ]);
    expect(breakdownSentence(b)).toBe("3 members = 2 active (1 sponsored access + 1 unexplained) + 1 on hiatus");
  });

  it("leaves out the hiatus part when nobody is on hiatus", () => {
    expect(breakdownSentence(classifyMembers(input({ members: [member("a")] })))).toBe("1 members = 1 active (1 unexplained)");
  });
});

describe("the groups partition the members", () => {
  const statuses = ["active", "on_hiatus", "lead", "cancelled"];
  const sizes = 1500;

  function check(b: ReturnType<typeof classifyMembers>, members: BreakdownInput["members"]) {
    const counted = members.filter((m) => m.status === "active" || m.status === "on_hiatus").map((m) => m.id);
    const listed = BREAKDOWN_GROUPS.flatMap((g) => idsOf(b, g));
    expect(listed.length).toBe(counted.length);
    expect(new Set(listed).size).toBe(listed.length);
    expect([...listed].sort()).toEqual([...counted].sort());
    expect(b.total).toBe(counted.length);
    expect(b.active + b.groups.hiatus.length).toBe(b.total);
    expect(b.groups.hiatus.length).toBe(members.filter((m) => m.status === "on_hiatus").length);
  }

  it("holds for more than 1000 members with everything mixed", () => {
    const members = Array.from({ length: sizes }, (_, i) => member(`m${i}`, { status: statuses[i % 4], staffRole: i % 50 === 0 ? "admin" : null }));
    const b = classifyMembers(
      input({
        members,
        staffIds: new Set(members.filter((m) => m.staffRole).map((m) => m.id)),
        subscriptions: members.filter((_, i) => i % 3 === 0).map((m, i) => charged(`s${i}`, `c${i}`, { paused: i % 2 === 0 })),
        memberByCustomer: new Map(members.filter((_, i) => i % 3 === 0).map((m, i) => [`c${i}`, m.id] as const)),
        programWindows: members.filter((_, i) => i % 5 === 0).map((m) => ({ memberId: m.id, startsAt: "2026-01-01", expiresAt: "2026-12-01", programName: "P" })),
        sponsored: members.filter((_, i) => i % 7 === 0).map((m) => sponsor(m.id)),
      })
    );
    check(b, members);
    expect(b.total).toBe(sizes / 2);
  });

  it("holds for any mix of statuses, subscriptions, programs, sponsorship and staff", () => {
    const flags = fc.record({
      status: fc.constantFrom(...statuses),
      staff: fc.boolean(),
      sub: fc.constantFrom("none", "charged", "paused", "cancelled"),
      program: fc.boolean(),
      sponsored: fc.boolean(),
      hiatus: fc.boolean(),
    });
    fc.assert(
      fc.property(fc.array(flags, { maxLength: 60 }), (list) => {
        const members = list.map((f, i) => member(`m${i}`, { status: f.status, staffRole: f.staff ? "admin" : null }));
        const withFlags = list.map((f, i) => ({ f, id: `m${i}` }));
        const subs = withFlags.filter(({ f }) => f.sub !== "none");
        const b = classifyMembers(
          input({
            members,
            staffIds: new Set(withFlags.filter(({ f }) => f.staff).map(({ id }) => id)),
            subscriptions: subs.map(({ f }, i) => charged(`s${i}`, `c${i}`, { paused: f.sub === "paused", status: f.sub === "cancelled" ? "canceled" : "active" })),
            memberByCustomer: new Map(subs.map(({ id }, i) => [`c${i}`, id] as const)),
            programWindows: withFlags.filter(({ f }) => f.program).map(({ id }) => ({ memberId: id, startsAt: "2026-01-01", expiresAt: "2026-12-01", programName: null })),
            sponsored: withFlags.filter(({ f }) => f.sponsored).map(({ id }) => sponsor(id)),
            hiatuses: withFlags.filter(({ f }) => f.hiatus).map(({ id }) => ({ member_id: id, start_date: "2026-05-01", end_date: null })),
          })
        );
        check(b, members);
      }),
      { numRuns: 200 }
    );
  });
});
