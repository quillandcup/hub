import { GALLERY_ENTRIES } from "@/lib/gallery/registry";
import { linkPreviewDef, linkPreviewSample } from "@/lib/gallery/link-preview-samples";
import { optionShownOn } from "@/lib/gallery/entry-types";
import { frameUrl, type GalleryDevice } from "@/lib/gallery/view-state";
import { LINK_PREVIEW_SECTION } from "@/lib/gallery/link-preview-samples";
import { ogTagsEarly } from "@/lib/link-previews/checks";
import { parsePagePreview } from "@/lib/chat/link-preview-html";
import { shareView } from "@/lib/link-previews/resolve";
import { checkPage, expect, test } from "../fixtures";

/** How the frame is asked to draw a step for a device: the device and, for a phone or tablet, the model (a push follows both). */
interface Look {
  device: GalleryDevice;
  model?: string;
}
const DESKTOP: Look = { device: "desktop" };
const PHONE: Look = { device: "phone" };
/** A browser push is drawn in three looks by the device and model (iOS, Android, computer): one model for each, on the device that has it. */
const PUSH_LOOKS: Look[] = [DESKTOP, { device: "phone", model: "iPhone 17" }, { device: "phone", model: "Samsung Galaxy S25" }, { device: "tablet", model: "iPad" }, { device: "tablet", model: "Surface Pro" }];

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

      // An entry with no steps (a Supabase Auth email) is one view.
      for (const [step, label] of (persona.steps.length ? persona.steps : ["View"]).entries()) {
        // Every combination the controls make: each choice of the entry's options that shows on this step (In the Hub on each surface), and, for an entry that has controls, the device (Slack is a window on a desktop and the phone app on a phone, a push follows the model).
        const shown = (entry.options ?? []).filter((o) => optionShownOn(o, label));
        const combos = shown.reduce<Record<string, string>[]>((acc, o) => acc.flatMap((c) => o.choices.map((choice) => ({ ...c, [o.id]: choice.id }))), [{}]);
        // A Link previews entry draws Slack as its window and as the phone app; the other platforms fill the run's own viewport, so a phone project checks them on a phone.
        const looks: Look[] = label === "Push" ? PUSH_LOOKS : entry.options || (entry.section === LINK_PREVIEW_SECTION && label === "Slack") ? [DESKTOP, PHONE] : [DESKTOP];
        for (const { device, model } of looks) {
          for (const options of combos) {
            await page.goto(frameUrl({ entry: entry.id, persona: persona.id, step: String(step), theme, device, model, options }));
            await expect(page.getByRole("group", { name: `${step + 1} of ${persona.steps.length || 1}` })).toBeVisible();
            const where = [device, model?.toLowerCase().replace(/[^a-z0-9]+/g, "-"), ...Object.values(options)].filter(Boolean).join("-");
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

/**
 * The head the running app really serves, for the pages that need no data: the Open Graph tags come early (an Instagram DM is reported to
 * read only the first megabyte, from a third-party guide) and the Hub's reader finds what the gallery says it would. The gallery's cards
 * are drawn from the same builders through `shareView`, which follows Next's own merge; this is the check that it still does.
 */
test("the heads the app serves for /login and /penned/share are what the gallery draws", async ({ request }) => {
  const served = async (path: string) => {
    const response = await request.get(path);
    expect(response.ok(), path).toBe(true);
    const html = await response.text();
    expect(ogTagsEarly(html), path).toMatchObject({ ok: true });
    return parsePagePreview(html, new URL(path, response.url()).href);
  };
  const login = await served("/login");
  const expectedLogin = shareView({ title: "Login" }, "https://hub.example.com/login").read;
  expect({ title: login.title, description: login.description }).toEqual({ title: expectedLogin.title, description: expectedLogin.description });
  expect(login.imageUrl ?? "").toContain("/opengraph-image.jpg");

  const penned = await served("/penned/share");
  const sample = linkPreviewSample(linkPreviewDef("link-preview-penned")!, "generic");
  if (sample.kind !== "page") throw new Error("the year card is a page");
  const expectedPenned = shareView(sample.metadata, sample.pageUrl).read;
  expect({ title: penned.title, description: penned.description, siteName: penned.siteName }).toEqual({ title: expectedPenned.title, description: expectedPenned.description, siteName: expectedPenned.siteName });
  expect(penned.imageUrl ?? "").toContain("/api/penned/card");
});
