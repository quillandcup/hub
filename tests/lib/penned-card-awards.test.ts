import { describe, expect, it } from "vitest";
import { awardDetail, awardText } from "@/lib/penned-card-awards";
import { awardBandStyle, awardStackStyle, portraitAwardBand, portraitAwardStack } from "@/lib/penned-card-layout";

describe("awardDetail", () => {
  it("is the placement, then the work in curly quotes", () => {
    expect(awardDetail("Finalist", "Whispers of War", 60)).toBe("Finalist · “Whispers of War”");
  });
  it("is either alone when the other is missing, and null when both are", () => {
    expect(awardDetail("Finalist", "", 60)).toBe("Finalist");
    expect(awardDetail("", "Whispers of War", 60)).toBe("“Whispers of War”");
    expect(awardDetail("  ", "", 60)).toBeNull();
  });
  it("drops the work first when both do not fit, and cuts what is left with an ellipsis, never mid-quote", () => {
    expect(awardDetail("Finalist", "Whispers of War", 20)).toBe("Finalist");
    expect(awardDetail("Honorable Mention in a Category", "W", 12)).toBe("Honorable M\u2026");
    expect(awardDetail("", "Whispers of War", 10)).toBe("“Whisper…”");
    for (const n of [1, 2, 3, 8, 20]) expect((awardDetail("Placement text", "A work title", n) ?? "").length).toBeLessThanOrEqual(Math.max(n, 3));
  });
});

describe("awardText", () => {
  const award = { name: "Military Writers Society of America", placement: "Finalist", work: "Whispers of War" };
  const style = { size: 30, perLine: 40, lines: 2, detailSize: 22, detailPerLine: 50, budget: 100 };
  it("gives the name and the second line when there is room", () => {
    expect(awardText(award, style)).toEqual({ name: [award.name], detail: "Finalist · “Whispers of War”" });
  });
  it("gives up the second line first when a long name takes all its lines", () => {
    const long = { ...award, name: "The Extraordinarily Long Award For Outstanding Achievement In Speculative Fiction" };
    const tight = { ...style, perLine: 30, budget: 90 };
    const text = awardText(long, tight);
    expect(text.name).toHaveLength(2);
    expect(text.detail).toBeNull();
    expect(awardText(long, { ...tight, budget: 140 }).detail).not.toBeNull();
  });
  it("has no second line when the style has none or the award has nothing to say", () => {
    expect(awardText(award, { ...style, detailSize: 0 }).detail).toBeNull();
    expect(awardText({ name: "Golden Quill", placement: "", work: "" }, style).detail).toBeNull();
  });
});

describe("the second line in each layout", () => {
  const long = { name: "The Extraordinarily Long Award For Outstanding Achievement In Speculative Fiction", placement: "Finalist", work: "Whispers of War" };
  it("shows on the wide band for one or two awards and not for three, which are too narrow", () => {
    expect(awardBandStyle(1).detailSize).toBeGreaterThan(0);
    expect(awardBandStyle(2).detailSize).toBeGreaterThan(0);
    expect(awardBandStyle(3).detailSize).toBe(0);
    expect(awardText({ ...long, name: "Golden Quill" }, awardBandStyle(1)).detail).not.toBeNull();
    expect(awardText(long, awardBandStyle(2)).detail).toBeNull();
  });
  it("shows on every portrait row, and on the stacked awards, as long as the name leaves room", () => {
    for (const n of [1, 2, 3]) {
      expect(awardText({ ...long, name: "Golden Quill" }, portraitAwardBand(n)).detail).not.toBeNull();
      expect(awardText(long, portraitAwardStack(n)).detail).not.toBeNull();
      expect(awardText(long, awardStackStyle(n)).detail).not.toBeNull();
    }
  });
  it("never lets the text of a portrait row grow past its row", () => {
    for (const n of [1, 2, 3]) {
      const s = portraitAwardBand(n);
      const t = awardText(long, s);
      const height = Math.round(s.size * 1.12) * t.name.length + (t.detail ? Math.round(s.detailSize * 1.3) : 0);
      expect(height).toBeLessThanOrEqual(s.rowHeight);
    }
  });
});
