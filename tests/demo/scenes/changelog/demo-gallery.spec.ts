import { expect, shot, test } from "../../fixtures";

/** Screenshot for "Demo gallery: see what members see, in every state" (staff): the gallery open on the year in review story. */
test("staff open the Demo gallery @changelog", async ({ page, signInAs }, testInfo) => {
  await signInAs("admin");
  await page.goto("/admin/gallery");
  await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
  await page.waitForLoadState("networkidle");
  await shot(page, testInfo, "gallery");
});
