import { expect, shot, test } from "../../fixtures";

/** Screenshot for "Upload your own photo": the photo area of Settings, Profile, with where the picture comes from and the upload button. */
test("a member sees their photo area in Settings @changelog", async ({ page, signInAs }, testInfo) => {
  await signInAs("member");
  await page.goto("/settings/profile");
  const upload = page.getByRole("button", { name: /Upload a photo|Replace photo/ });
  await expect(upload).toBeVisible();
  await page.getByRole("button", { name: "Dismiss" }).click();
  await upload.scrollIntoViewIfNeeded();
  await shot(page, testInfo, "profile-photo");
});
