/**
 * `pnpm email:previews [file.html]`: a developer command, not the staff path (staff use Preview and Check compatibility in
 * Admin -> Email). docs/product/EMAIL_BROADCASTS.md, "Rendering previews".
 *
 * - No argument: the fixture emails (fake content) go through the compatibility check and are drawn in Chromium, WebKit and Firefox
 *   at a desktop and a phone width, light and dark. Needs the browsers once: `pnpm exec playwright install chromium webkit firefox`.
 * - A file: that HTML is drawn the same way and the mail-app and markup checks are printed. Use a saved copy of an email, never
 *   member data in a shared place.
 *
 * Screenshots go to `$EMAIL_PREVIEWS_OUT`, or `hub-email-previews` in the temp folder: outside the repo.
 */
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { lintForClients } from "@/lib/email-compat/linter";
import { checkStructure } from "@/lib/email-compat/structure";
import { previewsDir, renderEmail } from "@/tests/email-previews/render";

async function main() {
  const file = process.argv[2];
  if (!file) {
    const run = spawnSync("pnpm", ["exec", "vitest", "run", "--config", "config/vitest.email-previews.mts"], { stdio: "inherit", env: { ...process.env, EMAIL_PREVIEWS_OUT: previewsDir() } });
    console.log(`Screenshots: ${previewsDir()}`);
    process.exit(run.status ?? 1);
  }
  const html = readFileSync(file, "utf8");
  const issues = [...lintForClients(html), ...(await checkStructure(html))];
  for (const issue of issues) console.log(`${issue.severity.toUpperCase()}  ${issue.title}${issue.clients.length ? ` (${issue.clients.join(", ")})` : ""}`);
  if (issues.length === 0) console.log("No problems found by the mail-app and markup checks.");
  const shots = await renderEmail(html, "file");
  console.log(`${shots.length} screenshots in ${previewsDir()}`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
