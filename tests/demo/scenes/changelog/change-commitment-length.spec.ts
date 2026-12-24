import { expect, shot, test } from "../../fixtures";

/** Screenshots for "Change how long a commitment runs": the Commitments tab with the Change length button, and the weeks picker it opens. */
test("a member changes how long a commitment runs @changelog", async ({ page, signInAs }, testInfo) => {
  await signInAs("member");
  await page.goto("/my-prickles/commitments");
  const change = page.getByRole("button", { name: "Change length" }).first();
  await expect(change).toBeVisible();
  // The "Penned is ready" banner is not what these pictures are about.
  await page.getByRole("button", { name: "Dismiss" }).click();
  await expect(page.getByText("Penned is ready")).toBeHidden();
  await shot(page, testInfo, "commitments");

  await change.click();
  await expect(page.getByLabel("Weeks").first()).toBeVisible();
  await shot(page, testInfo, "change-length");
});
