import { expect, shot, test } from "../../fixtures";
import { SLACK_HOME_ENTRY_ID } from "@/lib/gallery/slack-home";
import { frameUrl } from "@/lib/gallery/view-state";

/**
 * Screenshot for the changelog entry "Sign in to the Hub from Slack": the Demo gallery's own "Slack Home tab" frame
 * (`/admin/gallery/frame/slack-home-tab`, docs/product/DEMO_AND_HELP.md, "The Demo gallery"), signed in as staff. The demo stack has no Slack
 * workspace, so the gallery draws the app's real Home tab blocks (`buildSlackSignInBlocks()`) with an invented link and code. The
 * gallery scene already checks this frame page at every size and colour scheme, so the checks are off here.
 */
test.use({ autoPageChecks: false });
test.use({ viewport: { width: 1000, height: 800 }, isMobile: false, hasTouch: false });

test("the Slack Home tab with the sign-in button @changelog", async ({ page, signInAs }, testInfo) => {
  await signInAs("admin");
  await page.emulateMedia({ reducedMotion: "reduce" });
  const theme = testInfo.project.use.colorScheme === "dark" ? "dark" : "light";
  await page.goto(frameUrl({ entry: SLACK_HOME_ENTRY_ID, persona: "signed-in", step: "0", theme, device: "desktop" }));
  await expect(page.locator("[data-frame]")).toBeVisible();
  await expect(page.getByText("Open Hedgie Hub").first()).toBeVisible();
  await shot(page, testInfo, "slack-home-sign-in", { element: page.locator("[data-frame]"), checks: false });
});
