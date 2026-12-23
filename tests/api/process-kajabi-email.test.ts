import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const auth = vi.hoisted(() => ({ result: { user: { id: "u" }, forbidden: false } as { user: { id: string } | null; forbidden: boolean } }));
vi.mock("@/lib/supabase/api-auth", () => ({ requireApiPermission: async () => auth.result }));
vi.mock("@/lib/supabase/service", () => ({ createServiceRoleClient: () => ({}) }));
const liveIds = vi.hoisted(() => vi.fn());
vi.mock("@/lib/data/repos", () => ({ createRepos: () => ({ kajabiEmails: { liveBroadcastIds: liveIds } }) }));
const projector = vi.hoisted(() => vi.fn());
vi.mock("@/lib/kajabi-email-timeline", () => ({ projectKajabiEmails: projector }));

const { POST } = await import("@/app/api/process/kajabi-email/route");

const call = (body: unknown) => POST(new NextRequest("http://localhost/api/process/kajabi-email", { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body) }));

beforeEach(() => {
  auth.result = { user: { id: "u" }, forbidden: false };
  liveIds.mockReset().mockResolvedValue(["1", "2"]);
  projector.mockReset().mockResolvedValue({ broadcasts: 2, rows: 5, unmatchedAddresses: 1 });
});

describe("POST /api/process/kajabi-email", () => {
  it("refuses a caller who isn't signed in or isn't allowed, without reading anything", async () => {
    auth.result = { user: null, forbidden: false };
    expect((await call({})).status).toBe(401);
    auth.result = { user: { id: "u" }, forbidden: true };
    expect((await call({})).status).toBe(403);
    expect(projector).not.toHaveBeenCalled();
    expect(liveIds).not.toHaveBeenCalled();
  });

  it("projects every stored broadcast, or one, and a dry run on request, and answers with counts only", async () => {
    const response = await call({});
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ success: true, dryRun: false, broadcasts: 2, rows: 5, unmatchedAddresses: 1 });
    expect(projector).toHaveBeenCalledWith(expect.anything(), ["1", "2"], { dryRun: false });

    await call({ broadcast: "42", dryRun: true });
    expect(projector).toHaveBeenLastCalledWith(expect.anything(), ["42"], { dryRun: true });
    expect(liveIds).toHaveBeenCalledTimes(1);
  });

  it("answers 400 for a body that isn't JSON or a broadcast that isn't an id, and 500 when the projection fails", async () => {
    expect((await call("{nope")).status).toBe(400);
    expect((await call({ broadcast: "abc" })).status).toBe(400);
    projector.mockRejectedValueOnce(new Error("db down"));
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const failed = await call({});
    expect(failed.status).toBe(500);
    expect(await failed.json()).toEqual({ error: "db down" });
    spy.mockRestore();
  });
});
