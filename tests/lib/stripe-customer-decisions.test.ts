import { describe, it, expect } from "vitest";
import { cleanDecisionNote, DECISION_NOTE_MAX, isNotMemberReason, notMemberProblem, NOT_MEMBER_REASONS, NOT_MEMBER_REASON_LABELS } from "@/lib/stripe-customer-decisions";

describe("not-a-member decisions", () => {
  it("knows the fixed set of reasons, each with a label", () => {
    expect(NOT_MEMBER_REASONS).toEqual(["test", "deleted_no_activity", "one_off_buyer", "other"]);
    for (const reason of NOT_MEMBER_REASONS) {
      expect(isNotMemberReason(reason)).toBe(true);
      expect(NOT_MEMBER_REASON_LABELS[reason]).toBeTruthy();
    }
    expect(isNotMemberReason("nonsense")).toBe(false);
    expect(isNotMemberReason(undefined)).toBe(false);
  });

  it("trims a note and treats a blank one as none", () => {
    expect(cleanDecisionNote("  a trial  ")).toBe("a trial");
    expect(cleanDecisionNote("   ")).toBeNull();
    expect(cleanDecisionNote(null)).toBeNull();
    expect(cleanDecisionNote(undefined)).toBeNull();
  });

  it("accepts a reason alone, and asks for a note only for 'other'", () => {
    expect(notMemberProblem("test", null)).toBeNull();
    expect(notMemberProblem("one_off_buyer", "")).toBeNull();
    expect(notMemberProblem("other", "  ")).toMatch(/note/);
    expect(notMemberProblem("other", "A partner's own test")).toBeNull();
  });

  it("refuses an unknown reason and a note past the limit", () => {
    expect(notMemberProblem("nonsense", null)).toMatch(/Choose why/);
    expect(notMemberProblem("test", "x".repeat(DECISION_NOTE_MAX))).toBeNull();
    expect(notMemberProblem("test", "x".repeat(DECISION_NOTE_MAX + 1))).toMatch(new RegExp(String(DECISION_NOTE_MAX)));
  });
});
