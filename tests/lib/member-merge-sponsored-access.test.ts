import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { InMemoryDataset } from "@/lib/data/in-memory";
import { createInMemoryRepos } from "@/lib/data/repos";
import { mergeFate } from "@/lib/member-merge-coverage";

// Merging a duplicate into a member keeps who paid for the duplicate's access (sponsored_access cascades on delete)
// and the gifts the duplicate gave (the giver link is SET NULL on delete), so the merge moves both first.

const state = vi.hoisted(() => ({ repos: null as unknown }));
vi.mock("@/lib/data/server", () => ({ getServiceRepos: () => ({ chat: { moveSlackAuthors: async () => {} } }) }));
vi.mock("@/lib/supabase/api-auth", () => ({ requireApiPermission: async () => ({ user: { id: "admin" }, supabase: {} }) }));
vi.mock("@/lib/data/repos", async () => ({
  ...(await vi.importActual<typeof import("@/lib/data/repos")>("@/lib/data/repos")),
  createRepos: () => state.repos,
}));

import { POST } from "@/app/api/admin/members/merge/route";

const KEEP = "mbr_AAAAAAAAAAA1";
const DUP = "mbr_AAAAAAAAAAA2";
const OTHER = "mbr_AAAAAAAAAAA3";

const row = (id: string, memberId: string, extra: Record<string, unknown> = {}) => ({
  id,
  member_id: memberId,
  covers: "membership",
  starts_on: "2026-01-01",
  ends_on: null,
  kajabi_purchase_id: null,
  event_id: null,
  kind: "comped",
  giver_member_id: null,
  in_exchange_for: null,
  note: null,
  created_by: null,
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
  ...extra,
});
const gift = (id: string, memberId: string, giver: string, purchase: string) =>
  row(id, memberId, { covers: "course", starts_on: null, kajabi_purchase_id: purchase, kind: "gifted", giver_member_id: giver });

let dataset: InMemoryDataset;

beforeEach(() => {
  dataset = new InMemoryDataset({
    members: [
      { id: KEEP, name: "Ada Example", email: "ada@example.com" },
      { id: DUP, name: "Ada E", email: "ada.old@example.com", status: "lead" },
      { id: OTHER, name: "Other Member", email: "other@example.com" },
    ],
    sponsoredAccess: [
      row("spon_AAAAAAAAAAA1", DUP),
      gift("spon_AAAAAAAAAAA2", OTHER, DUP, "kp_1"),
      gift("spon_AAAAAAAAAAA3", KEEP, DUP, "kp_2"),
      row("spon_AAAAAAAAAAA4", OTHER),
    ],
  } as never);
  state.repos = createInMemoryRepos(dataset);
});

const merge = () =>
  POST(new NextRequest("http://localhost/api/admin/members/merge", { method: "POST", body: JSON.stringify({ primaryId: KEEP, secondaryId: DUP }) }));

const byId = (id: string) => dataset.sponsoredAccess.find((r) => r.id === id);

describe("POST /api/admin/members/merge keeps sponsored access", () => {
  it("moves the duplicate's sponsored access to the kept member", async () => {
    const res = await merge();
    expect(res.status).toBe(200);
    expect(byId("spon_AAAAAAAAAAA1")).toMatchObject({ member_id: KEEP, kind: "comped" });
    expect(dataset.sponsoredAccess.some((r) => r.member_id === DUP || r.giver_member_id === DUP)).toBe(false);
  });

  it("makes the kept member the giver of what the duplicate gave, and clears the giver of a gift to the kept member", async () => {
    await merge();
    expect(byId("spon_AAAAAAAAAAA2")).toMatchObject({ member_id: OTHER, kind: "gifted", giver_member_id: KEEP });
    expect(byId("spon_AAAAAAAAAAA3")).toMatchObject({ member_id: KEEP, kind: "gifted", giver_member_id: null });
    expect(byId("spon_AAAAAAAAAAA4")).toMatchObject({ member_id: OTHER, giver_member_id: null });
  });

  it("carries comped and gifted event tickets: the duplicate's own, and the ones the duplicate gave", async () => {
    const ticket = (id: string, memberId: string, extra: Record<string, unknown> = {}) =>
      row(id, memberId, { covers: "event", starts_on: null, event_id: "evt_AAAAAAAAAAA9", kind: "comped", ...extra });
    dataset.sponsoredAccess.push(
      ticket("spon_AAAAAAAAAAA5", DUP),
      ticket("spon_AAAAAAAAAAA6", OTHER, { kind: "gifted", giver_member_id: DUP }),
      ticket("spon_AAAAAAAAAAA7", KEEP, { kind: "gifted", giver_member_id: DUP })
    );
    expect((await merge()).status).toBe(200);
    expect(byId("spon_AAAAAAAAAAA5")).toMatchObject({ member_id: KEEP, covers: "event", event_id: "evt_AAAAAAAAAAA9", kind: "comped" });
    expect(byId("spon_AAAAAAAAAAA6")).toMatchObject({ member_id: OTHER, kind: "gifted", giver_member_id: KEEP });
    expect(byId("spon_AAAAAAAAAAA7")).toMatchObject({ member_id: KEEP, kind: "gifted", giver_member_id: null });
  });

  it("tells the merge dialog that sponsored access is moved, not lost", () => {
    expect(mergeFate("sponsored_access")).toBe("moved");
  });

  it("moves the Stripe customers staff linked to the duplicate by id, so their payments stay with the kept member", async () => {
    dataset.stripeCustomerDecisions.push(
      { id: "scdc_AAAAAAAAAAA1", stripe_customer_id: "cus_TEST_gone", kind: "member", member_id: DUP, reason: null, note: null, decided_by: null, decided_at: "2026-03-05T15:00:00Z" },
      { id: "scdc_AAAAAAAAAAA2", stripe_customer_id: "cus_TEST_other", kind: "member", member_id: OTHER, reason: null, note: null, decided_by: null, decided_at: "2026-03-05T15:00:00Z" },
      { id: "scdc_AAAAAAAAAAA3", stripe_customer_id: "cus_TEST_test", kind: "not_member", member_id: null, reason: "test", note: null, decided_by: null, decided_at: "2026-03-05T15:00:00Z" }
    );
    expect((await merge()).status).toBe(200);
    expect(dataset.stripeCustomerDecisions.map((d) => [d.stripe_customer_id, d.member_id])).toEqual([
      ["cus_TEST_gone", KEEP],
      ["cus_TEST_other", OTHER],
      ["cus_TEST_test", null],
    ]);
    expect(mergeFate("stripe_customer_decisions")).toBe("moved");
  });
});
