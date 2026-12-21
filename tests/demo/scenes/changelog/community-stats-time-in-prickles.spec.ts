import { expect, shot, test } from "../../fixtures";

/** Screenshot for the staff changelog entry "Time in Prickles on Community Stats": the card, grouped by month. */
test("an admin sees time in prickles on Community Stats @changelog", async ({ page, signInAs }, testInfo) => {
  await signInAs("admin");
  await page.goto("/admin/stats");
  await page.waitForLoadState("networkidle");
  const card = page.locator("section, div", { has: page.getByRole("heading", { name: "Time in Prickles" }) }).last();
  await expect(card).toBeVisible();
  await card.getByLabel("Group by").selectOption("month");
  await expect(card.locator(".recharts-bar-rectangle").first()).toBeVisible();
  await card.scrollIntoViewIfNeeded();
  await shot(page, testInfo, "time-in-prickles", { element: card });
});
