import { expect, shot, test } from "../../fixtures";

/** Screenshot for the changelog entry "See your time in prickles": the card at the top of Attendance History, by month. */
test("a member sees their time in prickles by month @changelog", async ({ page, signInAs }, testInfo) => {
  await signInAs("host");
  await page.goto("/my-prickles/history");
  await page.waitForLoadState("networkidle");
  const card = page.locator("section", { has: page.getByRole("heading", { name: "Your time in prickles" }) });
  await expect(card).toBeVisible();
  await card.getByLabel("Group by").selectOption("month");
  await expect(card.locator(".recharts-bar-rectangle").first()).toBeVisible();
  await card.scrollIntoViewIfNeeded();
  await shot(page, testInfo, "time-in-prickles", { element: card });
});
