import { expect, shot, test } from "../../fixtures";

/** Screenshot for "Find verified service providers in the Hub": the page under Explore. */
test("a member opens the verified service providers page @changelog", async ({ page, signInAs }, testInfo) => {
  await signInAs("member");
  await page.goto("/verified-service-providers");
  await expect(page.getByRole("heading", { name: "Verified Service Providers", level: 1 })).toBeVisible();
  await page.getByRole("button", { name: "Dismiss" }).click();
  await expect(page.getByText("Penned is ready")).toBeHidden();
  await shot(page, testInfo, "verified-service-providers");
});
