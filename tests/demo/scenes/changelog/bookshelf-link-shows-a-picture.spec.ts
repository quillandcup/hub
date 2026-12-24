import { expect, shot, test } from "../../fixtures";
import { demoChannelId } from "../../video/slack-stand-in";

/**
 * Screenshot for "A shared Hedgie Bookshelf link now comes with a picture": the demo member's message with the public Bookshelf
 * link and the preview card under it (site name, title, description, the Quill & Cup picture), as Hub Chat draws it. The card is
 * seeded (tests/demo/chat-seed.ts) with what the live page's share tags say, because the demo can't run the fetch the server does
 * after a send; its picture is the Hub's own share image, fetched by the Hub's picture route, so this scene needs a network.
 */
test("a shared Bookshelf link shows a preview card with a picture @changelog", async ({ page, signInAs }, testInfo) => {
  await signInAs("member");
  await page.goto(`/chat/${await demoChannelId("craft-talk")}`);
  await page.waitForLoadState("networkidle");
  await expect(page.getByText("my book is on the bookshelf now").first()).toBeVisible();
  const picture = page.locator('img[src*="/api/chat/unfurl-image"]').last();
  await expect(picture).toBeVisible();
  await expect.poll(() => picture.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBe(true);
  await picture.evaluate((img) => {
    img.scrollIntoView({ block: "center" });
    for (let el = img.parentElement; el; el = el.parentElement) {
      if (el.scrollHeight > el.clientHeight && getComputedStyle(el).overflowY.match(/auto|scroll/)) {
        el.scrollTop -= 60;
        break;
      }
    }
  });
  await expect(page.getByText("The Hedgie Bookshelf").first()).toBeVisible();
  await shot(page, testInfo, "preview-card");
});
