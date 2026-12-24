/**
 * The images a browser push names. One source for the payload (`pushPayload()` in `src/lib/channels/web-push.ts`), the service worker's
 * fallbacks (`public/sw.js` repeats these two paths, because a static file cannot import this; `tests/lib/push-icons.test.ts` fails when
 * they differ) and the staff Demo gallery's push mockup.
 *
 * `icon` is the large image beside the title and text (Android Chrome, desktop Chrome, Edge and Firefox). `badge` is the small image
 * Android draws in the status bar: it takes only the transparency, so it must be a single-colour silhouette with an alpha channel
 * (`public/billiebot-badge.png`), or Android shows a white square. iOS and Safari ignore both and show the app's own icon.
 */
export const PUSH_ICON = "/billiebot-192.png";
export const PUSH_BADGE = "/billiebot-badge.png";
