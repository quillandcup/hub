/**
 * How the Demo gallery draws a browser push: the look follows the device pill and the model picker (there is no control of its own),
 * and the icon is the one the browser takes for the app, which the layout and the manifest name.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { MODELS_BY_CLASS, PHONE_MODELS, PUSH_STYLE_BY_MODEL, TABLET_MODELS, pushStyleFor } from "@/app/(admin)/admin/pages/[slug]/devices";
import manifest from "@/app/manifest";
import { PUSH_ICON_BY_STYLE } from "@/lib/gallery/notification-channels";

describe("the push look of a device model", () => {
  it("has a look for every model in the device lists, and none for a model that is gone", () => {
    const names = [...PHONE_MODELS, ...TABLET_MODELS].map((m) => m.name);
    for (const name of names) expect(PUSH_STYLE_BY_MODEL[name], `${name} has no push look: add it to PUSH_STYLE_BY_MODEL in devices.ts`).toBeDefined();
    expect(Object.keys(PUSH_STYLE_BY_MODEL).sort()).toEqual([...names].sort());
  });

  it("gives an iPhone or iPad the iOS look, a Galaxy or Pixel the Android one and a Surface the computer one", () => {
    for (const m of PHONE_MODELS) expect(pushStyleFor("phone", m.name), m.name).toBe(/^iPhone/.test(m.name) ? "ios" : "android");
    for (const m of TABLET_MODELS) expect(pushStyleFor("tablet", m.name), m.name).toBe(/^iPad/.test(m.name) ? "ios" : "computer");
  });

  it("is a computer on a desktop whatever model came along, and starts a phone or tablet on the first model of its class", () => {
    expect(pushStyleFor("desktop")).toBe("computer");
    expect(pushStyleFor("desktop", "Google Pixel 9")).toBe("computer");
    expect(pushStyleFor("phone")).toBe(PUSH_STYLE_BY_MODEL[MODELS_BY_CLASS.phone[0].name]);
    expect(pushStyleFor("phone", "Nokia 3310")).toBe("ios");
    expect(pushStyleFor("tablet")).toBe("ios");
  });
});

describe("the icon a push shows", () => {
  it("is the app's Home Screen icon on iOS, the manifest's install icon on Android and the site icon on a computer, as the layout and manifest name them", () => {
    // The layout is read as text: importing it loads its web fonts, which a unit test cannot.
    const layout = readFileSync(path.resolve(__dirname, "../../src/app/layout.tsx"), "utf8");
    expect(/icons:\s*\{([^}]*)\}/.exec(layout)?.[1]).toMatch(new RegExp(`apple:\\s*['"]${PUSH_ICON_BY_STYLE.ios}['"]`));
    expect(/icons:\s*\{([^}]*)\}/.exec(layout)?.[1]).toMatch(new RegExp(`icon:\\s*['"]${PUSH_ICON_BY_STYLE.computer}['"]`));
    expect(manifest().icons?.map((i) => i.src)).toContain(PUSH_ICON_BY_STYLE.android);
  });
});
