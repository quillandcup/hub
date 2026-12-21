import { GALLERY_ENTRIES } from "@/lib/gallery/registry";
import { optionShownOn } from "@/lib/gallery/entry-types";
import { frameUrl, type GalleryDevice } from "@/lib/gallery/view-state";
import { checkPage, expect, test } from "../fixtures";

/**
 * Page checks for the Demo gallery (`/admin/gallery`, docs/product/DEMO_AND_HELP.md, "The Demo gallery"), with no screenshots and no
 * tag, so the nightly runs it at every size and colour scheme. For each persona of each entry it checks:
 *  - the viewer page with that persona chosen (the frame inside it is checked too: axe goes into frames);
 *  - the frame page on its own, at every step, in the colour scheme of the run. On its own the component fills the run's real
 *    viewport, so a phone project checks the phone layout and a desktop project the desktop one, which the viewer's fixed frame sizes
 *    would not do.
 * The data is committed fixtures, so nothing here depends on the seed. Motion is reduced so each step is checked in its end state
 * (a count that is still running up, or a part that has not faded in, reads as the wrong contrast).
 */
test.beforeEach(async ({ page, context }) => {
  await context.clearCookies();
  await page.emulateMedia({ reducedMotion: "reduce" });
});

for (const entry of GALLERY_ENTRIES) {
  for (const persona of entry.personas) {
    test(`${entry.title}: ${persona.label}`, async ({ page, signInAs }, testInfo) => {
      await signInAs("admin");
      const theme = testInfo.project.use.colorScheme === "dark" ? "dark" : "light";

      await page.goto(`/admin/gallery?entry=${entry.id}&persona=${persona.id}&theme=${theme}`);
      await expect(page.getByRole("heading", { name: "Demo gallery" })).toBeVisible();
      await expect(page.locator("iframe")).toBeVisible();
      await checkPage(page, testInfo, `viewer-${entry.id}-${persona.id}`);

      for (const [step, label] of persona.steps.entries()) {
        // Every combination the controls make: each choice of the entry's options that shows on this step (push on each platform), and, for an entry that has controls, the device (Slack is a window on a desktop and the phone app on a phone).
        const shown = (entry.options ?? []).filter((o) => optionShownOn(o, label));
        const combos = shown.reduce<Record<string, string>[]>((acc, o) => acc.flatMap((c) => o.choices.map((choice) => ({ ...c, [o.id]: choice.id }))), [{}]);
        const devices: GalleryDevice[] = entry.options ? ["desktop", "phone"] : ["desktop"];
        for (const device of devices) {
          for (const options of combos) {
            await page.goto(frameUrl({ entry: entry.id, persona: persona.id, step: String(step), theme, device, options }));
            await expect(page.getByRole("group", { name: `${step + 1} of ${persona.steps.length}` })).toBeVisible();
            const where = [device, ...Object.values(options)].join("-");
            await checkPage(page, testInfo, `frame-${entry.id}-${persona.id}-${label.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}-${where}`);
          }
        }
      }
    });
  }
}

test("the viewer switches persona and device without leaving the page", async ({ page, signInAs }, testInfo) => {
  await signInAs("admin");
  await page.goto("/admin/gallery");
  const [entry] = GALLERY_ENTRIES;
  const other = entry.personas[1];
  await page.getByLabel("Persona").selectOption(other.id);
  await expect(page.getByText(other.description)).toBeVisible();
  await page.getByRole("group", { name: "Device" }).getByRole("button", { name: "Phone" }).click();
  await expect(page.locator("iframe")).toHaveAttribute("style", /width: \d+px/);
  await checkPage(page, testInfo, `viewer-${entry.id}-${other.id}-phone-frame`);
});
