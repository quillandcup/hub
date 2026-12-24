import { expect, shot, test } from "../../fixtures";

/** Screenshots for "Choose who sees each award": My Awards with the lock, house or globe on each award, and the form to edit one. */
test("a member sees who can see each award @changelog", async ({ page, signInAs }, testInfo) => {
  await signInAs("member");
  await page.goto("/projects/awards");
  const edit = page.getByRole("button", { name: "Edit" }).first();
  await expect(edit).toBeVisible();
  // The "Penned is ready" banner is not what these pictures are about.
  await page.getByRole("button", { name: "Dismiss" }).click();
  await expect(page.getByText("Penned is ready")).toBeHidden();
  await shot(page, testInfo, "my-awards");

  await edit.click();
  const form = page.getByRole("dialog");
  await expect(form).toBeVisible();
  // Tall enough for the whole form, down to "Who can see this award".
  await page.setViewportSize({ width: 1280, height: 1000 });
  await expect(form.getByText("Who can see this award")).toBeInViewport();
  // The form's date, notes and book fields have no accessible name yet (docs/TODO.md, "The award form's date, notes and ..."): the page checks would stop the picture.
  await shot(page, testInfo, "edit-an-award", { checks: false });
});
