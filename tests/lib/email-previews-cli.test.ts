import { mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { runPreviews, type CliDeps } from "@/tests/email-previews/cli";

const deps = (): CliDeps & { lines: string[] } => {
  const lines: string[] = [];
  return { lines, log: (line) => void lines.push(line), runVitest: vi.fn(() => 3), renderEmail: vi.fn(async () => [{}, {}] as never) };
};
const fileWith = (html: string) => {
  const file = path.join(mkdtempSync(path.join(os.tmpdir(), "email-previews-")), "email.html");
  writeFileSync(file, html);
  return file;
};

describe("pnpm email:previews", () => {
  it("without a file runs the fixture job and answers its exit code", async () => {
    const d = deps();
    expect(await runPreviews(undefined, d)).toBe(3);
    expect(d.runVitest).toHaveBeenCalled();
    expect(d.lines[0]).toMatch(/^Screenshots: /);
  });

  it("with a file prints what the checks find, in plain words, and draws it", async () => {
    const d = deps();
    const code = await runPreviews(fileWith('<html lang="en"><body><div style="display:flex">One</div></body></html>'), d);
    expect(code).toBe(0);
    expect(d.lines.some((l) => l.startsWith("ERROR  ") && l.includes("flexbox") && l.includes("Outlook"))).toBe(true);
    expect(d.renderEmail).toHaveBeenCalledWith(expect.stringContaining("flex"), "file");
    expect(d.lines.at(-1)).toMatch(/^2 screenshots in /);
  });

  it("says so when there is nothing to report", async () => {
    const d = deps();
    await runPreviews(fileWith('<html lang="en"><body><p>Hello</p></body></html>'), d);
    expect(d.lines[0]).toBe("No problems found by the mail-app and markup checks.");
  });
});
