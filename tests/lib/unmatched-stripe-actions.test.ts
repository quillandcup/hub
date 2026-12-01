import { describe, it, expect, vi, beforeEach } from "vitest";
import { InMemoryDataset } from "@/lib/data/in-memory";
import { createInMemoryRepos } from "@/lib/data/repos";
import { loadRevenueInsight } from "@/lib/revenue-metrics-loader";
import { loadUnmatchedStripeSummary } from "@/lib/unmatched-stripe-customers";
import { useFakeClock } from "@/tests/helpers/fake-clock";

const auth = vi.hoisted(() => ({ ok: true, permission: "" }));
vi.mock("@/lib/admin-auth", () => ({
  requireActionPermission: async (permission: string) => {
    auth.permission = permission;
    return auth.ok ? { ok: true, user: { id: "user-admin", email: "admin@example.test" }, supabase: {} } : { ok: false, error: "Not authorized" };
  },
}));
let repos = createInMemoryRepos();
vi.mock("@/lib/data/repos", async () => ({
  ...(await vi.importActual<typeof import("@/lib/data/repos")>("@/lib/data/repos")),
  createRepos: () => repos,
}));
vi.mock("@/lib/data/server", () => ({ getServiceRepos: () => repos }));
const revalidatePath = vi.hoisted(() => vi.fn());
vi.mock("next/cache", () => ({ revalidatePath }));
const afterTasks = vi.hoisted(() => [] as (() => Promise<void>)[]);
vi.mock("next/server", () => ({ after: (task: () => Promise<void>) => afterTasks.push(task) }));
const triggerReprocessing = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock("@/lib/processing/trigger", () => ({ triggerReprocessing }));

import { mapStripeCustomerToMember } from "@/app/(admin)/admin/hygiene/unmatched-stripe/actions";

const ADA = "mbr_AAAAAAAAAAA1";
const BEA = "mbr_AAAAAAAAAAA2";

let dataset: InMemoryDataset;
const seed = () => {
  dataset = new InMemoryDataset({
    members: [
      { id: ADA, name: "Ada Example", email: "ada@example.test", status: "active", stripeCustomerId: "cus_ada" },
      { id: BEA, name: "Bea Example", email: "bea@example.test", status: "active" },
    ],
    stripeCustomers: [
      { stripe_customer_id: "cus_ada", email: "ada@example.test" },
      { stripe_customer_id: "cus_bea_other", email: "Bea.Other@Example.test", name: "Bea Example" },
      { stripe_customer_id: "cus_ada_copy", email: "ada@example.test" },
      { stripe_customer_id: "cus_no_email", email: null },
    ],
    stripeCharges: [
      { stripe_charge_id: "ch_a", stripe_customer_id: "cus_ada", status: "succeeded", amount: 4700, amount_refunded: 0, created_at_stripe: "2026-01-01T16:00:00Z" },
      { stripe_charge_id: "ch_b", stripe_customer_id: "cus_bea_other", status: "succeeded", amount: 60000, amount_refunded: 0, created_at_stripe: "2026-02-01T16:00:00Z" },
    ],
  } as never);
  repos = createInMemoryRepos(dataset);
};

beforeEach(() => {
  auth.ok = true;
  seed();
  revalidatePath.mockClear();
  triggerReprocessing.mockClear();
  afterTasks.length = 0;
});

