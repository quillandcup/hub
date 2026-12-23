import { readFileSync, statSync } from "node:fs";
import { describe, expect, it } from "vitest";

// The announcement picture (docs/product/PENNED.md, "Announcing it"), built by scripts/build-penned-gift.ts.
describe("public/penned/gift.gif", () => {
  it("is a GIF under 1.5 MB, and a 1000 by 520 one", () => {
    const file = "public/penned/gift.gif";
    const bytes = readFileSync(file);
    expect(bytes.subarray(0, 6).toString("latin1")).toBe("GIF89a");
    expect(statSync(file).size).toBeLessThan(1.5 * 1024 * 1024);
    expect([bytes.readUInt16LE(6), bytes.readUInt16LE(8)]).toEqual([1000, 520]);
  });
});
