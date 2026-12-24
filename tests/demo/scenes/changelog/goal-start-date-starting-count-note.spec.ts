import { expect, shot, test } from "../../fixtures";

/**
 * Screenshot for "A goal with a start date now says when your starting words aren't counted": a goal on a project that began
 * with 8,000 words (seeded in tests/demo/member-content-seed.ts), with the note under its progress bar.
 */
test("a goal with a start date shows the starting-count note @changelog", async ({ page, signInAs }, testInfo) => {
  await signInAs("member");
  await page.goto("/projects");
  await page.getByRole("link", { name: /The Lighthouse Bakery Murders/ }).first().click();
  await expect(page.getByRole("heading", { name: /The Lighthouse Bakery Murders/ }).first()).toBeVisible();
  const note = page.getByText(/aren't counted because this goal is for what you log/).first();
  await expect(note).toBeVisible();
  await page.getByRole("button", { name: "Dismiss" }).click();
  await note.scrollIntoViewIfNeeded();
  await shot(page, testInfo, "goal-note");
});
