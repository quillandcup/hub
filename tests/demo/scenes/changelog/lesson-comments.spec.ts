import { expect, shot, test } from "../../fixtures";
import { DEMO_COURSE_SLUGS as SLUGS } from "../../courses-seed";

/**
 * Screenshot for "Ask a question or join the conversation under any course lesson": the Comments section of the first
 * lesson of the current course, with a member's question, a reply from another member and the instructor's answer
 * (seeded in tests/demo/showcase-courses.ts, fictional people only).
 */
test("a member reads the conversation under a lesson @changelog", async ({ page, signInAs }, testInfo) => {
  await signInAs("member");
  await page.goto(`/courses/${SLUGS.current}`);
  await page.getByRole("link", { name: /Welcome to the course/ }).first().click();
  const comments = page.locator("section").filter({ has: page.getByRole("heading", { name: /^Comments/ }) });
  await expect(comments.getByText("Instructor", { exact: true }).first()).toBeVisible();
  // A tall window with the heading at the top, so the whole conversation is in the picture beside the page chrome.
  await page.setViewportSize({ width: 1280, height: 1100 });
  await comments.getByRole("heading", { name: /^Comments/ }).evaluate((el) => el.scrollIntoView({ block: "start" }));
  await shot(page, testInfo, "lesson-comments", { element: comments });
});
