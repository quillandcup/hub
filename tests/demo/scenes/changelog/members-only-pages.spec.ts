import { expect, shot, test } from "../../fixtures";

/**
 * Screenshot for "Limit a page to signed-in members" (staff): the page's Details with "Who can see it" set to signed-in members.
 * The page is the demo's invented Verified Service Providers page (`seedServiceProvidersPage`, tests/demo/member-content-seed.ts).
 */
test("staff limit a page to signed-in members @changelog", async ({ page, signInAs }, testInfo) => {
  await signInAs("admin");
  await page.goto("/admin/pages/verified-service-providers");
  await page.getByRole("button", { name: "Details" }).click();
  const who = page.getByLabel("Who can see it");
  await expect(who).toBeVisible();
  await expect(who).toHaveValue("members");
  // The page editor (Puck) is not covered by the page checks yet and reports its own findings (docs/TODO.md, "The page editor has page-check findings"): they are not about this panel.
  await shot(page, testInfo, "who-can-see-it", { checks: false });
});
