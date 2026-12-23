// @vitest-environment jsdom
import { beforeAll, describe, expect, it, vi } from "vitest";
import { checkBroadcast } from "@/lib/email-broadcast-compat";
import { renderBroadcastEmail, TEST_MEMBER_ID } from "@/lib/email-broadcasts";
import { previewHtml } from "@/lib/email-compat/preview";
import { fixtureEmails } from "@/tests/email-previews/emails";

// The emails the rendering job draws (tests/email-previews/): fake content, built the way the app builds them. The browsers
// run in the "Email previews" workflow; what needs none runs here with the rest of the suite, so a layout that breaks the check
// fails the pull request and not just the nightly run.
beforeAll(() => {
  vi.stubEnv("POSTAL_ADDRESS", "Example Press, 1 Example Street, Exampleville, EX 00000");
  vi.stubEnv("EMAIL_UNSUBSCRIBE_SECRET", "test-secret-for-fixtures");
});

describe("the preview fixtures", () => {
  it("are fake content only", async () => {
    for (const email of await fixtureEmails()) expect(email.html + email.text).not.toMatch(/@(?!example\.com)[a-z0-9-]+\.[a-z]{2,}/i);
  });

  it("render the same way every time, so a screenshot differs only when the email does", async () => {
    const first = await fixtureEmails();
    const second = await fixtureEmails();
    expect(second).toEqual(first);
    for (const email of first) {
      const one = renderBroadcastEmail(email, TEST_MEMBER_ID).html;
      expect(renderBroadcastEmail(email, TEST_MEMBER_ID).html).toBe(one);
      for (const theme of ["light", "own-dark", "inverted"] as const) expect(previewHtml(one, theme)).toBe(previewHtml(one, theme));
    }
  });

  it("have no problem to fix on their final render, with the footer, and the same result every time", async () => {
    for (const email of await fixtureEmails()) {
      const now = new Date("2026-12-28T15:00:00Z");
      const check = await checkBroadcast(email, now);
      expect(check.issues.filter((i) => i.severity === "error"), email.name).toEqual([]);
      expect(await checkBroadcast(email, now)).toEqual(check);
    }
  });
});
