import { giveProjectYearProgress } from "../../db";
import { expect, shot, test } from "../../fixtures";

/** Screenshot for the changelog entry "See your year in a project's stats": bars per month for this year. */
test("a member sees a project's stats by month this year @changelog", async ({ page, signInAs }, testInfo) => {
  await giveProjectYearProgress("member", "demo-lighthouse");
  await signInAs("member");
  await page.goto("/projects");
  await page.waitForLoadState("networkidle");
  await page.getByRole("link", { name: /The Lighthouse Bakery Murders/ }).first().click();
  await page.waitForLoadState("networkidle");
  const card = page.locator("div.rounded-lg", { has: page.getByRole("heading", { name: "Stats", exact: true }) }).last();
  await expect(card).toBeVisible();
  await card.getByLabel("Chart type").selectOption("month");
  await card.getByLabel("Date range").selectOption("year");
  await expect(card.locator(".recharts-bar-rectangle").first()).toBeVisible();
  await card.scrollIntoViewIfNeeded();
  await shot(page, testInfo, "project-stats", { element: card });
});
