import { expect, shot, test } from "../../fixtures";

/** Screenshot for "Tags you type turn into pills": the Log progress form with three tags turned into pills. */
test("a member adds tags to a progress entry @changelog", async ({ page, signInAs }, testInfo) => {
  await signInAs("member");
  await page.goto("/projects");
  await page.getByRole("button", { name: "Dismiss" }).click();
  await expect(page.getByText("Penned is ready")).toBeHidden();
  await page.getByRole("button", { name: "+ Log progress" }).first().click();
  const form = page.getByRole("dialog");
  await expect(form).toBeVisible();
  const tags = form.getByLabel("Tags");
  await tags.fill("editing");
  await tags.press("Enter");
  await tags.fill("chapter 3");
  await tags.press("Enter");
  await tags.fill("morning pages");
  await tags.press("Tab");
  await expect(form.getByRole("button", { name: /Remove/i }).first()).toBeVisible();
  await tags.scrollIntoViewIfNeeded();
  await shot(page, testInfo, "tag-pills");
});
