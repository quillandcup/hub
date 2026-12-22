/**
 * The images a browser push names: one pair of constants, repeated as fallbacks in the static service worker, and both files exist as
 * the platform needs them.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { PUSH_BADGE, PUSH_ICON } from "@/lib/push-icons";
import { PUSH_BADGE_BY_STYLE, PUSH_ICON_BY_STYLE } from "@/lib/gallery/notification-channels";

const publicFile = (p: string) => path.resolve(__dirname, "../../public", p.replace(/^\//, ""));

describe("push icons", () => {
  it("are the fallbacks public/sw.js names, which it cannot import", () => {
    const worker = readFileSync(publicFile("/sw.js"), "utf8");
    expect(/const DEFAULT_ICON = "([^"]+)"/.exec(worker)?.[1]).toBe(PUSH_ICON);
    expect(/const DEFAULT_BADGE = "([^"]+)"/.exec(worker)?.[1]).toBe(PUSH_BADGE);
  });

  it("are files in public/, the badge a 96px PNG with an alpha channel", () => {
    expect(existsSync(publicFile(PUSH_ICON))).toBe(true);
    const png = readFileSync(publicFile(PUSH_BADGE));
    expect(png.subarray(1, 4).toString()).toBe("PNG");
    // IHDR: width, height, bit depth, colour type (6 = RGBA).
    expect(png.readUInt32BE(16)).toBe(96);
    expect(png.readUInt32BE(20)).toBe(96);
    expect(png[25]).toBe(6);
  });

  it("draw in the gallery as the payload names them where the platform shows them", () => {
    expect(PUSH_ICON_BY_STYLE.android).toBe(PUSH_ICON);
    expect(PUSH_ICON_BY_STYLE.computer).toBe(PUSH_ICON);
    expect(PUSH_BADGE_BY_STYLE).toEqual({ android: PUSH_BADGE });
  });
});
