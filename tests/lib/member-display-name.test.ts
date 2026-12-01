import { describe, it, expect } from "vitest";
import { getMemberDisplayName } from "@/lib/member-display-name";

describe("getMemberDisplayName", () => {
  it("returns the pen name when display_name is set", () => {
    expect(getMemberDisplayName({ name: "Wren Bramblewood", display_name: "Ivy Larkspur" })).toBe(
      "Ivy Larkspur"
    );
  });

  it("falls back to the legal name when display_name is null", () => {
    expect(getMemberDisplayName({ name: "Wren Bramblewood", display_name: null })).toBe(
      "Wren Bramblewood"
    );
  });

  it("falls back to the legal name when display_name is blank", () => {
    expect(getMemberDisplayName({ name: "Wren Bramblewood", display_name: "   " })).toBe(
      "Wren Bramblewood"
    );
  });

  it("falls back to the legal name when display_name is undefined", () => {
    expect(getMemberDisplayName({ name: "Wren Bramblewood" })).toBe("Wren Bramblewood");
  });
});
