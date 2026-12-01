import { describe, it, expect } from "vitest";
import { buildMemberTimelines, type TimelineInputs } from "@/lib/membership-timelines-batch";

const membershipOffer = { kajabi_offer_id: "off_m", name: "Quill & Cup Membership", data: { attributes: { subscription: true } }, trial_period_days: null };
const retreatPlan = { kajabi_offer_id: "off_r", name: "3 Month Payment Plan for Example Retreat", data: { attributes: { subscription: true } }, trial_period_days: null };

const purchase = (id: string, customer: string, offer: string, start: string, end: string | null) => ({
  kajabi_purchase_id: id,
  kajabi_customer_id: customer,
  kajabi_offer_id: offer,
  status: end ? "deactivated" : "active",
  amount_in_cents: 4700,
  created_at_kajabi: start,
  effective_start_at: start,
  deactivated_at: end,
});

const base = (): TimelineInputs => ({
  members: [
    { id: "mbr_ada", email: "ada@example.test", staffRole: null },
    { id: "mbr_bea", email: "bea@example.test", staffRole: null },
    { id: "mbr_staff", email: "staff@example.test", staffRole: "admin" },
  ],
  emailAliases: [{ alias_email: "ada.old@example.test", canonical_email: "ada@example.test" }],
  kajabiCustomers: [
    { kajabi_customer_id: "kc_ada_old", email: "Ada.Old@example.test" },
    { kajabi_customer_id: "kc_bea", email: "bea@example.test" },
  ],
  purchases: [
    purchase("p1", "kc_ada_old", "off_m", "2025-03-01T15:00:00Z", "2026-02-27T15:00:00Z"),
    purchase("p2", "kc_bea", "off_r", "2026-01-01T15:00:00Z", "2026-04-01T15:00:00Z"),
  ],
  offers: [membershipOffer, retreatPlan],
  stripeTrialInfo: new Map(),
  hiatuses: [{ id: "h1", member_id: "mbr_bea", start_date: "2026-05-01", end_date: null }],
  programWindows: [{ memberId: "mbr_ada", startsAt: "2026-03-01", expiresAt: "2026-09-01", programId: "prog_rw", kajabiOfferNames: [] }],
  overrides: [{ member_id: "mbr_bea", override_type: "gift", reason: "Comped", starts_at: "2026-02-01", expires_at: "2026-05-01" }],
});

describe("buildMemberTimelines", () => {
  it("builds each member's timeline from the batch, matching Kajabi customers through email aliases", () => {
    const [ada, bea, staff] = buildMemberTimelines(base());
    // Ada: the membership (bought under an old address), then a program that includes membership.
    // The cohort's days begin at Eastern midnight.
    expect([...ada.segments].reverse().map((s) => [s.state, s.startDate.toISOString(), s.endDate?.toISOString()])).toEqual([
      ["active", "2025-03-01T15:00:00.000Z", "2026-02-27T15:00:00.000Z"],
      ["gap", "2026-02-27T15:00:00.000Z", "2026-03-01T05:00:00.000Z"],
      ["active", "2026-03-01T05:00:00.000Z", "2026-09-01T04:00:00.000Z"],
    ]);
    expect(ada.staff).toBe(false);

    // Bea: the retreat payment plan is not membership; the gift and the hiatus are.
    expect(bea.segments.map((s) => s.state).reverse()).toEqual(["active", "hiatus"]);
    expect(bea.segments[1].startDate.toISOString()).toBe("2026-02-01T05:00:00.000Z");

    expect(staff).toMatchObject({ memberId: "mbr_staff", staff: true, segments: [] });
  });

  it("gives a member with no Kajabi customer an empty timeline", () => {
    const inputs = { ...base(), kajabiCustomers: [], hiatuses: [], programWindows: [], overrides: [] };
    expect(buildMemberTimelines(inputs).every((p) => p.segments.length === 0)).toBe(true);
  });
});
