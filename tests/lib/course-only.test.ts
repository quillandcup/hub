import { describe, expect, it } from "vitest";
import { COURSE_ONLY_HOME, courseOnlyMayOpen, hasLiveCourseAccess, isCourseOnly } from "@/lib/course-only";

const NOW = new Date("2026-12-28T15:00:00Z");
const OPEN = { starts_at: "2026-06-01T00:00:00Z", ends_at: "2027-06-01T00:00:00Z" };
const LIFETIME = { starts_at: "2026-06-01T00:00:00Z", ends_at: null };
const ENDED = { starts_at: "2025-06-01T00:00:00Z", ends_at: "2026-06-01T00:00:00Z" };
const NOT_YET = { starts_at: "2027-01-01T00:00:00Z", ends_at: null };

describe("hasLiveCourseAccess", () => {
  it("is true while a window is open, and for lifetime access", () => {
    expect(hasLiveCourseAccess([OPEN], NOW)).toBe(true);
    expect(hasLiveCourseAccess([LIFETIME], NOW)).toBe(true);
  });

  it("is false with no windows, an ended one, or one that has not started", () => {
    expect(hasLiveCourseAccess(undefined, NOW)).toBe(false);
    expect(hasLiveCourseAccess([], NOW)).toBe(false);
    expect(hasLiveCourseAccess([ENDED], NOW)).toBe(false);
    expect(hasLiveCourseAccess([NOT_YET], NOW)).toBe(false);
  });

  it("is true when any one of several is open", () => {
    expect(hasLiveCourseAccess([ENDED, OPEN], NOW)).toBe(true);
  });

  it("flips at the exact start and end instants (the end is not inside the window)", () => {
    const window = { starts_at: "2026-12-28T15:00:00Z", ends_at: "2026-12-29T15:00:00Z" };
    expect(hasLiveCourseAccess([window], new Date("2026-12-28T14:59:59Z"))).toBe(false);
    expect(hasLiveCourseAccess([window], new Date("2026-12-28T15:00:00Z"))).toBe(true);
    expect(hasLiveCourseAccess([window], new Date("2026-12-29T14:59:59Z"))).toBe(true);
    expect(hasLiveCourseAccess([window], new Date("2026-12-29T15:00:00Z"))).toBe(false);
  });
});

describe("isCourseOnly", () => {
  it("is true for a cancelled member, one on hiatus and a lead with a course open", () => {
    for (const status of ["cancelled", "on_hiatus", "lead"]) {
      expect(isCourseOnly({ status, staffRole: null }, [OPEN], NOW)).toBe(true);
    }
    expect(isCourseOnly({ status: "cancelled" }, [LIFETIME], NOW)).toBe(true);
  });

  it("is false without a course open, an expired one included", () => {
    expect(isCourseOnly({ status: "cancelled" }, undefined, NOW)).toBe(false);
    expect(isCourseOnly({ status: "on_hiatus" }, [ENDED], NOW)).toBe(false);
  });

  it("is false for an active member, whatever they have bought", () => {
    expect(isCourseOnly({ status: "active" }, [OPEN], NOW)).toBe(false);
  });

  it("is false for staff, whatever their status", () => {
    expect(isCourseOnly({ status: "cancelled", staffRole: "assistant" }, [OPEN], NOW)).toBe(false);
  });
});

describe("courseOnlyMayOpen", () => {
  const ME = "mbr_AAAAAAAAAAA1";

  it("opens courses, settings, their own profile and the help and legal pages", () => {
    for (const path of ["/courses", "/courses/the-180-program/lessons/abc?comment=x", "/settings", "/settings/", "/members/" + ME, `/members/${ME}?tab=books`, "/help", "/privacy", "/security", "/compliance"]) {
      expect(courseOnlyMayOpen(path, ME), path).toBe(true);
    }
  });

  it("sends everything else home, including other members' profiles and look-alike prefixes", () => {
    for (const path of ["/dashboard", "/chat", "/my-prickles", "/members", "/members/mbr_AAAAAAAAAAA2", `/members/${ME}x`, "/bookshelf", "/projects", "/coursesx", "/settings-old", "/notifications", "/"]) {
      expect(courseOnlyMayOpen(path, ME), path).toBe(false);
    }
  });

  it("names the courses page as home, and that home is open", () => {
    expect(COURSE_ONLY_HOME).toBe("/courses");
    expect(courseOnlyMayOpen(COURSE_ONLY_HOME, ME)).toBe(true);
  });
});
