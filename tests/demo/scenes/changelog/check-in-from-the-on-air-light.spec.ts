import { expect, shot, test } from "../../fixtures";

/** Screenshot for the changelog entry "Check in and check out from the On Air light". */
test("a member sees Check in and Check out in the On Air dropdown @changelog", async ({ page, signInAs }, testInfo) => {
  await signInAs("member");
  // A made-up room: nobody is really on Zoom in the demo community.
  await page.route("**/api/live-room", (route) =>
    route.fulfill({
      json: {
        live: true,
        count: 2,
        members: [
          { memberId: "demo-1", name: "Ada Example" },
          { memberId: "demo-2", name: "Bea Example" },
        ],
        guests: 0,
        prickle: { id: "demo-prickle", title: "Morning Crew", hostName: "Ada Example" },
        join: { url: "https://zoom.example/j/1", meetingId: "123 4567 8901", passcode: "sparkle" },
      },
    })
  );
  await page.goto("/my-prickles");
  await page.waitForLoadState("networkidle");
  await page.getByRole("button", { name: /on air/i }).click();
  await expect(page.getByRole("button", { name: "Check in" })).toBeVisible();
  await shot(page, testInfo, "on-air-check-in");
});
