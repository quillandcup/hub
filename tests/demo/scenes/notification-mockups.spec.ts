import { expect, shot, test } from "../fixtures";
import { NOTIFICATION_FIXTURES } from "@/content/gallery/notifications";
import { notificationEntryId } from "@/lib/gallery/notification-entries";
import { GALLERY_CHANNEL_VIEWS } from "@/lib/gallery/notification-channels";
import { frameUrl, type GalleryDevice } from "@/lib/gallery/view-state";

/**
 * What members receive when the Hub reaches out, on each channel: the Slack message (window and phone app), the email and the browser
 * push (computer, Android, iPhone), for every notification kind. The pictures are the Demo gallery's own frames
 * (`/admin/gallery/frame/<entry>`, docs/product/DEMO_AND_HELP.md, "The Demo gallery"), signed in as staff, so the gallery and the
 * changelog and help images can never differ: there is one drawing of each. The messages are the gallery's invented fixtures
 * (`src/content/gallery/notifications.ts`, from each kind's real builder), not the demo community's rows. The in-app channel is the bell
 * and banner in the app itself, so the other scenes already show it.
 *
 * The page checks are off here: the gallery scene (`gallery.spec.ts`) already checks these same frame pages at every size and colour
 * scheme, and a second axe run on each of a hundred pictures would only repeat it.
 */
test.use({ autoPageChecks: false });
// The same size on every project, as the pictures were when they were drawn in the test's own page: a phone-sized window would squeeze
// the email and the Slack window. The height sets the email's iframe (70vh).
test.use({ viewport: { width: 1000, height: 800 }, isMobile: false, hasTouch: false });

/** A browser push is drawn for the model's platform: the device and model say which. */
const PUSH_LOOKS = [
  { name: "desktop", device: "desktop" as GalleryDevice, model: undefined },
  { name: "android", device: "phone" as GalleryDevice, model: "Samsung Galaxy S25" },
  { name: "iphone", device: "phone" as GalleryDevice, model: "iPhone 17" },
];

const channelStep = (id: (typeof GALLERY_CHANNEL_VIEWS)[number]["id"]) => String(GALLERY_CHANNEL_VIEWS.findIndex((c) => c.id === id));

test("every notification kind, as members receive it", async ({ page, signInAs }, testInfo) => {
  // Six pictures for every kind and version: more than the default 30 seconds.
  test.setTimeout(300_000);
  await signInAs("admin");
  await page.emulateMedia({ reducedMotion: "reduce" });
  const theme = testInfo.project.use.colorScheme === "dark" ? "dark" : "light";
  const noChecks = { checks: false } as const;

  /** Opens one channel of one version of a kind and screenshots the frame alone. */
  const capture = async (entry: string, persona: string, name: string, view: { step: string; device?: GalleryDevice; model?: string }) => {
    await page.goto(frameUrl({ entry, persona, theme, ...view }));
    const frame = page.locator("[data-frame]");
    await expect(frame).toBeVisible();
    // Slack draws its message once the page is in the browser; the email draws in its own document.
    if (view.step === channelStep("email")) await expect(frame.locator("iframe")).toBeVisible();
    await shot(page, testInfo, name, { element: frame, ...noChecks });
  };

  for (const fixture of NOTIFICATION_FIXTURES) {
    const entry = notificationEntryId(fixture.kind);
    for (const [i, variant] of fixture.variants.entries()) {
      const label = fixture.variants.length > 1 ? `${fixture.kind}-${i + 1}` : fixture.kind;
      await capture(entry, variant.id, `slack-${label}`, { step: channelStep("slack"), device: "desktop" });
      await capture(entry, variant.id, `slack-phone-${label}`, { step: channelStep("slack"), device: "phone" });
      await capture(entry, variant.id, `email-${label}`, { step: channelStep("email"), device: "desktop" });
      for (const look of PUSH_LOOKS) {
        await capture(entry, variant.id, `push-${look.name}-${label}`, { step: channelStep("push"), device: look.device, model: look.model });
      }
    }
  }
});
