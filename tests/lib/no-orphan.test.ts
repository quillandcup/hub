import { describe, expect, it } from "vitest";
import { ORPHAN_WORD_MAX, noOrphan } from "@/lib/no-orphan";

const NBSP = " ";

describe("noOrphan", () => {
  it("joins the last two words so a short one is never alone on the last line", () => {
    expect(noOrphan("You did the hard part because of it.")).toBe(`You did the hard part because of${NBSP}it.`);
  });

  it("leaves one word, and nothing, as it is", () => {
    expect(noOrphan("Hello")).toBe("Hello");
    expect(noOrphan("")).toBe("");
    expect(noOrphan("   ")).toBe("   ");
  });

  it("joins the only two words of a two-word text", () => {
    expect(noOrphan("Well earned.")).toBe(`Well${NBSP}earned.`);
  });

  it("keeps the punctuation with its word", () => {
    expect(noOrphan("Take a bow, you earned it!")).toBe(`Take a bow, you earned${NBSP}it!`);
    expect(noOrphan("Wow, “yes.”")).toBe(`Wow,${NBSP}“yes.”`);
  });

  it("is a no-op when the last two words are already joined, so doing it twice changes nothing", () => {
    const once = noOrphan("Written because of it.");
    expect(noOrphan(once)).toBe(once);
    expect(noOrphan(`already${NBSP}joined`)).toBe(`already${NBSP}joined`);
  });

  it("leaves a last word long enough to stand alone", () => {
    const long = "x".repeat(ORPHAN_WORD_MAX + 1);
    expect(noOrphan(`A line that ends with ${long}`)).toBe(`A line that ends with ${long}`);
    const edge = "x".repeat(ORPHAN_WORD_MAX);
    expect(noOrphan(`A line that ends with ${edge}`)).toBe(`A line that ends with${NBSP}${edge}`);
  });

  it("keeps the text itself the same once the spaces are read as spaces, and any trailing space", () => {
    const text = "Over 41 days, across 3 projects. All told, that is a whole novel's worth.";
    expect(noOrphan(text).replace(/ /g, " ")).toBe(text);
    expect(noOrphan("Well earned. ")).toBe(`Well${NBSP}earned. `);
  });

  it("works across a line break between the last two words", () => {
    expect(noOrphan("one\ntwo")).toBe(`one${NBSP}two`);
  });
});
