import { expect, shot, test } from "../../fixtures";
import { demoChannelId } from "../../video/slack-stand-in";

/**
 * Screenshot for "Links to a message, a prickle or a member show a card in Hub Chat": a craft-talk message with three links to
 * the Hub and the card under each (seeded by `seedChatHubLinks`, tests/demo/chat-seed.ts; fictional people only).
 */
test("a member sees cards under links to the Hub @changelog", async ({ page, signInAs }, testInfo) => {
  await signInAs("member");
  // Tall, so the message and all three cards are in the picture above the message box.
  await page.setViewportSize({ width: 1280, height: 1400 });
  await page.goto(`/chat/${await demoChannelId("craft-talk")}`);
  const message = page.getByText("for anyone new: my favorite revision tip").first();
  await expect(message).toBeVisible();
  // Each card is fetched once it appears: wait for the three before looking.
  await expect(page.getByTestId("hub-link-card")).toHaveCount(3);
  await page.waitForLoadState("networkidle");
  await page.getByRole("button", { name: "Dismiss" }).click();
  await expect(page.getByText("Penned is ready")).toBeHidden();
  await message.evaluate((el) => {
    el.scrollIntoView({ block: "start" });
    for (let parent = el.parentElement; parent; parent = parent.parentElement) {
      if (parent.scrollHeight > parent.clientHeight && getComputedStyle(parent).overflowY.match(/auto|scroll/)) {
        parent.scrollTop -= 60;
        break;
      }
    }
  });
  await shot(page, testInfo, "hub-link-cards");
});
