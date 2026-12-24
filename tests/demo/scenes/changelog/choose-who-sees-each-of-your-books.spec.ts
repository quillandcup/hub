import { expect, shot, test } from "../../fixtures";

/** Screenshot for "Choose who can see each of your books": My Writing, Books, with the lock, house or globe beside each book. */
test("a member sees who can see each book @changelog", async ({ page, signInAs }, testInfo) => {
  await signInAs("member");
  await page.goto("/projects/books");
  await expect(page.getByRole("heading", { name: "My Writing", level: 1 })).toBeVisible();
  await page.waitForLoadState("networkidle");
  // The "Penned is ready" banner is not what this picture is about.
  const banner = page.getByRole("button", { name: "Dismiss" });
  if (await banner.isVisible()) await banner.click();
  await shot(page, testInfo, "my-books");
});
