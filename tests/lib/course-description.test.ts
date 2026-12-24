import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { plainDescription } from "@/lib/courses/excerpt";

describe("plainDescription", () => {
  it("turns Kajabi's HTML into paragraphs of plain text", () => {
    const html = "<h3>Your Story.</h3>\r\n\r\nWe&#39;re writers.<br />\r\n<br />\r\n\r\n<h3>Next</h3>\r\n\r\n\u200bMore &amp; more.";
    expect(plainDescription(html)).toBe("Your Story.\n\nWe're writers.\n\nNext\n\nMore & more.");
  });

  it("leaves plain text alone, including a bare less-than sign", () => {
    expect(plainDescription("Drafts < 50k words.\nSecond line.")).toBe("Drafts < 50k words.\nSecond line.");
  });

  it("is null when there is nothing to say", () => {
    for (const empty of [null, undefined, "", "<p> </p>", "<br/>"]) expect(plainDescription(empty)).toBeNull();
  });

  it("never leaves a tag behind", () => {
    const piece = fc.oneof(fc.string(), fc.constantFrom("<", ">", "</p>", "<br>", "<script", "<b>", "/", "a", "\n"));
    fc.assert(
      fc.property(fc.array(piece, { maxLength: 20 }), (pieces) => {
        expect(plainDescription(pieces.join("")) ?? "").not.toMatch(/<[a-z\/!][^<>]*>/i);
      }),
      { numRuns: 300 }
    );
  });
});
