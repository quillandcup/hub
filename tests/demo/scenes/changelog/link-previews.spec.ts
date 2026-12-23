import { expect, shot, test } from "../../fixtures";
import { frameUrl } from "@/lib/gallery/view-state";

/**
 * Screenshot for the changelog entry "Cleaner previews for Hub links": the Demo gallery's own Slack card for the site's defaults
 * (`/admin/gallery/frame/link-preview-site`, version "login", step 0 = Slack; docs/product/DEMO_AND_HELP.md, "The Demo gallery"),
 * signed in as staff. The gallery draws the card from the same tags the pages build, so the changelog picture and the viewer cannot
 * differ, and the gallery scene already checks this frame page at every size and colour scheme, so the checks are off here.
 */
test.use({ autoPageChecks: false });
test.use({ viewport: { width: 1000, height: 800 }, isMobile: false, hasTouch: false });

test("a Hub link shared in Slack @changelog", async ({ page, signInAs }, testInfo) => {
  await signInAs("admin");
  await page.emulateMedia({ reducedMotion: "reduce" });
  const theme = testInfo.project.use.colorScheme === "dark" ? "dark" : "light";
  await page.goto(frameUrl({ entry: "link-preview-site", persona: "login", step: "0", theme, device: "desktop" }));
  await expect(page.locator("[data-frame]")).toBeVisible();
  await expect(page.locator("[data-frame] img").first()).toBeVisible();
  await shot(page, testInfo, "slack-link-preview", { element: page.locator("[data-frame]"), checks: false });
});
