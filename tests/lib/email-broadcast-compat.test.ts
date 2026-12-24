import { afterEach, describe, expect, it, vi } from "vitest";
import { broadcastContentHash, checkBroadcast, currentCheck } from "@/lib/email-broadcast-compat";

const WRITTEN = { subject: "We saved you a seat", preheader: "A short note", html: '<html lang="en"><body><p>Hello</p></body></html>', text: "Hello" };
const NOW = new Date("2026-12-28T15:00:00Z");

afterEach(() => vi.unstubAllEnvs());

describe("checking a broadcast", () => {
  it("checks the final render with the footer and stamps it with the content hash and the time", async () => {
    const check = await checkBroadcast(WRITTEN, NOW);
    expect(check).toMatchObject({ hash: broadcastContentHash(WRITTEN), checkedAt: NOW.toISOString(), errors: 0 });
    expect(check.issues.map((i) => i.id)).not.toContain("rule:footer-unsubscribe");
  });

  it("answers an error instead of throwing when the footer cannot be built (no postal address)", async () => {
    vi.stubEnv("POSTAL_ADDRESS", "");
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const check = await checkBroadcast(WRITTEN, NOW);
    expect(check).toMatchObject({ errors: 1, issues: [{ id: "rule:render-failed", severity: "error" }] });
    expect(check.hash).toBe(broadcastContentHash(WRITTEN));
    error.mockRestore();
  });

  it("keeps the stored result for the same content and checks again for other content", async () => {
    const stored = await checkBroadcast(WRITTEN, NOW);
    expect(await currentCheck({ ...WRITTEN, compatCheck: stored })).toEqual({ check: stored, fresh: false });
    const changed = await currentCheck({ ...WRITTEN, html: `${WRITTEN.html}<p>More</p>`, compatCheck: stored });
    expect(changed.fresh).toBe(true);
    expect(changed.check.hash).not.toBe(stored.hash);
    expect((await currentCheck({ ...WRITTEN, compatCheck: null })).fresh).toBe(true);
  });
});
