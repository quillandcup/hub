import { describe, expect, it } from "vitest";
import { NAV_DEFAULT, NAV_MAX, NAV_MIN, clampNavWidth, fitScale, parseStoredNavOpen, parseStoredNavWidth, previewScale } from "@/lib/gallery/layout";

describe("the gallery's nav width", () => {
  it("is kept inside the range, and a width that is not a number is the default", () => {
    expect(clampNavWidth(300)).toBe(300);
    expect(clampNavWidth(10)).toBe(NAV_MIN);
    expect(clampNavWidth(5000)).toBe(NAV_MAX);
    expect(clampNavWidth(300.6)).toBe(301);
    expect(clampNavWidth(Number.NaN)).toBe(NAV_DEFAULT);
    expect(clampNavWidth(Number.POSITIVE_INFINITY)).toBe(NAV_DEFAULT);
  });

  it("is read back from storage, with anything unusable as the default and a stale value pulled into range", () => {
    expect(parseStoredNavWidth("320")).toBe(320);
    expect(parseStoredNavWidth(null)).toBe(NAV_DEFAULT);
    expect(parseStoredNavWidth("")).toBe(NAV_DEFAULT);
    expect(parseStoredNavWidth("wide")).toBe(NAV_DEFAULT);
    expect(parseStoredNavWidth("9999")).toBe(NAV_MAX);
    expect(parseStoredNavWidth("-4")).toBe(NAV_MIN);
  });

  it("is open unless it was stored closed", () => {
    expect(parseStoredNavOpen(null)).toBe(true);
    expect(parseStoredNavOpen("1")).toBe(true);
    expect(parseStoredNavOpen("0")).toBe(false);
  });
});

describe("fitting a device to the preview pane", () => {
  const phone = { width: 402, height: 874 };

  it("scales by the tighter side so the whole device shows, leaving the padding around it", () => {
    // 800 high pane, 16px each side: 768 / 874 beats the width ratio.
    expect(fitScale({ width: 1000, height: 800 }, phone)).toBeCloseTo(768 / 874, 6);
    // A narrow, tall pane is limited by its width instead.
    expect(fitScale({ width: 232, height: 2000 }, phone)).toBeCloseTo(200 / 402, 6);
  });

  it("never enlarges a device that already fits", () => {
    expect(fitScale({ width: 2000, height: 2000 }, phone)).toBe(1);
  });

  it("leaves the device at full size until the pane has been measured, or when a size is zero", () => {
    expect(fitScale({ width: 0, height: 0 }, phone)).toBe(1);
    expect(fitScale({ width: 500, height: 0 }, phone)).toBe(1);
    expect(fitScale({ width: 500, height: 500 }, { width: 0, height: 100 })).toBe(1);
  });

  it("stays positive in a pane smaller than its own padding", () => {
    expect(fitScale({ width: 20, height: 20 }, phone)).toBeGreaterThan(0);
  });

  it("is the fitted scale for Fit and 1 for 100%", () => {
    const pane = { width: 1000, height: 800 };
    expect(previewScale("fit", pane, phone)).toBe(fitScale(pane, phone));
    expect(previewScale("full", pane, phone)).toBe(1);
  });
});
