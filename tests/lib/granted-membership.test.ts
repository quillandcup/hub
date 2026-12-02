import { describe, expect, it } from "vitest";
import { InMemoryDataset } from "@/lib/data/in-memory";
import { createInMemoryRepos } from "@/lib/data/repos";
import { GRANTED_LABEL, grantDay, grantedWindow, grantedWindowsByEmail, isLiveGrant, membershipOfferIds, type GrantHolder } from "@/lib/granted-membership";
import { loadMemberCoverage } from "@/lib/membership-coverage-loader";
import { buildMembershipTimeline } from "@/lib/membership-timeline";
import { buildMemberTimelines, type TimelineInputs } from "@/lib/membership-timelines-batch";

const OFFER = "off_member";
const MEMBERSHIP = new Set([OFFER]);
const holder = (extra: Partial<GrantHolder> = {}): GrantHolder => ({
  offer_kajabi_id: OFFER,
  contact_kajabi_id: "con_ada",
  first_seen_at: "2026-11-20T15:00:00Z",
  granted_on: null,
  deleted_at: null,
  ...extra,
});

describe("membershipOfferIds", () => {
  it("keeps subscription offers whose name says membership, and nothing else", () => {
    const sub = { attributes: { subscription: true } };
    expect(
      membershipOfferIds([
        { kajabi_offer_id: "a", name: "Quill & Cup Membership", data: sub },
        { kajabi_offer_id: "b", name: "Yes, girl! I see you!", data: sub },
        { kajabi_offer_id: "c", name: "Membership (one time)", data: { attributes: { subscription: false } } },
        { kajabi_offer_id: "d", name: "Example Retreat", data: sub },
        { kajabi_offer_id: "e", name: null, data: null },
      ])
    ).toEqual(new Set(["a", "b"]));
  });
});

describe("grantDay", () => {
  it("prefers the captured day over the day the Hub first saw the holder", () => {
    expect(grantDay({ granted_on: "2026-10-02", first_seen_at: "2026-11-20T15:00:00Z" })).toBe("2026-10-02");
    expect(grantDay({ granted_on: null, first_seen_at: "2026-11-20T15:00:00Z" })).toBe("2026-11-20");
  });

  it("falls back to the Eastern day, either side of midnight", () => {
    // 23:30 Eastern on the 20th is already the 21st in UTC; 00:30 Eastern on the 21st is 05:30 UTC.
    expect(grantDay({ granted_on: null, first_seen_at: "2026-11-21T04:30:00Z" })).toBe("2026-11-20");
    expect(grantDay({ granted_on: null, first_seen_at: "2026-11-21T05:30:00Z" })).toBe("2026-11-21");
    // A day in daylight saving time (the clocks went back on 2026-11-01): 23:30 EDT is 03:30 UTC the next day.
    expect(grantDay({ granted_on: null, first_seen_at: "2026-10-31T03:30:00Z" })).toBe("2026-10-30");
    expect(grantDay({ granted_on: null, first_seen_at: "2026-11-01T04:30:00Z" })).toBe("2026-11-01");
  });
});

