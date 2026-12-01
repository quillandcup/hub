import { describe, it, expect } from "vitest";
import { addInterval, computeCourseAccess, type CourseAccessInput } from "@/lib/courses/access";

describe("addInterval", () => {
  it("adds ISO 8601 intervals (how PostgREST serialises them)", () => {
    expect(addInterval("2026-01-15T10:00:00.000Z", "P1Y")).toBe("2027-01-15T10:00:00.000Z");
    expect(addInterval("2026-01-15T10:00:00.000Z", "P6M")).toBe("2026-07-15T10:00:00.000Z");
    expect(addInterval("2026-01-15T10:00:00.000Z", "P1Y2M10D")).toBe("2027-03-25T10:00:00.000Z");
  });

  it("adds Postgres's own interval text", () => {
    expect(addInterval("2026-01-15T10:00:00.000Z", "1 year")).toBe("2027-01-15T10:00:00.000Z");
    expect(addInterval("2026-01-15T10:00:00.000Z", "6 mons")).toBe("2026-07-15T10:00:00.000Z");
    expect(addInterval("2026-01-15T10:00:00.000Z", "1 year 30 days")).toBe("2027-02-14T10:00:00.000Z");
  });

  it("refuses what it can't add exactly", () => {
    expect(() => addInterval("2026-01-15T10:00:00.000Z", "PT36H")).toThrow(/Unsupported/);
    expect(() => addInterval("2026-01-15T10:00:00.000Z", "P")).toThrow(/Unsupported/);
    expect(() => addInterval("2026-01-15T10:00:00.000Z", "2 weeks")).toThrow(/Unsupported/);
    expect(() => addInterval("2026-01-15T10:00:00.000Z", "soon")).toThrow(/Unsupported/);
  });
});

const purchase = (over: Partial<CourseAccessInput["purchases"][number]> = {}) => ({
  kajabi_customer_id: "cust-1",
  kajabi_offer_id: "offer-1",
  created_at_kajabi: "2026-03-01T00:00:00.000Z",
  effective_start_at: null,
  deactivated_at: null,
  ...over,
});

const base = (over: Partial<CourseAccessInput> = {}): CourseAccessInput => ({
  courses: [{ id: "course-1", offerIds: new Set(["offer-1"]), accessDuration: "P1Y" }],
  purchases: [purchase()],
  emailByCustomerId: new Map([["cust-1", "a@example.test"]]),
  memberIdByEmail: new Map([["a@example.test", "member-1"]]),
  grants: [],
  ...over,
});

