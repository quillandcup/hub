import { describe, expect, it } from "vitest";
import { colors } from "../../supabase/emails/layout";

/** WCAG relative luminance and contrast ratio of two #rrggbb colours. */
function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

describe("the email text colours", () => {
  // The Demo gallery's page checks (axe) read the real email and fail text under 4.5:1; members read it on a phone in daylight.
  it("keep the small grey text readable on the card and on the page behind it", () => {
    for (const text of [colors.mutedText, colors.footerText, colors.bodyText, colors.accent]) {
      expect(contrast(text, colors.card), `${text} on the card`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(text, colors.bg), `${text} on the page`).toBeGreaterThanOrEqual(4.5);
    }
  });
});
