import { expect, shot, test } from "../../fixtures";

/** Screenshot for the changelog entry "fold-away-other-works-and-hibernating": run on demand with `pnpm changelog:capture fold-away-other-works-and-hibernating`. */
test("a member folds up Other works @changelog", async ({ page, signInAs }, testInfo) => {
  await signInAs("member");
  await page.goto("/projects");
  const heading = page.getByRole("heading", { name: "Other works" });
  await heading.scrollIntoViewIfNeeded();
  await expect(heading).toBeVisible();
  await shot(page, testInfo, "other-works-open");
  await heading.click();
  await expect(page.getByRole("button", { name: "Add a work that is not listed here" })).toBeHidden();
  await shot(page, testInfo, "other-works-minimized");
});
