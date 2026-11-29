import { rmSync } from "node:fs";
import path from "node:path";
import type { Page } from "playwright/test";
import { ORG_TIMEZONE } from "@/lib/config";
import { demoMemberIdByEmail, removeTwoStep, setLessonVideo, upcomingPrickleId } from "../db";
import { SHOWCASE_LESSON_KEY } from "../showcase-courses";
import { DEMO_COURSE_SLUGS } from "../courses-seed";
import { sessionCookies } from "../auth";
import { expect, shot, test } from "../fixtures";
import { SHOWCASE_MEMBER_EMAIL } from "../showcase-rows";
import { SHOWCASE_KIND } from "../showcase-events";
import { homePageFromFile, seedHomePage } from "../showcase-landing";

/**
 * Pictures for a newsletter about the Hub (docs/product/DEMO_AND_HELP.md, "Showcase seed and the newsletter scene"): the admin
 * screens and a long-standing member's screens, taken from the fictional demo community. Tagged `@newsletter` so the nightly run
 * (`--grep-invert "@published|@changelog|@newsletter"`) skips it: it is for pictures, not for checking pages, so the page checks are
 * off and the shrink-only baseline is left alone. Run it by hand after `pnpm demo:seed`:
 *
 *   pnpm demo:capture --project=desktop-light --grep @newsletter
 *
 * One test, so the files are numbered in one run (`tests/demo/out/newsletter/desktop-light/NN-name.png`, gitignored). A screen that
 * can't be taken (the home page, which needs a file outside the repository) is skipped and said so; any other failure is reported at
 * the end with every picture that did succeed kept.
 */
test.use({ autoPageChecks: false, viewport: { width: 1280, height: 800 } });
test.setTimeout(10 * 60_000);

const NO_CHECKS = { checks: false } as const;

/** Yesterday in the org's zone as YYYY-MM-DD. */
function yesterday(): string {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: ORG_TIMEZONE }).format(new Date());
  const [y, m, d] = today.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d - 1)).toISOString().slice(0, 10);
}

test.afterEach(async () => {
  await removeTwoStep("admin");
  // The lesson's video goes back to "still being prepared", as the seed has it.
  await setLessonVideo(SHOWCASE_LESSON_KEY, null);
});

/**
 * A real video for the lesson picture: a Mux playback id in `NEWSLETTER_LESSON_PLAYBACK_ID` (and its length in seconds in
 * `NEWSLETTER_LESSON_SECONDS`, and where to park it in `NEWSLETTER_LESSON_START_SECONDS`). It is never in the repository: the demo app needs a Mux signing key in `tests/demo/.env.demo`
 * to sign the playback links. Unset, the lesson keeps its "still being prepared" picture.
 */
const LESSON_PLAYBACK_ID = process.env.NEWSLETTER_LESSON_PLAYBACK_ID;
const LESSON_SECONDS = Number(process.env.NEWSLETTER_LESSON_SECONDS ?? "60");
const LESSON_START = Number(process.env.NEWSLETTER_LESSON_START_SECONDS ?? "0");

/** Waits for the page to settle without waiting for polling to stop. */
async function ready(page: Page) {
  await page.waitForLoadState("networkidle", { timeout: 4000 }).catch(() => {});
}

