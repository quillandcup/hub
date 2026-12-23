// @vitest-environment jsdom
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { checkBroadcast } from "@/lib/email-broadcast-compat";
import { renderBroadcastEmail, TEST_MEMBER_ID } from "@/lib/email-broadcasts";
import { fixtureEmails, type FixtureEmail } from "./emails";
import { previewsDir, renderEmail } from "./render";

/**
 * The rendering job (`pnpm email:previews`, and the "Email previews" workflow): every fixture email goes through the compatibility
 * check on its final render, then is drawn in Chromium, WebKit and Firefox at a desktop and a phone width, in light and dark, and
 * the screenshots are written to `EMAIL_PREVIEWS_OUT` (outside the repo). It is not part of `pnpm test`: it needs the browsers
 * installed, and it is never run on real member content.
 */
let emails: FixtureEmail[] = [];

beforeAll(async () => {
  // The footer the server adds needs these; fake values, so nothing real is in a screenshot.
  vi.stubEnv("POSTAL_ADDRESS", "Example Press, 1 Example Street, Exampleville, EX 00000");
  vi.stubEnv("EMAIL_UNSUBSCRIBE_SECRET", "preview-only-secret-not-used-anywhere-else");
  emails = await fixtureEmails();
});

describe("rendering previews", () => {
  it("checks every email on its final render and has no problems to fix", async () => {
    const summary: Record<string, unknown> = {};
    for (const email of emails) {
      const check = await checkBroadcast(email);
      summary[email.name] = check.issues.map((i) => `${i.severity}: ${i.title}`);
      expect(check.issues.filter((i) => i.severity === "error"), email.name).toEqual([]);
    }
    mkdirSync(previewsDir(), { recursive: true });
    writeFileSync(path.join(previewsDir(), "checks.json"), JSON.stringify(summary, null, 2));
  });

  it("draws every email in three engines, two widths and both color schemes, the same way twice", async () => {
    for (const email of emails) {
      const { html } = renderBroadcastEmail(email, TEST_MEMBER_ID);
      const first = await renderEmail(html, email.name);
      expect(first).toHaveLength(12);
      for (const shot of first) expect(shot.bytes.length, shot.file).toBeGreaterThan(1000);
      // Deterministic: the same HTML gives the same picture (Chromium, which is what CI compares).
      const again = await renderEmail(html, email.name, { engines: ["chromium"], outDir: path.join(previewsDir(), "second-pass") });
      for (const shot of again) {
        const original = first.find((s) => s.engine === "chromium" && s.viewport === shot.viewport && s.scheme === shot.scheme);
        expect(Buffer.compare(shot.bytes, original!.bytes), `${email.name} ${shot.viewport} ${shot.scheme}`).toBe(0);
      }
    }
  }, 300_000);
});