describe("computeCourseAccess", () => {
  it("grants access from an active purchase of the course's offer, for the course's duration", () => {
    expect(computeCourseAccess(base())).toEqual([
      { member_id: "member-1", course_id: "course-1", starts_at: "2026-03-01T00:00:00.000Z", ends_at: "2027-03-01T00:00:00.000Z", origin: "purchase" },
    ]);
  });

  it("starts early buyers' access at launch, so their year runs from launch", () => {
    const [row] = computeCourseAccess(
      base({ courses: [{ id: "course-1", offerIds: new Set(["offer-1"]), accessDuration: "P1Y", launchAt: "2026-11-02T05:00:00.000Z" }] })
    );
    expect(row).toMatchObject({ starts_at: "2026-11-02T05:00:00.000Z", ends_at: "2027-11-02T05:00:00.000Z" });
  });

  it("leaves access that starts after launch at its purchase date", () => {
    const [row] = computeCourseAccess(
      base({
        courses: [{ id: "course-1", offerIds: new Set(["offer-1"]), accessDuration: "P1Y", launchAt: "2026-01-01T00:00:00.000Z" }],
        purchases: [purchase({ created_at_kajabi: "2026-03-01T00:00:00.000Z" })],
      })
    );
    expect(row.starts_at).toBe("2026-03-01T00:00:00.000Z");
  });

  it("is lifetime when the course has no access duration", () => {
    const [row] = computeCourseAccess(base({ courses: [{ id: "course-1", offerIds: new Set(["offer-1"]), accessDuration: null }] }));
    expect(row.ends_at).toBeNull();
  });

  it("gives nothing for a refunded or cancelled purchase", () => {
    expect(computeCourseAccess(base({ purchases: [purchase({ deactivated_at: "2026-04-01T00:00:00.000Z" })] }))).toEqual([]);
  });

  it("ignores purchases of other offers and of people who aren't members", () => {
    expect(computeCourseAccess(base({ purchases: [purchase({ kajabi_offer_id: "other" })] }))).toEqual([]);
    expect(computeCourseAccess(base({ memberIdByEmail: new Map() }))).toEqual([]);
  });

  it("starts at created_at_kajabi, falling back to effective_start_at", () => {
    const [row] = computeCourseAccess(
      base({ purchases: [purchase({ created_at_kajabi: null, effective_start_at: "2026-02-01T00:00:00.000Z" })] })
    );
    expect(row.starts_at).toBe("2026-02-01T00:00:00.000Z");
  });

  it("keeps the access that lasts longest when someone buys again", () => {
    const rows = computeCourseAccess(
      base({
        purchases: [purchase({ created_at_kajabi: "2024-01-01T00:00:00.000Z" }), purchase({ created_at_kajabi: "2026-03-01T00:00:00.000Z" })],
      })
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].starts_at).toBe("2026-03-01T00:00:00.000Z");
  });

  it("lets a grant extend, or open-end, what a purchase gave", () => {
    const rows = computeCourseAccess(
      base({ grants: [{ member_id: "member-1", course_id: "course-1", starts_at: "2026-03-01T00:00:00.000Z", ends_at: null }] })
    );
    expect(rows).toEqual([
      { member_id: "member-1", course_id: "course-1", starts_at: "2026-03-01T00:00:00.000Z", ends_at: null, origin: "grant" },
    ]);
  });

  it("gives a grant access with no purchase at all, and ignores grants for other courses", () => {
    const rows = computeCourseAccess(
      base({
        purchases: [],
        grants: [
          { member_id: "member-2", course_id: "course-1", starts_at: "2026-05-01T00:00:00.000Z", ends_at: "2026-06-01T00:00:00.000Z" },
          { member_id: "member-3", course_id: "elsewhere", starts_at: "2026-05-01T00:00:00.000Z", ends_at: null },
        ],
      })
    );
    expect(rows.map((r) => r.member_id)).toEqual(["member-2"]);
  });

  describe("offers held in Kajabi (not in the purchases list)", () => {
    const holder = (over: Partial<NonNullable<CourseAccessInput["holders"]>[number]> = {}) => ({
      kajabi_offer_id: "offer-1",
      member_id: "member-2",
      first_seen_at: "2026-08-01T00:00:00.000Z",
      ...over,
    });

    it("gives a holder with no purchase access from the day the Hub first saw them, for the course's duration", () => {
      const rows = computeCourseAccess(base({ holders: [holder()] }));
      expect(rows.find((r) => r.member_id === "member-2")).toEqual({
        member_id: "member-2",
        course_id: "course-1",
        starts_at: "2026-08-01T00:00:00.000Z",
        ends_at: "2027-08-01T00:00:00.000Z",
        origin: "offer_holder",
      });
    });

    it("never starts before the course opens, and is lifetime on a lifetime course", () => {
      const rows = computeCourseAccess(
        base({
          courses: [
            { id: "course-1", offerIds: new Set(["offer-1"]), accessDuration: "P1Y", launchAt: "2026-10-01T00:00:00.000Z" },
            { id: "course-2", offerIds: new Set(["offer-2"]), accessDuration: null },
          ],
          holders: [holder(), holder({ kajabi_offer_id: "offer-2" })],
        })
      );
      expect(rows.find((r) => r.course_id === "course-1" && r.member_id === "member-2")).toMatchObject({ starts_at: "2026-10-01T00:00:00.000Z", ends_at: "2027-10-01T00:00:00.000Z" });
      expect(rows.find((r) => r.course_id === "course-2")).toMatchObject({ starts_at: "2026-08-01T00:00:00.000Z", ends_at: null, origin: "offer_holder" });
    });

    describe("the real grant day (granted_on)", () => {
      const timedCourse = (launchAt?: string) => [{ id: "course-1", offerIds: new Set(["offer-1"]), accessDuration: "P1Y", launchAt }];
      const only = (h: ReturnType<typeof holder>, launchAt?: string) =>
        computeCourseAccess(base({ courses: timedCourse(launchAt), purchases: [], holders: [h] }))[0];

      it("starts at the org's start of that day instead of the day the Hub first saw the holder", () => {
        // 31 October 2026 is daylight time in New York: midnight there is 04:00 UTC. The Hub first saw them a month later.
        const row = only(holder({ first_seen_at: "2026-12-01T10:00:00.000Z", granted_on: "2026-10-31" }));
        expect(row).toMatchObject({ starts_at: "2026-10-31T04:00:00.000Z", ends_at: "2027-10-31T04:00:00.000Z", origin: "offer_holder" });
      });

      it("uses the winter offset on a standard-time day, and is not moved by the server's own zone", () => {
        expect(only(holder({ granted_on: "2026-12-15" })).starts_at).toBe("2026-12-15T05:00:00.000Z");
        expect(only(holder({ granted_on: "2027-03-14" })).starts_at).toBe("2027-03-14T05:00:00.000Z"); // the day clocks go forward: midnight is still standard time
        expect(only(holder({ granted_on: "2027-03-15" })).starts_at).toBe("2027-03-15T04:00:00.000Z");
      });

      it("never starts before the course launch", () => {
        const row = only(holder({ granted_on: "2026-01-15" }), "2026-06-01T00:00:00.000Z");
        expect(row).toMatchObject({ starts_at: "2026-06-01T00:00:00.000Z", ends_at: "2027-06-01T00:00:00.000Z" });
      });

      it("falls back to first seen when the day is not captured (null or absent)", () => {
        expect(only(holder({ granted_on: null })).starts_at).toBe("2026-08-01T00:00:00.000Z");
        expect(only(holder()).starts_at).toBe("2026-08-01T00:00:00.000Z");
      });

      it("changes nothing for a lifetime course, and not a buyer's purchase", () => {
        const life = computeCourseAccess(base({ courses: [{ id: "course-1", offerIds: new Set(["offer-1"]), accessDuration: null }], purchases: [], holders: [holder({ granted_on: "2026-10-31" })] }));
        expect(life[0]).toMatchObject({ ends_at: null });
        const bought = computeCourseAccess(base({ holders: [holder({ member_id: "member-1", granted_on: "2020-01-01" })] }));
        expect(bought).toMatchObject([{ origin: "purchase", starts_at: "2026-03-01T00:00:00.000Z" }]);
      });
    });

    it("leaves a buyer's purchase as it is (one row), even when they also hold the offer", () => {
      const rows = computeCourseAccess(base({ holders: [holder({ member_id: "member-1", first_seen_at: "2026-12-01T00:00:00.000Z" })] }));
      expect(rows).toEqual([
        { member_id: "member-1", course_id: "course-1", starts_at: "2026-03-01T00:00:00.000Z", ends_at: "2027-03-01T00:00:00.000Z", origin: "purchase" },
      ]);
    });

    it("gives a refunded buyer who still holds the offer the held access, and ignores holders of other offers", () => {
      const rows = computeCourseAccess(
        base({
          purchases: [purchase({ deactivated_at: "2026-04-01T00:00:00.000Z" })],
          holders: [holder({ member_id: "member-1" }), holder({ kajabi_offer_id: "elsewhere" })],
        })
      );
      expect(rows.map((r) => [r.member_id, r.origin])).toEqual([["member-1", "offer_holder"]]);
    });

    it("keeps a staff grant that lasts longer than the held access", () => {
      const rows = computeCourseAccess(
        base({
          purchases: [],
          holders: [holder()],
          grants: [{ member_id: "member-2", course_id: "course-1", starts_at: "2026-08-01T00:00:00.000Z", ends_at: null }],
        })
      );
      expect(rows).toEqual([{ member_id: "member-2", course_id: "course-1", starts_at: "2026-08-01T00:00:00.000Z", ends_at: null, origin: "grant" }]);
    });
  });
});