describe("grantedWindow", () => {
  it("makes a live holder with no purchase an open-ended window from the grant day", () => {
    const w = grantedWindow(holder(), MEMBERSHIP, new Set());
    expect(w).toEqual({ start: "2026-11-20", end: null, label: GRANTED_LABEL, source: "granted" });
    expect(isLiveGrant(w!)).toBe(true);
  });

  it("ends a revoked grant on the day it was revoked", () => {
    const w = grantedWindow(holder({ granted_on: "2026-10-01", deleted_at: "2026-11-20T15:00:00Z" }), MEMBERSHIP, new Set());
    expect(w).toEqual({ start: "2026-10-01", end: "2026-11-20", label: GRANTED_LABEL, source: "granted" });
    expect(isLiveGrant(w!)).toBe(false);
  });

  it("covers nothing when it was revoked the day it began, or before", () => {
    expect(grantedWindow(holder({ deleted_at: "2026-11-20T18:00:00Z" }), MEMBERSHIP, new Set())).toBeNull();
    expect(grantedWindow(holder({ granted_on: "2026-11-25", deleted_at: "2026-11-20T18:00:00Z" }), MEMBERSHIP, new Set())).toBeNull();
  });

  it("ignores an offer that is not a membership", () => {
    expect(grantedWindow(holder({ offer_kajabi_id: "off_course" }), MEMBERSHIP, new Set())).toBeNull();
  });

  it("does not count a holder who also bought that offer: the purchase is their stint", () => {
    expect(grantedWindow(holder(), MEMBERSHIP, new Set([OFFER]))).toBeNull();
    // A purchase of some other offer says nothing about this one.
    expect(grantedWindow(holder(), MEMBERSHIP, new Set(["off_other"]))).not.toBeNull();
  });
});

describe("grantedWindowsByEmail", () => {
  it("keys windows by the member's email, skips contacts the Hub does not have, and does not double count a buyer", () => {
    const emails: Record<string, string> = { con_ada: "ada@example.test", con_bea: "bea@example.test" };
    const result = grantedWindowsByEmail(
      [holder(), holder({ contact_kajabi_id: "con_bea" }), holder({ contact_kajabi_id: "con_unknown" })],
      MEMBERSHIP,
      (id) => emails[id] ?? null,
      new Map([["bea@example.test", new Set([OFFER])]])
    );
    expect([...result.keys()]).toEqual(["ada@example.test"]);
  });
});

describe("the grant in the membership timeline", () => {
  const window = grantedWindow(holder({ granted_on: "2026-11-01" }), MEMBERSHIP, new Set())!;
  const at = (d: string) => new Date(`${d}T12:00:00Z`).getTime();
  const stateAt = (segments: ReturnType<typeof buildMembershipTimeline>, d: string) =>
    segments.find((s) => s.startDate.getTime() <= at(d) && (s.endDate === null || s.endDate.getTime() > at(d)))?.state ?? "gap";

  it("makes the member active from the grant day, open-ended", () => {
    const segments = buildMembershipTimeline([], [], [], [window]);
    expect(segments).toHaveLength(1);
    expect(segments[0]).toMatchObject({ state: "active", endDate: null, reasonTags: [GRANTED_LABEL] });
    expect(stateAt(segments, "2026-12-01")).toBe("active");
  });

  it("lets a hiatus win over the grant", () => {
    const segments = buildMembershipTimeline([], [{ id: "h1", start_date: "2026-11-10", end_date: null, reason: null, notes: null }], [], [window]);
    expect(stateAt(segments, "2026-11-05")).toBe("active");
    expect(stateAt(segments, "2026-11-20")).toBe("hiatus");
  });

  it("is active only until the day it was revoked", () => {
    const revoked = grantedWindow(holder({ granted_on: "2026-11-01", deleted_at: "2026-11-20T15:00:00Z" }), MEMBERSHIP, new Set())!;
    const segments = buildMembershipTimeline([], [], [], [revoked]);
    expect(stateAt(segments, "2026-11-15")).toBe("active");
    expect(stateAt(segments, "2026-11-25")).toBe("gap");
  });
});