describe("mapStripeCustomerToMember", () => {
  useFakeClock(() => Date.parse("2026-05-20T16:00:00Z"));

  it("adds the customer's email as the member's alias, logs it as the staff member, and the revenue page then counts the money for her", async () => {
    expect((await loadRevenueInsight(repos)).coverage).toMatchObject({ unmatchedCents: 60000, unmatchedCustomers: 1 });

    expect(await mapStripeCustomerToMember("cus_bea_other", BEA)).toEqual({ success: true });
    expect(auth.permission).toBe("data.hygiene.manage");

    expect(dataset.emailAliases).toEqual([expect.objectContaining({ memberId: BEA, alias_email: "bea.other@example.test", canonical_email: "bea@example.test", source: "manual", active: true })]);
    expect(dataset.activities).toEqual([
      expect.objectContaining({
        member_id: BEA,
        activity_type: "stripe_customer_mapped",
        actor_kind: "staff",
        actor_user_id: "user-admin",
        related_id: "cus_bea_other",
        source: "data_hygiene",
        occurred_at: "2026-05-20T16:00:00.000Z",
      }),
    ]);
    // Nothing typed and no address in the entry.
    expect(JSON.stringify(dataset.activities)).not.toContain("bea.other@example.test");

    expect((await loadRevenueInsight(repos)).coverage).toMatchObject({ unmatchedCents: 0, unmatchedCustomers: 0, matchedCents: 64700 });
    expect(await loadUnmatchedStripeSummary(repos)).toEqual({ customers: 0, paidCents: 0 });

    expect(revalidatePath.mock.calls.map(([path]) => path)).toEqual(["/admin/hygiene/unmatched-stripe", "/admin/hygiene", "/admin/insights/revenue"]);
    expect(afterTasks).toHaveLength(1);
    await afterTasks[0]();
    expect(triggerReprocessing).toHaveBeenCalledWith("member_email_aliases", "local");
  });

  it("still maps when the activity entry can't be written", async () => {
    vi.spyOn(repos.activities, "record").mockRejectedValueOnce(new Error("insert failed"));
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await mapStripeCustomerToMember("cus_bea_other", BEA)).toEqual({ success: true });
    expect(dataset.emailAliases).toHaveLength(1);
    expect(error).toHaveBeenCalled();
    error.mockRestore();
  });

  it("logs, and does not throw, when the reprocessing after it fails", async () => {
    triggerReprocessing.mockRejectedValueOnce(new Error("down"));
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    await mapStripeCustomerToMember("cus_bea_other", BEA);
    await afterTasks[0]();
    expect(error).toHaveBeenCalled();
    error.mockRestore();
  });

  it("refuses someone without the permission, writing nothing", async () => {
    auth.ok = false;
    expect(await mapStripeCustomerToMember("cus_bea_other", BEA)).toEqual({ error: "Not authorized" });
    expect(dataset.emailAliases).toEqual([]);
    expect(dataset.activities).toEqual([]);
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("refuses an unknown customer, one with no email, and an unknown member", async () => {
    expect(await mapStripeCustomerToMember("cus_nope", BEA)).toEqual({ error: "That Stripe customer isn't in the imported data." });
    expect(await mapStripeCustomerToMember("cus_no_email", BEA)).toEqual({ error: expect.stringMatching(/no usable email/) });
    expect(await mapStripeCustomerToMember("cus_bea_other", "mbr_AAAAAAAAAAA9")).toEqual({ error: "Member not found." });
    expect(dataset.emailAliases).toEqual([]);
    expect(dataset.activities).toEqual([]);
  });

  it("refuses an email that is the member's own, another member's, or already an alias", async () => {
    expect(await mapStripeCustomerToMember("cus_ada_copy", ADA)).toEqual({ error: "That's already this member's email." });
    expect(await mapStripeCustomerToMember("cus_ada_copy", BEA)).toEqual({ error: expect.stringMatching(/Another member already has this email/) });

    expect(await mapStripeCustomerToMember("cus_bea_other", BEA)).toEqual({ success: true });
    expect(await mapStripeCustomerToMember("cus_bea_other", ADA)).toEqual({ error: expect.stringMatching(/already an alias of another member/) });
    expect(await mapStripeCustomerToMember("cus_bea_other", BEA)).toEqual({ error: "This email is already an alias of this member." });
    expect(dataset.emailAliases).toHaveLength(1);
    expect(dataset.activities).toHaveLength(1);
  });

  it("reports a failed write", async () => {
    vi.spyOn(repos.aliases, "addEmail").mockRejectedValueOnce(new Error("write failed"));
    expect(await mapStripeCustomerToMember("cus_bea_other", BEA)).toEqual({ error: "write failed" });
    expect(dataset.activities).toEqual([]);
  });
});
