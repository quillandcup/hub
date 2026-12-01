import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { InMemoryDataset } from "@/lib/data/in-memory";
import { createInMemoryRepos } from "@/lib/data/repos";

// POST /api/import/kajabi-offer-holders: the Kajabi API is faked, the repositories are the in-memory twins.

let dataset = new InMemoryDataset();
let repos = createInMemoryRepos(dataset);
vi.mock("@/lib/data/repos", async () => ({
  ...(await vi.importActual<typeof import("@/lib/data/repos")>("@/lib/data/repos")),
  createRepos: () => repos,
}));
let auth: "ok" | "anonymous" | "forbidden" = "ok";
vi.mock("@/lib/supabase/api-auth", () => ({
  requireApiPermission: async () =>
    auth === "anonymous" ? { user: null } : auth === "forbidden" ? { user: { id: "u" }, forbidden: true } : { user: { id: "admin" }, forbidden: false, supabase: {} },
}));
vi.mock("@/lib/supabase/service", () => ({ createServiceRoleClient: () => ({}) }));
const kajabi = { fetchOfferHolders: vi.fn() };
let clientFails = false;
vi.mock("@/lib/kajabi/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/kajabi/client")>()),
  createKajabiClient: () => {
    if (clientFails) throw new Error("KAJABI_CLIENT_ID and KAJABI_CLIENT_SECRET environment variables are required");
    return kajabi;
  },
}));

import { POST } from "@/app/api/import/kajabi-offer-holders/route";

const post = (body?: string) => POST(new NextRequest("http://localhost/api/import/kajabi-offer-holders", { method: "POST", body }));

beforeEach(() => {
  auth = "ok";
  clientFails = false;
  dataset = new InMemoryDataset({
    members: [{ id: "mbr_AAAAAAAAAAA1", name: "Ada Example", email: "ada@example.test" }],
    kajabiContacts: [{ kajabi_contact_id: "c-ada", email: "ada@example.test" }],
    kajabiCourses: [{ kajabi_id: "kc-1", title: "A Course", deleted_at: null }] as never,
    kajabiCourseOffers: [{ course_kajabi_id: "kc-1", offer_kajabi_id: "off-1", deleted_at: null }] as never,
  });
  repos = createInMemoryRepos(dataset);
  kajabi.fetchOfferHolders.mockReset();
  kajabi.fetchOfferHolders.mockResolvedValue(["c-ada", "c-new"]);
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("POST /api/import/kajabi-offer-holders", () => {
  it("needs a signed-in caller with the pipeline permission", async () => {
    auth = "anonymous";
    expect((await post("{}")).status).toBe(401);
    auth = "forbidden";
    expect((await post("{}")).status).toBe(403);
    expect(kajabi.fetchOfferHolders).not.toHaveBeenCalled();
  });

  it("is a dry run unless told otherwise: it reads Kajabi, answers with counts, and stores nothing", async () => {
    for (const body of ['{ "dryRun": true }', "{}", "", undefined, '{ "dryRun": "no" }']) {
      const response = await post(body);
      expect(response.status).toBe(200);
      const json = await response.json();
      expect(json).toMatchObject({ success: true, dryRun: true });
      expect(json.offers[0]).toMatchObject({ offerId: "off-1", holders: 2, matched: 1, contactNotSynced: 1, added: 2 });
      expect(json.totals).toMatchObject({ grantOnlyWithoutDate: 0 }); // the test course has no access duration: nothing needs a day
      expect(JSON.stringify(json)).not.toMatch(/example\.test|c-ada|c-new/);
      expect(dataset.kajabiOfferHolders).toEqual([]);
    }
  });

  it("stores with dryRun false, and a repeat changes nothing", async () => {
    const first = await (await post('{ "dryRun": false }')).json();
    expect(first).toMatchObject({ dryRun: false, totals: { added: 2 } });
    expect(dataset.kajabiOfferHolders).toHaveLength(2);
    const stored = JSON.stringify(dataset.kajabiOfferHolders);

    const second = await (await post('{ "dryRun": false }')).json();
    expect(second.totals).toMatchObject({ added: 0, revoked: 0 });
    expect(JSON.stringify(dataset.kajabiOfferHolders)).toBe(stored);
  });

  it("answers a malformed body with 400, and a Kajabi setup problem with 500", async () => {
    expect((await post("{not json")).status).toBe(400);
    clientFails = true;
    const response = await post("{}");
    expect(response.status).toBe(500);
    expect((await response.json()).error).toMatch(/KAJABI_CLIENT_ID/);
  });

  it("reports an offer that failed to fetch and still answers 200, changing nothing for it", async () => {
    await post('{ "dryRun": false }');
    kajabi.fetchOfferHolders.mockRejectedValue(new Error("Kajabi API error (503)"));
    const json = await (await post('{ "dryRun": false }')).json();
    expect(json.offers[0]).toMatchObject({ ok: false, error: "Kajabi API error (503)", revoked: 0 });
    expect(dataset.kajabiOfferHolders.every((h) => h.deleted_at === null)).toBe(true);
  });
});