describe("loadMemberCoverage with a grant", () => {
  const ADA = "mbr_AAAAAAAAAAA1";
  const sub = { attributes: { subscription: true } };
  const repos = (extra: Record<string, unknown[]> = {}) =>
    createInMemoryRepos(
      new InMemoryDataset({
        members: [{ id: ADA, name: "Ada Example", email: "ada@example.test" }],
        kajabiOffers: [
          { kajabi_offer_id: OFFER, name: "Yes, girl! I see you!", data: sub },
          { kajabi_offer_id: "off_course", name: "Example Course", data: { attributes: { subscription: false } } },
        ],
        kajabiContacts: [{ kajabi_contact_id: "con_ada", email: "Ada@example.test", name: "Ada Example" }],
        kajabiOfferHolders: [
          { offer_kajabi_id: OFFER, contact_kajabi_id: "con_ada", first_seen_at: "2026-11-20T15:00:00Z", fetched_at: "2026-11-20T15:00:00Z", granted_on: null, deleted_at: null },
          { offer_kajabi_id: "off_course", contact_kajabi_id: "con_ada", first_seen_at: "2026-11-20T15:00:00Z", fetched_at: "2026-11-20T15:00:00Z", granted_on: null, deleted_at: null },
        ],
        ...extra,
      } as never)
    );

  it("reads a purchase-less holder of a membership offer as an open-ended granted window", async () => {
    expect(await loadMemberCoverage(repos(), ADA, ["ada@example.test"], "2026-12-02")).toEqual([
      { start: "2026-11-20", end: null, label: GRANTED_LABEL, source: "granted" },
    ]);
  });

  it("reads nothing once the holder bought the offer", async () => {
    const withPurchase = repos({
      kajabiCustomers: [{ kajabi_customer_id: "cust_ada", email: "ada@example.test", data: {} }],
      kajabiPurchases: [{ kajabi_purchase_id: "p1", kajabi_customer_id: "cust_ada", kajabi_offer_id: OFFER, status: "active", created_at_kajabi: "2026-11-01T15:00:00Z", effective_start_at: "2026-11-01T15:00:00Z", deactivated_at: null }],
    });
    expect(await loadMemberCoverage(withPurchase, ADA, ["ada@example.test"], "2026-12-02")).toEqual([]);
  });

  it("reads nothing for a member who is not a Kajabi contact", async () => {
    expect(await loadMemberCoverage(repos(), ADA, ["someone.else@example.test"], "2026-12-02")).toEqual([]);
  });
});

describe("buildMemberTimelines with a grant", () => {
  const input = (extra: Partial<TimelineInputs> = {}): TimelineInputs => ({
    members: [{ id: "mbr_ada", email: "ada@example.test", staffRole: null }],
    emailAliases: [],
    kajabiCustomers: [],
    purchases: [],
    offers: [{ kajabi_offer_id: OFFER, name: "Yes, girl! I see you!", data: { attributes: { subscription: true } } as never, trial_period_days: null }],
    stripeTrialInfo: new Map(),
    hiatuses: [],
    programWindows: [],
    sponsored: [],
    stripeCustomers: [],
    stripeSubscriptions: [],
    membershipProductIds: new Set(),
    today: "2026-12-02",
    grantHolders: [holder({ granted_on: "2026-11-01" })],
    kajabiContacts: [{ kajabi_contact_id: "con_ada", email: "Ada@example.test" }],
    ...extra,
  });

  it("gives a purchase-less holder an active, open-ended stretch starting at Eastern midnight of the grant day", () => {
    const [ada] = buildMemberTimelines(input());
    expect(ada.segments).toHaveLength(1);
    expect(ada.segments[0]).toMatchObject({ state: "active", endDate: null });
    expect(ada.segments[0].startDate.toISOString()).toBe("2026-11-01T04:00:00.000Z");
  });

  it("does not count the grant a second time for a holder who bought the offer", () => {
    const [ada] = buildMemberTimelines(
      input({
        kajabiCustomers: [{ kajabi_customer_id: "cust_ada", email: "ada@example.test" }],
        purchases: [{ kajabi_purchase_id: "p1", kajabi_customer_id: "cust_ada", kajabi_offer_id: OFFER, status: "active", amount_in_cents: 4700, created_at_kajabi: "2026-10-01T15:00:00Z", effective_start_at: "2026-10-01T15:00:00Z", deactivated_at: null }],
      })
    );
    expect(ada.segments).toHaveLength(1);
    expect(ada.segments[0].reasonTags).toEqual(["Membership"]);
  });
});
