import { describe, it, expect, vi, beforeEach } from "vitest";
import { InMemoryDataset } from "@/lib/data/in-memory";
import { createInMemoryRepos } from "@/lib/data/repos";
import { StripeCustomerDecisionConflict } from "@/lib/data/stripe-customer-decisions";
import { ROLE_PERMISSIONS } from "@/lib/permissions";
import { loadRevenueInsight } from "@/lib/revenue-metrics-loader";
import { loadUnmatchedStripePage, loadUnmatchedStripeSummary } from "@/lib/unmatched-stripe-customers";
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

import { mapStripeCustomerToMember, markStripeCustomerNotMember, undoStripeCustomerDecision } from "@/app/(admin)/admin/hygiene/unmatched-stripe/actions";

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
      // Deleted in Stripe: no email, no name. One with a subscription, one that only has charges and no customer row at all.
      { stripe_customer_id: "cus_TEST_gone", email: null },
      { stripe_customer_id: "cus_TEST_linked", email: null },
    ],
    stripeSubscriptions: [{ stripe_subscription_id: "sub_gone", stripe_customer_id: "cus_TEST_gone", status: "canceled" }],
    stripeCharges: [
      { stripe_charge_id: "ch_a", stripe_customer_id: "cus_ada", status: "succeeded", amount: 4700, amount_refunded: 0, created_at_stripe: "2026-01-01T16:00:00Z" },
      { stripe_charge_id: "ch_b", stripe_customer_id: "cus_bea_other", status: "succeeded", amount: 60000, amount_refunded: 0, created_at_stripe: "2026-02-01T16:00:00Z" },
      { stripe_charge_id: "ch_c", stripe_customer_id: "cus_TEST_norow", status: "succeeded", amount: 9000, amount_refunded: 0, created_at_stripe: "2026-02-02T16:00:00Z" },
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
    expect((await loadRevenueInsight(repos)).coverage).toMatchObject({ unmatchedCents: 69000, unmatchedCustomers: 2 });

    expect(await mapStripeCustomerToMember("cus_bea_other", BEA)).toEqual({ success: true });
    expect(auth.permission).toBe("data.hygiene.manage");

    expect(dataset.emailAliases).toEqual([expect.objectContaining({ memberId: BEA, alias_email: "bea.other@example.test", canonical_email: "bea@example.test", source: "manual", active: true })]);
    expect(dataset.stripeCustomerDecisions).toEqual([]);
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

    expect((await loadRevenueInsight(repos)).coverage).toMatchObject({ unmatchedCents: 9000, unmatchedCustomers: 1, matchedCents: 64700 });
    expect(await loadUnmatchedStripeSummary(repos)).toEqual({ customers: 2, paidCents: 9000 });

    expect(revalidatePath.mock.calls.map(([path]) => path)).toEqual(["/admin/hygiene/unmatched-stripe", "/admin/hygiene", "/admin/insights/revenue"]);
    expect(afterTasks).toHaveLength(1);
    await afterTasks[0]();
    expect(triggerReprocessing).toHaveBeenCalledWith("member_email_aliases", "local");
  });

  it("links a customer with no email by its Stripe customer id: no alias, and the money counts for the member", async () => {
    expect(await mapStripeCustomerToMember("cus_TEST_norow", BEA)).toEqual({ success: true });

    expect(dataset.emailAliases).toEqual([]);
    expect(dataset.stripeCustomerDecisions).toEqual([expect.objectContaining({ stripe_customer_id: "cus_TEST_norow", kind: "member", member_id: BEA, reason: null, note: null, decided_by: "user-admin" })]);
    // The audit trigger is the Activity Log entry for this path (one entry for the intent), so no second member_activities row.
    expect(dataset.activities).toEqual([]);
    expect(afterTasks).toHaveLength(0);
    expect(revalidatePath.mock.calls.map(([path]) => path)).toEqual(["/admin/hygiene/unmatched-stripe", "/admin/hygiene", "/admin/insights/revenue"]);

    expect((await loadRevenueInsight(repos)).coverage).toMatchObject({ unmatchedCents: 60000, unmatchedCustomers: 1, matchedCents: 13700 });
    expect((await loadUnmatchedStripePage(repos)).handled).toEqual([expect.objectContaining({ stripeCustomerId: "cus_TEST_norow", kind: "member", memberName: "Bea Example" })]);
  });

  it("links a deleted customer that has a customer row and a subscription but no email", async () => {
    expect(await mapStripeCustomerToMember("cus_TEST_gone", ADA)).toEqual({ success: true });
    expect(dataset.stripeCustomerDecisions).toEqual([expect.objectContaining({ stripe_customer_id: "cus_TEST_gone", member_id: ADA })]);
  });

  it("refuses to map the same no-email customer twice, to anyone", async () => {
    expect(await mapStripeCustomerToMember("cus_TEST_gone", ADA)).toEqual({ success: true });
    expect(await mapStripeCustomerToMember("cus_TEST_gone", ADA)).toEqual({ error: expect.stringMatching(/already has a decision/) });
    expect(await mapStripeCustomerToMember("cus_TEST_gone", BEA)).toEqual({ error: expect.stringMatching(/already has a decision/) });
    expect(dataset.stripeCustomerDecisions).toHaveLength(1);
  });

  it("refuses a no-email customer a member already owns by the link, and a member that doesn't exist", async () => {
    dataset.members.find((m) => m.id === BEA)!.stripeCustomerId = "cus_TEST_linked";
    expect(await mapStripeCustomerToMember("cus_TEST_linked", ADA)).toEqual({ error: "This customer already matches a member." });
    expect(await mapStripeCustomerToMember("cus_TEST_gone", "mbr_AAAAAAAAAAA9")).toEqual({ error: "Member not found." });
    expect(dataset.stripeCustomerDecisions).toEqual([]);
  });

  it("refuses an email alias for a customer staff already set aside", async () => {
    await markStripeCustomerNotMember({ stripeCustomerId: "cus_bea_other", reason: "test" });
    expect(await mapStripeCustomerToMember("cus_bea_other", BEA)).toEqual({ error: expect.stringMatching(/already has a decision/) });
    expect(dataset.emailAliases).toEqual([]);
  });

  it("reports a decision someone else wrote first, and a failed decision write", async () => {
    vi.spyOn(repos.stripeCustomerDecisions, "add").mockRejectedValueOnce(new StripeCustomerDecisionConflict("duplicate"));
    expect(await mapStripeCustomerToMember("cus_TEST_gone", ADA)).toEqual({ error: expect.stringMatching(/Someone just decided/) });
    vi.spyOn(repos.stripeCustomerDecisions, "add").mockRejectedValueOnce(new Error("write failed"));
    expect(await mapStripeCustomerToMember("cus_TEST_gone", ADA)).toEqual({ error: "write failed" });
    expect(revalidatePath).not.toHaveBeenCalled();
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
    expect(await mapStripeCustomerToMember("cus_TEST_gone", BEA)).toEqual({ error: "Not authorized" });
    expect(dataset.emailAliases).toEqual([]);
    expect(dataset.stripeCustomerDecisions).toEqual([]);
    expect(dataset.activities).toEqual([]);
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("refuses a customer the import knows nothing about, a blank id, and an unknown member", async () => {
    expect(await mapStripeCustomerToMember("cus_nope", BEA)).toEqual({ error: "That Stripe customer isn't in the imported data." });
    expect(await mapStripeCustomerToMember("  ", BEA)).toEqual({ error: "That Stripe customer isn't in the imported data." });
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

describe("markStripeCustomerNotMember", () => {
  it("sets a customer aside with a reason: it leaves the list and the card, and the revenue page counts it as settled, not a gap", async () => {
    expect(await markStripeCustomerNotMember({ stripeCustomerId: "cus_TEST_norow", reason: "test", note: "  A checkout trial  " })).toEqual({ success: true });
    expect(auth.permission).toBe("data.hygiene.manage");

    expect(dataset.stripeCustomerDecisions).toEqual([
      expect.objectContaining({ stripe_customer_id: "cus_TEST_norow", kind: "not_member", member_id: null, reason: "test", note: "A checkout trial", decided_by: "user-admin" }),
    ]);
    expect(revalidatePath.mock.calls.map(([path]) => path)).toEqual(["/admin/hygiene/unmatched-stripe", "/admin/hygiene", "/admin/insights/revenue"]);

    const { rows, handled } = await loadUnmatchedStripePage(repos);
    expect(rows.map((r) => r.stripeCustomerId)).not.toContain("cus_TEST_norow");
    expect(handled).toEqual([expect.objectContaining({ stripeCustomerId: "cus_TEST_norow", kind: "not_member", reason: "test", note: "A checkout trial" })]);
    expect(await loadUnmatchedStripeSummary(repos)).toEqual({ customers: 2, paidCents: 60000 });
    expect((await loadRevenueInsight(repos)).coverage).toMatchObject({ unmatchedCents: 60000, unmatchedCustomers: 1, notMemberCents: 9000, notMemberCustomers: 1 });
  });

  it("takes the card to zero when every unmatched customer is set aside", async () => {
    for (const id of ["cus_bea_other", "cus_TEST_gone", "cus_TEST_norow"]) expect(await markStripeCustomerNotMember({ stripeCustomerId: id, reason: "one_off_buyer" })).toEqual({ success: true });
    expect(await loadUnmatchedStripeSummary(repos)).toEqual({ customers: 0, paidCents: 0 });
  });

  it("needs a note for 'something else', and a known reason", async () => {
    expect(await markStripeCustomerNotMember({ stripeCustomerId: "cus_TEST_norow", reason: "other" })).toEqual({ error: expect.stringMatching(/note/) });
    expect(await markStripeCustomerNotMember({ stripeCustomerId: "cus_TEST_norow", reason: "other", note: "   " })).toEqual({ error: expect.stringMatching(/note/) });
    expect(await markStripeCustomerNotMember({ stripeCustomerId: "cus_TEST_norow", reason: "bogus" as never })).toEqual({ error: expect.stringMatching(/Choose why/) });
    expect(await markStripeCustomerNotMember({ stripeCustomerId: "cus_TEST_norow", reason: "test", note: "x".repeat(501) })).toEqual({ error: expect.stringMatching(/500/) });
    expect(await markStripeCustomerNotMember({ stripeCustomerId: "cus_TEST_norow", reason: "other", note: "A partner's own test" })).toEqual({ success: true });
    expect(dataset.stripeCustomerDecisions).toHaveLength(1);
  });

  it("can't decide twice about one customer, or about one a member already owns", async () => {
    expect(await markStripeCustomerNotMember({ stripeCustomerId: "cus_TEST_norow", reason: "test" })).toEqual({ success: true });
    expect(await markStripeCustomerNotMember({ stripeCustomerId: "cus_TEST_norow", reason: "one_off_buyer" })).toEqual({ error: expect.stringMatching(/already has a decision/) });
    expect(await mapStripeCustomerToMember("cus_TEST_norow", ADA)).toEqual({ error: expect.stringMatching(/already has a decision/) });
    expect(await markStripeCustomerNotMember({ stripeCustomerId: "cus_ada", reason: "test" })).toEqual({ error: "This customer already matches a member." });
    expect(dataset.stripeCustomerDecisions).toHaveLength(1);
  });

  it("refuses an unknown customer, and reports a race and a failed write", async () => {
    expect(await markStripeCustomerNotMember({ stripeCustomerId: "cus_nope", reason: "test" })).toEqual({ error: "That Stripe customer isn't in the imported data." });
    expect(await markStripeCustomerNotMember({ stripeCustomerId: "" as never, reason: "test" })).toEqual({ error: "That Stripe customer isn't in the imported data." });
    vi.spyOn(repos.stripeCustomerDecisions, "add").mockRejectedValueOnce(new StripeCustomerDecisionConflict("duplicate"));
    expect(await markStripeCustomerNotMember({ stripeCustomerId: "cus_TEST_norow", reason: "test" })).toEqual({ error: expect.stringMatching(/Someone just decided/) });
    vi.spyOn(repos.stripeCustomerDecisions, "add").mockRejectedValueOnce(new Error("write failed"));
    expect(await markStripeCustomerNotMember({ stripeCustomerId: "cus_TEST_norow", reason: "test" })).toEqual({ error: "write failed" });
    expect(dataset.stripeCustomerDecisions).toEqual([]);
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("refuses someone without the permission, writing nothing", async () => {
    auth.ok = false;
    expect(await markStripeCustomerNotMember({ stripeCustomerId: "cus_TEST_norow", reason: "test" })).toEqual({ error: "Not authorized" });
    expect(dataset.stripeCustomerDecisions).toEqual([]);
    expect(revalidatePath).not.toHaveBeenCalled();
  });
});

describe("undoStripeCustomerDecision", () => {
  it("brings a set-aside customer back to the list and the card", async () => {
    await markStripeCustomerNotMember({ stripeCustomerId: "cus_TEST_norow", reason: "test" });
    expect((await loadUnmatchedStripeSummary(repos)).customers).toBe(2);
    revalidatePath.mockClear();

    expect(await undoStripeCustomerDecision("cus_TEST_norow")).toEqual({ success: true });
    expect(dataset.stripeCustomerDecisions).toEqual([]);
    expect(await loadUnmatchedStripeSummary(repos)).toEqual({ customers: 3, paidCents: 69000 });
    expect((await loadUnmatchedStripePage(repos)).handled).toEqual([]);
    expect(revalidatePath.mock.calls.map(([path]) => path)).toEqual(["/admin/hygiene/unmatched-stripe", "/admin/hygiene", "/admin/insights/revenue"]);
  });

  it("takes a linked customer's money back from the member", async () => {
    await mapStripeCustomerToMember("cus_TEST_norow", BEA);
    expect((await loadRevenueInsight(repos)).coverage.unmatchedCents).toBe(60000);
    expect(await undoStripeCustomerDecision("cus_TEST_norow")).toEqual({ success: true });
    expect((await loadRevenueInsight(repos)).coverage).toMatchObject({ unmatchedCents: 69000, unmatchedCustomers: 2 });
  });

  it("says when there is nothing to undo, and refuses someone without the permission", async () => {
    expect(await undoStripeCustomerDecision("cus_TEST_norow")).toEqual({ error: "That customer has no decision to undo." });
    expect(await undoStripeCustomerDecision("")).toEqual({ error: "That customer has no decision to undo." });
    await markStripeCustomerNotMember({ stripeCustomerId: "cus_TEST_norow", reason: "test" });
    auth.ok = false;
    expect(await undoStripeCustomerDecision("cus_TEST_norow")).toEqual({ error: "Not authorized" });
    expect(dataset.stripeCustomerDecisions).toHaveLength(1);
  });

  it("reports a failed write", async () => {
    vi.spyOn(repos.stripeCustomerDecisions, "remove").mockRejectedValueOnce(new Error("write failed"));
    expect(await undoStripeCustomerDecision("cus_TEST_norow")).toEqual({ error: "write failed" });
  });
});

describe("who may decide", () => {
  it("is data.hygiene.manage: the admin and the assistant hold it, the community manager does not", () => {
    expect(ROLE_PERMISSIONS.admin).toContain("data.hygiene.manage");
    expect(ROLE_PERMISSIONS.assistant).toContain("data.hygiene.manage");
    expect(ROLE_PERMISSIONS.community_manager).not.toContain("data.hygiene.manage");
  });
});
