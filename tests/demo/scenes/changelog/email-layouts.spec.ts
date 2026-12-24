import { expect, shot, test } from "../../fixtures";

/** Screenshot for "Start a marketing email from a layout, and keep your own" (staff): a new email opens at the layout picker. */
test("staff pick a layout for a new email @changelog", async ({ page, signInAs }, testInfo) => {
  await signInAs("admin");
  await page.goto("/admin/email");
  const picker = page.getByRole("region", { name: "Choose a layout" });
  await expect(picker).toBeVisible();
  await expect(picker.getByText(/Plain letter/).first()).toBeVisible();
  await shot(page, testInfo, "layout-picker");
});
