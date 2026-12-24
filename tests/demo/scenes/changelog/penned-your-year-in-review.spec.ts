import { expect, shot, test } from "../../fixtures";

/**
 * Screenshots for "Penned: your year at Quill & Cup, step by step": the first card, the words card and the last card with
 * the picture to share (demo member, fictional data). Reduced motion is asked for so every number is shown at its final
 * value instead of counting up under the camera.
 */
test("a member taps through Penned @changelog", async ({ page, signInAs }, testInfo) => {
  await signInAs("member");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/penned");
  const story = page.getByRole("region", { name: /Penned$/ });
  await expect(story).toBeVisible();
  const next = page.getByRole("button", { name: "Next", exact: true });

  await page.setViewportSize({ width: 900, height: 1000 });
  await shot(page, testInfo, "first-card");

  for (let i = 1; i < 5; i++) await next.click();
  await expect(story.getByText("On the page")).toBeVisible();
  await shot(page, testInfo, "words-card");

  while (await next.isEnabled()) await next.click();
  // The picture to share is drawn by the server when the last card opens: wait until it has loaded.
  const picture = story.getByRole("img").last();
  await expect(picture).toBeVisible();
  await expect.poll(() => picture.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBe(true);
  await shot(page, testInfo, "share-card", { fullPage: true });
});
