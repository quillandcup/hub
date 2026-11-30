import { beforeEach, describe, expect, it, vi } from "vitest";
import { InMemoryDataset } from "@/lib/data/in-memory";
import { createInMemoryRepos } from "@/lib/data/repos";
import type { PurchaseSchedule } from "@/lib/billing-reconciliation";
import { useFakeClock } from "@/tests/helpers/fake-clock";

const ADA = "mbr_AAAAAAAAAAA1";
const BEA = "mbr_AAAAAAAAAAA2";

const admin = vi.hoisted(() => ({ result: null as unknown }));
vi.mock("@/lib/admin-auth", () => ({ requireActionPermission: async () => admin.result }));
let dataset: InMemoryDataset;
vi.mock("@/lib/data/server", () => ({
  getRepos: async () => createInMemoryRepos(dataset),
  getServiceRepos: () => createInMemoryRepos(dataset),
}));
// The member's schedules are built elsewhere (billing-reconciliation-loader tests); here a course purchase they can cover.
const schedules = vi.hoisted(() => ({ value: [] as PurchaseSchedule[] }));
vi.mock("@/lib/billing-reconciliation-loader", () => ({ loadMemberSchedules: async () => schedules.value }));

const { loadMemberTransactions } = await import("@/app/(admin)/admin/members/[id]/transactions-actions");

const as = (roles: string[]) => ({ ok: true, user: { id: "user-1" }, roles });
const row = (extra: Record<string, unknown>) => ({
  member_id: ADA,
  covers: "membership",
  starts_on: "2026-03-01",
  ends_on: null,
  kajabi_purchase_id: null,
  event_id: null,
  sponsor: "quill_and_cup",
  giver_member_id: null,
  in_exchange_for: null,
  note: null,
  created_by: null,
  created_at: "2026-03-01T00:00:00Z",
  updated_at: "2026-03-01T00:00:00Z",
  ...extra,
});

beforeEach(() => {
  schedules.value = [
    {
      purchaseType: "course",
      label: "Craft Course",
      memberId: ADA,
      start: "2026-04-01",
      end: null,
      notes: [],
      rows: [],
      purchase: { purchaseId: "kp_2", offerName: "Craft Course", priceText: null, day: "2026-04-01", amountCents: 9900, quantity: 1, granted: false, status: "active" },
    },
  ];
  dataset = new InMemoryDataset({
    members: [
      { id: ADA, name: "Ada Example", displayName: "Ada E.", email: "ada@example.test", stripeCustomerId: "cus_linked" },
      { id: BEA, name: "Bea Example", displayName: "Bea E.", email: "bea@example.test" },
    ],
    stripeCustomers: [{ stripe_customer_id: "cus_linked", email: "ada@example.test" }],
    sponsoredAccess: [
      row({ id: "spon_AAAAAAAAAAA1", sponsor: "member", giver_member_id: BEA, in_exchange_for: "hosting the spring retreat" }),
      row({ id: "spon_AAAAAAAAAAA2", covers: "course", starts_on: null, kajabi_purchase_id: "kp_2" }),
      row({ id: "spon_AAAAAAAAAAA3", member_id: BEA }),
    ],
  } as never);
});

describe("loadMemberTransactions, sponsored access", () => {
  // 23:30 Eastern on 2026-05-20: already the 21st in UTC.
  useFakeClock(() => Date.parse("2026-05-21T03:30:00Z"));

  it("gives an admin the member's own rows with the giver's display name and the purchase's label, the purchases to cover, today in Eastern time, and the right to write", async () => {
    admin.result = as(["admin"]);
    const result = await loadMemberTransactions(ADA);
    if ("error" in result) throw new Error(result.error);
    expect(result.memberName).toBe("Ada E.");
    expect(result.today).toBe("2026-05-20");
    expect(result.canEditSponsored).toBe(true);
    expect(result.sponsorablePurchases).toEqual([{ covers: "course", kajabiPurchaseId: "kp_2", eventId: null, label: "Craft Course, bought 2026-04-01" }]);
    expect(result.sponsored?.map((s) => [s.id, s.giverName, s.purchaseLabel])).toEqual([
      ["spon_AAAAAAAAAAA1", "Bea E.", null],
      ["spon_AAAAAAAAAAA2", null, "Craft Course, bought 2026-04-01"],
    ]);
  });

  it("shows nothing about it to a role that may open the tab but not read sponsored access", async () => {
    admin.result = as(["community_manager"]);
    const result = await loadMemberTransactions(ADA);
    if ("error" in result) throw new Error(result.error);
    expect(result.sponsored).toBeUndefined();
    expect(result.canEditSponsored).toBeUndefined();
  });

  it("still lists it for a member with no Stripe customer", async () => {
    admin.result = as(["admin"]);
    const result = await loadMemberTransactions(BEA);
    if ("error" in result) throw new Error(result.error);
    expect(result.customerCount).toBe(0);
    expect(result.sponsored?.map((s) => s.id)).toEqual(["spon_AAAAAAAAAAA3"]);
    expect(result.sponsorablePurchases).toEqual([]);
  });
});
