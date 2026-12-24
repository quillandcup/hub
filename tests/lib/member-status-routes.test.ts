import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { InMemoryDataset } from "@/lib/data/in-memory";
import { createInMemoryRepos } from "@/lib/data/repos";

// The hiatus routes over the in-memory repositories: the answers and the
// side effect (the cached status is recomputed) on success, and the 500 with the database's message
// when the repository throws.

let repos = createInMemoryRepos();
vi.mock("@/lib/data/repos", async () => ({
  ...(await vi.importActual<typeof import("@/lib/data/repos")>("@/lib/data/repos")),
  createRepos: () => repos,
}));
vi.mock("@/lib/supabase/api-auth", () => ({
  requireApiPermission: async () => ({ user: { id: "11111111-1111-4111-8111-111111111111" }, forbidden: false, supabase: {} }),
}));
const recompute = vi.fn(async () => null);
vi.mock("@/lib/member-status", () => ({ recomputeMemberStatus: (...args: unknown[]) => recompute(...(args as [])) }));

import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { SITE_PAGES } from "@/lib/site-pages";
import { DELETE as deleteHiatus, PATCH as patchHiatus } from "@/app/api/member-hiatus/[id]/route";

const ADA = "mbr_AAAAAAAAAAA1";
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const json = (body: unknown, method = "PATCH") => new NextRequest("http://localhost/api/x", { method, body: JSON.stringify(body) });

beforeEach(() => {
  recompute.mockClear();
  vi.spyOn(console, "error").mockImplementation(() => {});
  repos = createInMemoryRepos(new InMemoryDataset({ members: [{ id: ADA, name: "Ada Example", email: "ada@example.test" }] }));
});

describe("retired status override routes", () => {
  // Status overrides were replaced by sponsored access and the Stripe-derived status (src/lib/membership-coverage.ts):
  // nothing serves or links to them any more.
  it("has no API, admin page or navigation entry", () => {
    for (const path of ["src/app/api/member-overrides", "src/app/(admin)/admin/member-overrides", "src/components/MemberOverrideForm.tsx"]) {
      expect(existsSync(resolve(process.cwd(), path)), path).toBe(false);
    }
    expect(SITE_PAGES.some((page) => page.href.includes("member-overrides"))).toBe(false);
  });
});

describe("member hiatus routes", () => {
  it("recomputes the member's status after a change and after a delete", async () => {
    const hiatus = await repos.memberStatus.createHiatus({ member_id: ADA, start_date: "2026-01-01" });

    const changed = await patchHiatus(json({ end_date: "2026-02-01" }), ctx(hiatus.id));
    expect((await changed.json()).hiatus).toMatchObject({ end_date: "2026-02-01" });
    expect(recompute).toHaveBeenLastCalledWith(expect.anything(), ADA);

    recompute.mockClear();
    const deleted = await deleteHiatus(json({}, "DELETE"), ctx(hiatus.id));
    expect(await deleted.json()).toEqual({ success: true });
    expect(recompute).toHaveBeenCalledWith(expect.anything(), ADA);
    expect(await repos.memberStatus.hiatusById(hiatus.id)).toBeNull();
  });

  it("deleting a hiatus that is not there succeeds without recomputing anyone", async () => {
    const res = await deleteHiatus(json({}, "DELETE"), ctx("00000000-0000-4000-8000-000000000000"));
    expect(await res.json()).toEqual({ success: true });
    expect(recompute).not.toHaveBeenCalled();
  });

  it("answers a failed change or delete with a 500 and the database's message", async () => {
    vi.spyOn(repos.memberStatus, "updateHiatus").mockRejectedValue(new Error("update failed"));
    const patched = await patchHiatus(json({ reason: "x" }), ctx("x"));
    expect(patched.status).toBe(500);
    expect(await patched.json()).toEqual({ error: "update failed" });

    vi.spyOn(repos.memberStatus, "deleteHiatus").mockRejectedValue(new Error("delete failed"));
    const deleted = await deleteHiatus(json({}, "DELETE"), ctx("x"));
    expect(deleted.status).toBe(500);
    expect(await deleted.json()).toEqual({ error: "delete failed" });
  });
});
