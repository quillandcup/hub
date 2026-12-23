import { describe, it, expect } from "vitest";
import { canStartDirectMessage } from "@/lib/chat/can-message";

describe("canStartDirectMessage", () => {
  it("is offered to a member", () => {
    expect(canStartDirectMessage({ isSudo: false })).toBe(true);
  });

  it("is never offered in sudo, which is read-only", () => {
    expect(canStartDirectMessage({ isSudo: true })).toBe(false);
  });
});
