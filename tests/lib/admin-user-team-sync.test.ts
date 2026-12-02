import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { InMemoryDataset } from "@/lib/data/in-memory";
import { createInMemoryRepos } from "@/lib/data/repos";

let repos = createInMemoryRepos();
vi.mock("@/lib/data/repos", async () => ({
  ...(await vi.importActual<typeof import("@/lib/data/repos")>("@/lib/data/repos")),
  createRepos: () => repos,
}));
vi.mock("@/lib/supabase/api-auth", () => ({
  requireApiPermission: async () => ({ user: { id: "service-role" }, forbidden: false, supabase: {} }),
}));
vi.mock("@supabase/supabase-js", () => ({ createClient: () => ({}) }));

import { DELETE, PATCH } from "@/app/api/admin/users/[id]/route";

const ADA = "mbr_AAAAAAAAAAA1";
const BO = "mbr_AAAAAAAAAAA2";
const ADA_USER = "11111111-1111-4111-8111-111111111111";
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const patch = (body: unknown) => new NextRequest("http://localhost/api/x", { method: "PATCH", body: JSON.stringify(body) });

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  process.env.NEXT_PUBLIC_SUPABASE_URL = "http://localhost";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "key";
  repos = createInMemoryRepos(
    new InMemoryDataset({
      members: [
        { id: ADA, name: "Ada Example", email: "ada@example.test", userId: ADA_USER, status: "lead" },
        { id: BO, name: "Bo Example", email: "bo@example.test", status: "lead" },
      ],
      userProfiles: [{ id: ADA_USER, email: "ada@example.test" }],
    }),
  );
});

describe("giving and taking a staff role on the Users page", () => {
  it("makes the member team and active at once, with no staff row", async () => {
    const res = await PATCH(patch({ roles: ["conversion_specialist"] }), ctx(ADA_USER));
    expect(res.status).toBe(200);
    expect(await repos.members.byId(ADA)).toMatchObject({ staffRole: "conversion specialist", status: "active" });
  });

  it("takes team status away again when the role is revoked", async () => {
    await PATCH(patch({ roles: ["conversion_specialist"] }), ctx(ADA_USER));
    await PATCH(patch({ roles: [] }), ctx(ADA_USER));
    expect(await repos.members.byId(ADA)).toMatchObject({ staffRole: null, status: "lead" });
  });

  it("does nothing to members when the account has no member", async () => {
    repos = createInMemoryRepos(new InMemoryDataset({ userProfiles: [{ id: ADA_USER, email: "ada@example.test" }] }));
    expect((await PATCH(patch({ roles: ["assistant"] }), ctx(ADA_USER))).status).toBe(200);
  });

  it("follows the account when it is linked to another member, and when it is unlinked", async () => {
    await PATCH(patch({ roles: ["admin"] }), ctx(ADA_USER));
    await PATCH(patch({ memberId: BO }), ctx(ADA_USER));
    expect(await repos.members.byId(BO)).toMatchObject({ staffRole: "admin", status: "active" });
    expect(await repos.members.byId(ADA)).toMatchObject({ staffRole: null, status: "lead" });

    await PATCH(patch({ memberId: null }), ctx(ADA_USER));
    expect(await repos.members.byId(BO)).toMatchObject({ staffRole: null, status: "lead" });
  });

  it("clears the member's team role when the account is deleted", async () => {
    await PATCH(patch({ roles: ["assistant"] }), ctx(ADA_USER));
    vi.spyOn(repos.authUsers, "delete").mockImplementation(async (id: string) => {
      await repos.members.unlinkAuthUser(id);
      await repos.profiles.setRoles(id, []);
    });
    expect((await DELETE(new NextRequest("http://localhost/api/x", { method: "DELETE" }), ctx(ADA_USER))).status).toBe(200);
    expect(await repos.members.byId(ADA)).toMatchObject({ staffRole: null });
  });
});
