/**
 * `pnpm email:previews [file.html]`: a developer command, not the staff path (staff use Preview and Check compatibility in
 * Admin -> Email). docs/product/EMAIL_BROADCASTS.md, "Rendering previews". The work is in `tests/email-previews/cli.ts`.
 *
 * - No argument: the fixture emails (fake content) go through the compatibility check and are drawn in Chromium, WebKit and Firefox
 *   at a desktop and a phone width, light and dark. Needs the browsers once: `pnpm exec playwright install chromium webkit firefox`.
 * - A file: that HTML is drawn the same way and the mail-app and markup checks are printed. Use a saved copy of an email, never
 *   member data in a shared place.
 *
 * Screenshots go to `$EMAIL_PREVIEWS_OUT`, or `hub-email-previews` in the temp folder: outside the repo.
 */
import { runPreviews } from "@/tests/email-previews/cli";

runPreviews(process.argv[2]).then(
  (code) => process.exit(code),
  (error) => {
    console.error(error);
    process.exit(1);
  },
);
