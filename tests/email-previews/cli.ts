import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { lintForClients } from "@/lib/email-compat/linter";
import { checkStructure } from "@/lib/email-compat/structure";
import { previewsDir, renderEmail } from "./render";

/** What `pnpm email:previews [file.html]` does (scripts/email-previews.ts is the entry point). Injectable so a test can run it without a browser. */
export type CliDeps = {
  renderEmail: typeof renderEmail;
  runVitest: (outDir: string) => number;
  log: (line: string) => void;
};

export const realDeps: CliDeps = {
  renderEmail,
  runVitest: (outDir) =>
    spawnSync("pnpm", ["exec", "vitest", "run", "--config", "config/vitest.email-previews.mts"], { stdio: "inherit", env: { ...process.env, EMAIL_PREVIEWS_OUT: outDir } }).status ?? 1,
  log: console.log,
};

/** Without a file: the fixture job. With one: that email's findings and screenshots. Answers the exit code. */
export async function runPreviews(file: string | undefined, deps: CliDeps = realDeps): Promise<number> {
  if (!file) {
    const status = deps.runVitest(previewsDir());
    deps.log(`Screenshots: ${previewsDir()}`);
    return status;
  }
  const html = readFileSync(file, "utf8");
  const issues = [...lintForClients(html), ...(await checkStructure(html))];
  for (const issue of issues) deps.log(`${issue.severity.toUpperCase()}  ${issue.title}${issue.clients.length ? ` (${issue.clients.join(", ")})` : ""}`);
  if (issues.length === 0) deps.log("No problems found by the mail-app and markup checks.");
  const shots = await deps.renderEmail(html, "file");
  deps.log(`${shots.length} screenshots in ${previewsDir()}`);
  return 0;
}