test("pictures of the Hub for the newsletter @newsletter", async ({ page, context, signInAs }, testInfo) => {
  // A run replaces the last one's pictures, so the numbers never point at a picture from an older run.
  rmSync(path.join("tests", "demo", "out", "newsletter", testInfo.project.name), { recursive: true, force: true });
  const failures: string[] = [];
  const step = async (name: string, run: () => Promise<void>) => {
    try {
      await run();
    } catch (error) {
      failures.push(`${name}: ${(error as Error).message.split("\n")[0]}`);
    }
  };

  // Admin, without the two-step reminder strip.
  await signInAs("admin");
  await context.addCookies(await sessionCookies("admin", { twoStep: true }));

  await step("dashboard", async () => {
    await page.goto("/admin");
    await expect(page.getByRole("heading", { name: /Top Attendees/ })).toBeVisible();
    await ready(page);
    await shot(page, testInfo, "admin-dashboard", NO_CHECKS);
    await shot(page, testInfo, "admin-dashboard-full", { ...NO_CHECKS, fullPage: true });
  });

  await step("community stats", async () => {
    await page.goto("/admin/stats");
    await expect(page.getByRole("heading", { name: /Writing Throughout the Day/ })).toBeVisible();
    await ready(page);
    await shot(page, testInfo, "community-stats-full", { ...NO_CHECKS, fullPage: true });
    // The clock on its own: the card, 1280 wide so it crops cleanly.
    const clock = page.getByRole("heading", { name: /Writing Throughout the Day/ }).locator("xpath=ancestor::div[contains(@class, 'rounded-xl')][1]");
    await clock.scrollIntoViewIfNeeded();
    await shot(page, testInfo, "community-stats-clock", { ...NO_CHECKS, element: clock });
  });

  await step("calendar", async () => {
    await page.goto("/admin/calendar");
    await ready(page);
    await shot(page, testInfo, "admin-calendar-week", { ...NO_CHECKS, fullPage: true });
    // Last week, whose prickles all have their attendance (this week's coming days have none yet).
    await page.getByRole("link", { name: /Previous/ }).click();
    await expect(page.getByText(/Week of/)).toBeVisible();
    await ready(page);
    await shot(page, testInfo, "admin-calendar-last-week", { ...NO_CHECKS, fullPage: true });
  });

  await step("work queue", async () => {
    await page.goto("/admin/work-queue");
    await expect(page.getByRole("heading", { name: "Work Queue" })).toBeVisible();
    await ready(page);
    await shot(page, testInfo, "admin-work-queue", NO_CHECKS);
    await shot(page, testInfo, "admin-work-queue-full", { ...NO_CHECKS, fullPage: true });
  });

  await step("outreach", async () => {
    await page.goto("/admin/outreach");
    await expect(page.getByRole("heading", { name: /Outreach/ })).toBeVisible();
    await ready(page);
    await shot(page, testInfo, "admin-outreach", NO_CHECKS);
    await shot(page, testInfo, "admin-outreach-full", { ...NO_CHECKS, fullPage: true });
  });

  await step("prickle insights", async () => {
    const kind = SHOWCASE_KIND;
    // Up to yesterday: the prickle that is running right now has nobody to count yet.
    const upTo = `&to=${yesterday()}`;
    await page.goto(`/admin/insights/prickles/${kind}?${upTo.slice(1)}`);
    await ready(page);
    await shot(page, testInfo, "prickle-insights-by-slot", { ...NO_CHECKS, fullPage: true });
    await page.goto(`/admin/insights/prickles/${kind}?group=host${upTo}`);
    await ready(page);
    await shot(page, testInfo, "prickle-insights-by-host", { ...NO_CHECKS, fullPage: true });
  });

  await step("member detail", async () => {
    const id = await demoMemberIdByEmail(SHOWCASE_MEMBER_EMAIL);
    await page.goto(`/admin/members/${id}`);
    await ready(page);
    await shot(page, testInfo, "member-overview", { ...NO_CHECKS, fullPage: true });
    await page.goto(`/admin/members/${id}/attendance`);
    await ready(page);
    await shot(page, testInfo, "member-attendance", { ...NO_CHECKS, fullPage: true });
    await page.goto(`/admin/members/${id}/transactions`);
    await ready(page);
    await shot(page, testInfo, "member-transactions", { ...NO_CHECKS, fullPage: true });
  });

  await step("landing page builder", async () => {
    const home = homePageFromFile();
    if (!home) {
      console.log("No home page JSON (NEWSLETTER_HOME_JSON): the landing page pictures are skipped");
      return;
    }
    await seedHomePage(home);
    await page.goto("/admin/pages");
    await ready(page);
    await shot(page, testInfo, "pages-list", NO_CHECKS);
    await page.goto("/admin/pages/home");
    await ready(page);
    await shot(page, testInfo, "page-builder-home", { ...NO_CHECKS, fullPage: true });
  });


  // The showcase member (the host persona): a single writing project with goals, progress and her published books.
  await context.clearCookies();
  await signInAs("host");

  await step("my writing", async () => {
    await page.goto("/projects");
    await ready(page);
    await shot(page, testInfo, "my-writing", NO_CHECKS);
    await page.getByRole("link", { name: /The Lantern Map/ }).first().click();
    await ready(page);
    await shot(page, testInfo, "my-writing-project", { ...NO_CHECKS, fullPage: true });
    await page.goto("/projects/books");
    await ready(page);
    await shot(page, testInfo, "my-books", { ...NO_CHECKS, fullPage: true });
    await page.goto("/bookshelf");
    await ready(page);
    await shot(page, testInfo, "bookshelf", { ...NO_CHECKS, fullPage: true });
  });

  await step("member profile", async () => {
    await page.goto(`/members/${await demoMemberIdByEmail(SHOWCASE_MEMBER_EMAIL)}`);
    await ready(page);
    await shot(page, testInfo, "member-profile", { ...NO_CHECKS, fullPage: true });
  });

  // The demo member: commitments, the whole schedule, attendance history and one prickle's page.
  await context.clearCookies();
  await signInAs("member");

  await step("prickles", async () => {
    await page.goto("/my-prickles");
    await ready(page);
    // The top of the list: with prickles round the clock it runs to dozens of rows.
    await shot(page, testInfo, "my-prickles", NO_CHECKS);
    await page.goto("/my-prickles/all");
    await ready(page);
    await shot(page, testInfo, "all-prickles", { ...NO_CHECKS, fullPage: true });
    await page.goto("/my-prickles/commitments");
    await ready(page);
    await shot(page, testInfo, "commitments", { ...NO_CHECKS, fullPage: true });
    await page.goto("/my-prickles/history");
    await ready(page);
    await shot(page, testInfo, "attendance-history", { ...NO_CHECKS, fullPage: true });
    await page.goto(`/prickles/${await upcomingPrickleId("Sprint Prickle")}`);
    await ready(page);
    await shot(page, testInfo, "prickle-details", { ...NO_CHECKS, fullPage: true });
  });

  await step("events", async () => {
    await page.goto("/events");
    await ready(page);
    await shot(page, testInfo, "events", { ...NO_CHECKS, fullPage: true });
  });

  await step("course lesson", async () => {
    await page.goto(`/courses/${DEMO_COURSE_SLUGS.current}`);
    if (LESSON_PLAYBACK_ID) await setLessonVideo(SHOWCASE_LESSON_KEY, { playbackId: LESSON_PLAYBACK_ID, seconds: LESSON_SECONDS });
    await page.getByRole("link", { name: /Welcome to the course/ }).first().click();
    await ready(page);
    if (LESSON_PLAYBACK_ID) {
      // The player draws its first frame as the poster; give the picture a moment to arrive.
      await expect(page.getByRole("button", { name: "Play video" })).toBeVisible();
      // Press play: the poster and a second play button then give way to the player's control bar, the lesson as a member watches it.
      // The skin draws a play button of its own over ours, which would intercept a normal click.
      await page.getByRole("button", { name: "Play video" }).click({ force: true, timeout: 10_000 });
      await page.waitForTimeout(2000);
      // Park the video on a good frame (`NEWSLETTER_LESSON_START_SECONDS`, default the very start) and pause it there.
      await page.evaluate(async (start) => {
        const video = document.querySelector("video");
        if (!video) return;
        video.currentTime = start;
        await new Promise((resolve) => video.addEventListener("seeked", resolve, { once: true }));
        video.pause();
      }, LESSON_START);
      await page.waitForTimeout(1500);
    }
    await shot(page, testInfo, "course-lesson", { ...NO_CHECKS, fullPage: true });
  });

  await step("public home page", async () => {
    // The page as a visitor sees it, live widgets and all.
    await context.clearCookies();
    await page.goto("/p/home");
    await ready(page);
    await shot(page, testInfo, "home-page-public", { ...NO_CHECKS, fullPage: true });
  });

  expect(failures, `Screens that could not be taken:\n${failures.join("\n")}`).toEqual([]);
});
