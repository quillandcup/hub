import { beforeEach, describe, expect, it, vi } from "vitest";
import { InMemoryDataset } from "@/lib/data/in-memory";
import { createInMemoryRepos } from "@/lib/data/repos";
import { buildHolderMatcher, importOfferHolders, OFFER_HOLDERS_TIME_BUDGET_MS } from "@/lib/courses/offer-holders";
import { rebuildCourseAccess } from "@/lib/courses/process";
import { removalHash } from "@/lib/data/removal-hash";
import { resetClock, setClock } from "@/lib/clock";

// Invented people only. Kajabi is faked: `holdersOf` is what GET /v1/contacts?filter[has_offer_id] returns, as contact ids.

const ADA = "mbr_AAAAAAAAAAA1"; // buys O1 and is also a holder
const BEA = "mbr_AAAAAAAAAAA2"; // granted
const CY = "mbr_AAAAAAAAAAA3"; // granted, listed under an old address that is her active alias
const DEE = "mbr_AAAAAAAAAAA4"; // her own address is also someone else's alias: ambiguous

const COURSE_LIFETIME = "kc-life";
const COURSE_TIMED = "kc-timed";
const OFFER_LIFE = "off-life";
const OFFER_TIMED = "off-timed";
const SILVER_LIFE = "crs_AAAAAAAAAAA1";
const SILVER_TIMED = "crs_AAAAAAAAAAA2";

const contact = (id: string, email: string) => ({ kajabi_contact_id: id, email, name: null, data: {}, imported_at: "2026-01-01T00:00:00Z" });

function world(extra: Record<string, unknown> = {}) {
  const dataset = new InMemoryDataset({
    members: [
      { id: ADA, name: "Ada Example", email: "ada@example.test" },
      { id: BEA, name: "Bea Example", email: "bea@example.test" },
      { id: CY, name: "Cy Example", email: "cy@example.test" },
      { id: DEE, name: "Dee Example", email: "dee@example.test" },
    ],
    emailAliases: [
      { id: "mea_AAAAAAAAAAA1", memberId: CY, active: true, alias_email: "cy-old@example.test", canonical_email: "cy@example.test" },
      { id: "mea_AAAAAAAAAAA2", memberId: ADA, active: true, alias_email: "dee@example.test", canonical_email: "ada@example.test" },
    ],
    kajabiContacts: [
      contact("c-ada", "Ada@Example.test"),
      contact("c-bea", "bea@example.test"),
      contact("c-cy", "cy-old@example.test"),
      contact("c-stranger", "stranger@example.test"),
      contact("c-gone", "gone@example.test"),
      contact("c-dee", "dee@example.test"),
      // c-late has no contact row yet
    ],
    kajabiCustomers: [{ kajabi_customer_id: "cust-ada", email: "ada@example.test" }],
    kajabiPurchases: [
      { kajabi_purchase_id: "p-ada", kajabi_customer_id: "cust-ada", kajabi_offer_id: OFFER_LIFE, created_at_kajabi: "2026-01-10T00:00:00Z", deactivated_at: null },
    ],
    kajabiCourses: [
      { kajabi_id: COURSE_LIFETIME, title: "Lifetime Course", deleted_at: null },
      { kajabi_id: COURSE_TIMED, title: "Timed Course", deleted_at: null },
    ] as never,
    kajabiCourseOffers: [
      { course_kajabi_id: COURSE_LIFETIME, offer_kajabi_id: OFFER_LIFE, deleted_at: null },
      { course_kajabi_id: COURSE_TIMED, offer_kajabi_id: OFFER_TIMED, deleted_at: null },
    ] as never,
    courses: [
      { id: SILVER_LIFE, source: "kajabi", source_key: COURSE_LIFETIME, slug: "lifetime-course", is_draft: false, access_duration: null, launch_at: null },
      { id: SILVER_TIMED, source: "kajabi", source_key: COURSE_TIMED, slug: "timed-course", is_draft: false, access_duration: "P1Y", launch_at: "2027-03-01T00:00:00.000Z" },
    ] as never,
    removalTombstones: [{ kind: "email", key_hash: removalHash("gone@example.test"), created_at: "2026-01-01T00:00:00Z" }],
    ...extra,
  });
  return { dataset, repos: createInMemoryRepos(dataset) };
}

type Fetch = (offerId: string) => Promise<string[]>;
const fetching = (byOffer: Record<string, string[] | Error>): { fetchOfferHolders: Fetch } & { calls: string[] } => {
  const calls: string[] = [];
  return {
    calls,
    fetchOfferHolders: async (offerId) => {
      calls.push(offerId);
      const r = byOffer[offerId] ?? [];
      if (r instanceof Error) throw r;
      return r;
    },
  };
};

const ALL_LIFE = ["c-ada", "c-bea", "c-cy", "c-stranger", "c-gone", "c-dee", "c-late"];
const T1 = () => new Date("2027-01-05T10:00:00Z");
const T2 = () => new Date("2027-01-06T10:00:00Z");

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("buildHolderMatcher", () => {
  const ids = new Map([["a@example.test", "m1"], ["b@example.test", "m2"]]);
  it("matches by own address or by an active alias, whatever the case", () => {
    const m = buildHolderMatcher([{ alias_email: "old@example.test", canonical_email: "a@example.test" }], ids);
    expect(m.match("A@example.test")).toEqual({ kind: "member", memberId: "m1", email: "a@example.test" });
    expect(m.match(" old@example.test ")).toEqual({ kind: "member", memberId: "m1", email: "a@example.test" });
    expect(m.match("nobody@example.test")).toEqual({ kind: "unmatched" });
    expect(m.canonical("OLD@example.test")).toBe("a@example.test");
  });
  it("never guesses between two members", () => {
    const m = buildHolderMatcher(
      [
        { alias_email: "b@example.test", canonical_email: "a@example.test" }, // another member's own address, also an alias
        { alias_email: "x@example.test", canonical_email: "a@example.test" },
        { alias_email: "x@example.test", canonical_email: "b@example.test" }, // an alias with two targets
      ],
      ids
    );
    expect(m.match("b@example.test")).toEqual({ kind: "ambiguous" });
    expect(m.match("x@example.test")).toEqual({ kind: "ambiguous" });
    expect(m.canonical("x@example.test")).toBe("x@example.test");
  });
});

describe("importOfferHolders", () => {
  it("counts what it would do and stores nothing on a dry run", async () => {
    const { dataset, repos } = world();
    const kajabi = fetching({ [OFFER_LIFE]: ALL_LIFE });
    const summary = await importOfferHolders(repos, kajabi, { dryRun: true, now: T1 });

    expect(dataset.kajabiOfferHolders).toEqual([]);
    expect(summary.dryRun).toBe(true);
    const life = summary.offers.find((o) => o.offerId === OFFER_LIFE)!;
    expect(life).toMatchObject({
      ok: true,
      holders: 7,
      grantOnly: 4, // bea, cy, stranger, dee: ada bought it; gone is removed; late is unknown
      grantOnlyMatched: 2, // bea, cy
      matched: 3, // ada, bea, cy
      keptWithNoMember: 1,
      ambiguous: 1,
      removed: 1,
      contactNotSynced: 1,
      added: 6, // everything but the removed address
      restored: 0,
      revoked: 0,
    });
    const course = summary.courses.find((c) => c.kajabiId === COURSE_LIFETIME)!;
    expect(course).toMatchObject({ slug: "lifetime-course", timed: false, timedAndAffected: false, holders: 7, grantOnlyMatched: 2 });
    const timed = summary.courses.find((c) => c.kajabiId === COURSE_TIMED)!;
    expect(timed).toMatchObject({ timed: true, accessDuration: "P1Y", holders: 0, timedAndAffected: false });
    // counts only: no address or contact id anywhere in the answer
    const text = JSON.stringify(summary);
    expect(text).not.toMatch(/example\.test|c-ada|c-bea/);
  });

  it("stores the holders, keeps the first-seen time, and a second run changes nothing", async () => {
    const { dataset, repos } = world();
    const kajabi = fetching({ [OFFER_LIFE]: ALL_LIFE });
    await importOfferHolders(repos, kajabi, { dryRun: false, now: T1 });

    const stored = dataset.kajabiOfferHolders.map((h) => h.contact_kajabi_id).sort();
    expect(stored).toEqual(["c-ada", "c-bea", "c-cy", "c-dee", "c-late", "c-stranger"]); // c-gone: removed, never stored
    expect(dataset.kajabiOfferHolders.every((h) => h.first_seen_at === T1().toISOString() && h.deleted_at === null)).toBe(true);
    expect(JSON.stringify(dataset.kajabiOfferHolders)).not.toMatch(/example\.test/); // no address is stored

    const before = JSON.stringify(dataset.kajabiOfferHolders);
    const again = await importOfferHolders(repos, kajabi, { dryRun: false, now: T2 });
    expect(JSON.stringify(dataset.kajabiOfferHolders)).toBe(before);
    expect(again.offers.find((o) => o.offerId === OFFER_LIFE)).toMatchObject({ added: 0, restored: 0, revoked: 0, unchanged: 6 });
  });

  it("soft-deletes a holder missing from a full fetch, and restores one that comes back with its first-seen time", async () => {
    const { dataset, repos } = world();
    await importOfferHolders(repos, fetching({ [OFFER_LIFE]: ["c-ada", "c-bea", "c-cy"] }), { dryRun: false, now: T1 });
    const revoked = await importOfferHolders(repos, fetching({ [OFFER_LIFE]: ["c-ada", "c-cy"] }), { dryRun: false, now: T2 });

    expect(revoked.offers.find((o) => o.offerId === OFFER_LIFE)).toMatchObject({ revoked: 1 });
    expect(dataset.kajabiOfferHolders.find((h) => h.contact_kajabi_id === "c-bea")!.deleted_at).toBe(T2().toISOString());
    expect(dataset.kajabiOfferHolders.find((h) => h.contact_kajabi_id === "c-ada")!.deleted_at).toBeNull();

    const back = await importOfferHolders(repos, fetching({ [OFFER_LIFE]: ["c-ada", "c-bea", "c-cy"] }), { dryRun: false, now: () => new Date("2027-01-07T10:00:00Z") });
    expect(back.offers.find((o) => o.offerId === OFFER_LIFE)).toMatchObject({ restored: 1, added: 0 });
    expect(dataset.kajabiOfferHolders.find((h) => h.contact_kajabi_id === "c-bea")).toMatchObject({ deleted_at: null, first_seen_at: T1().toISOString() });
  });

  it("deletes nothing from an offer whose fetch failed, and still works the other offers", async () => {
    const { dataset, repos } = world();
    await importOfferHolders(repos, fetching({ [OFFER_LIFE]: ["c-ada", "c-bea"], [OFFER_TIMED]: ["c-cy"] }), { dryRun: false, now: T1 });

    const summary = await importOfferHolders(repos, fetching({ [OFFER_LIFE]: new Error("Kajabi API error (500)"), [OFFER_TIMED]: [] }), { dryRun: false, now: T2 });

    expect(summary.totals).toMatchObject({ failedOffers: 1, revoked: 1 }); // only the timed offer's holder, from a successful empty fetch
    expect(summary.offers.find((o) => o.offerId === OFFER_LIFE)).toMatchObject({ ok: false, error: "Kajabi API error (500)", revoked: 0 });
    expect(summary.courses.find((c) => c.kajabiId === COURSE_LIFETIME)!.failedOffers).toBe(1);
    const live = dataset.kajabiOfferHolders.filter((h) => h.deleted_at === null).map((h) => h.contact_kajabi_id).sort();
    expect(live).toEqual(["c-ada", "c-bea"]);
  });

  it("leaves offers it has no time for to the next run, without touching them", async () => {
    const { dataset, repos } = world();
    await importOfferHolders(repos, fetching({ [OFFER_TIMED]: ["c-cy"] }), { dryRun: false, now: T1 });
    let t = 0;
    setClock({ now: () => t, sleep: async () => {} });
    try {
      const kajabi = fetching({ [OFFER_LIFE]: ["c-ada"], [OFFER_TIMED]: [] });
      kajabi.fetchOfferHolders = async (offerId: string) => {
        kajabi.calls.push(offerId);
        t += OFFER_HOLDERS_TIME_BUDGET_MS + 1; // the first offer takes the whole budget
        return offerId === OFFER_LIFE ? ["c-ada"] : [];
      };
      const summary = await importOfferHolders(repos, kajabi, { dryRun: false, now: T2 });
      expect(kajabi.calls).toEqual([OFFER_LIFE]);
      expect(summary.offers.find((o) => o.offerId === OFFER_TIMED)).toMatchObject({ ok: false, revoked: 0 });
      expect(dataset.kajabiOfferHolders.find((h) => h.contact_kajabi_id === "c-cy")!.deleted_at).toBeNull();
    } finally {
      resetClock();
    }
  });

  it("flags a timed course with grant-only members it would give access", async () => {
    const { repos } = world();
    const summary = await importOfferHolders(repos, fetching({ [OFFER_TIMED]: ["c-bea", "c-ada"] }), { dryRun: true, now: T1 });
    expect(summary.courses.find((c) => c.kajabiId === COURSE_TIMED)).toMatchObject({ timed: true, grantOnly: 2, grantOnlyMatched: 2, timedAndAffected: true });
  });

  it("counts the grant-only holders of a timed course that still have no real grant day, and none on a lifetime course", async () => {
    const { repos } = world();
    const both = fetching({ [OFFER_TIMED]: ["c-bea", "c-cy"], [OFFER_LIFE]: ["c-bea", "c-stranger"] });
    const before = await importOfferHolders(repos, both, { dryRun: false, now: T1 });
    expect(before.courses.find((c) => c.kajabiId === COURSE_TIMED)).toMatchObject({ grantOnly: 2, grantOnlyWithoutDate: 2 });
    expect(before.courses.find((c) => c.kajabiId === COURSE_LIFETIME)).toMatchObject({ grantOnly: 2, grantOnlyWithoutDate: 0 });
    expect(before.totals.grantOnlyWithoutDate).toBe(2);

    // bea's real day is captured (on the timed course's offer only): she no longer counts, and a sync keeps her day
    await repos.kajabiCourses.setOfferHolderGrantedOn([{ offer_kajabi_id: OFFER_TIMED, contact_kajabi_id: "c-bea", granted_on: "2026-10-31" }]);
    const after = await importOfferHolders(repos, both, { dryRun: true, now: T2 });
    expect(after.courses.find((c) => c.kajabiId === COURSE_TIMED)).toMatchObject({ grantOnlyWithoutDate: 1 });
    expect(after.totals.grantOnlyWithoutDate).toBe(1);
    await importOfferHolders(repos, both, { dryRun: false, now: T2 });
    const stored = await repos.kajabiCourses.offerHolders([OFFER_TIMED]);
    expect(stored.find((h) => h.contact_kajabi_id === "c-bea")!.granted_on).toBe("2026-10-31");
  });
});

describe("course access from held offers", () => {
  const life = { id: SILVER_LIFE, kajabi_id: COURSE_LIFETIME, access_duration: null, launch_at: null };
  const timed = { id: SILVER_TIMED, kajabi_id: COURSE_TIMED, access_duration: "P1Y", launch_at: "2027-03-01T00:00:00.000Z" };
  const rows = async (repos: ReturnType<typeof world>["repos"], courseId: string) =>
    (await repos.courseProgress.accessOfCourses([courseId])).map((r) => [r.member_id, r.origin]).sort();

  it("gives a grant-only holder access like a purchase would, one row for a buyer who also holds the offer", async () => {
    const { repos } = world();
    await importOfferHolders(repos, fetching({ [OFFER_LIFE]: ALL_LIFE }), { dryRun: false, now: T1 });
    await rebuildCourseAccess(repos, [life]);

    // ada: her purchase; bea and cy (under her old address): held; nobody else: unmatched, ambiguous, removed and not-synced holders get nothing
    expect(await rows(repos, SILVER_LIFE)).toEqual([[ADA, "purchase"], [BEA, "offer_holder"], [CY, "offer_holder"]]);
  });

  it("starts a held offer when the Hub first saw it, but never before the course opens, and ends it per the course's duration", async () => {
    const { repos } = world();
    await importOfferHolders(repos, fetching({ [OFFER_TIMED]: ["c-bea"] }), { dryRun: false, now: T1 });
    await rebuildCourseAccess(repos, [timed]);
    const [row] = await repos.courseProgress.accessOfCourses([SILVER_TIMED]);
    expect(row).toMatchObject({ member_id: BEA, origin: "offer_holder" });
    expect(new Date(row.starts_at).toISOString()).toBe("2027-03-01T00:00:00.000Z"); // launch is later than first seen (2027-01-05)
    expect(new Date(row.ends_at!).toISOString()).toBe("2028-03-01T00:00:00.000Z");

    // once the course is open, the first-seen day is the start
    await rebuildCourseAccess(repos, [{ ...timed, launch_at: "2026-06-01T00:00:00.000Z" }]);
    const [open] = await repos.courseProgress.accessOfCourses([SILVER_TIMED]);
    expect(new Date(open.starts_at).toISOString()).toBe(T1().toISOString());
    expect(new Date(open.ends_at!).toISOString()).toBe("2028-01-05T10:00:00.000Z");
  });

  it("starts a held offer on the day it was granted (the org's start of that day) when it is known, never before the course opens", async () => {
    const { repos } = world();
    await importOfferHolders(repos, fetching({ [OFFER_TIMED]: ["c-bea", "c-cy"] }), { dryRun: false, now: T1 });
    // bea: granted 31 October 2026 (daylight time: midnight in New York is 04:00 UTC). cy: granted before the course opened.
    await repos.kajabiCourses.setOfferHolderGrantedOn([
      { offer_kajabi_id: OFFER_TIMED, contact_kajabi_id: "c-bea", granted_on: "2026-10-31" },
      { offer_kajabi_id: OFFER_TIMED, contact_kajabi_id: "c-cy", granted_on: "2026-01-15" },
    ]);
    await rebuildCourseAccess(repos, [{ ...timed, launch_at: "2026-06-01T00:00:00.000Z" }]);
    const byMember = new Map((await repos.courseProgress.accessOfCourses([SILVER_TIMED])).map((r) => [r.member_id, r]));
    expect(new Date(byMember.get(BEA)!.starts_at).toISOString()).toBe("2026-10-31T04:00:00.000Z");
    expect(new Date(byMember.get(BEA)!.ends_at!).toISOString()).toBe("2027-10-31T04:00:00.000Z");
    expect(new Date(byMember.get(CY)!.starts_at).toISOString()).toBe("2026-06-01T00:00:00.000Z");

    // a later launch still wins over the real day
    await rebuildCourseAccess(repos, [{ ...timed, launch_at: "2027-03-01T00:00:00.000Z" }]);
    const [first] = (await repos.courseProgress.accessOfCourses([SILVER_TIMED])).filter((r) => r.member_id === BEA);
    expect(new Date(first.starts_at).toISOString()).toBe("2027-03-01T00:00:00.000Z");
  });

  it("takes access away when Kajabi revokes the offer, but not when a fetch fails", async () => {
    const { repos } = world();
    await importOfferHolders(repos, fetching({ [OFFER_LIFE]: ["c-bea", "c-cy"] }), { dryRun: false, now: T1 });
    await rebuildCourseAccess(repos, [life]);
    expect((await rows(repos, SILVER_LIFE)).map((r) => r[0])).toEqual([ADA, BEA, CY]);

    await importOfferHolders(repos, fetching({ [OFFER_LIFE]: new Error("Kajabi API error (503)") }), { dryRun: false, now: T2 });
    const kept = await rebuildCourseAccess(repos, [life]);
    expect(kept.removed.get(SILVER_LIFE) ?? 0).toBe(0);
    expect((await rows(repos, SILVER_LIFE)).map((r) => r[0])).toEqual([ADA, BEA, CY]);

    await importOfferHolders(repos, fetching({ [OFFER_LIFE]: ["c-cy"] }), { dryRun: false, now: T2 });
    const revoked = await rebuildCourseAccess(repos, [life]);
    expect(revoked.removed.get(SILVER_LIFE)).toBe(1);
    expect((await rows(repos, SILVER_LIFE)).map((r) => r[0])).toEqual([ADA, CY]);
  });

  it("keeps a staff grant for someone who is not a holder, and never derives access for a removed address", async () => {
    const { dataset, repos } = world();
    await importOfferHolders(repos, fetching({ [OFFER_LIFE]: ["c-bea"] }), { dryRun: false, now: T1 });
    dataset.courseAccessGrants.push({ id: "cag_AAAAAAAAAAA1", member_id: DEE, course_id: SILVER_LIFE, starts_at: "2026-01-01T00:00:00Z", ends_at: null } as never);
    await rebuildCourseAccess(repos, [life]);
    expect(await rows(repos, SILVER_LIFE)).toEqual([[ADA, "purchase"], [BEA, "offer_holder"], [DEE, "grant"]]);

    // Bea asks to be removed after her holder row was stored: her address is fingerprinted, so no access is derived for it.
    dataset.removalTombstones.push({ kind: "email", key_hash: removalHash("bea@example.test"), created_at: "2027-02-01T00:00:00Z" });
    await rebuildCourseAccess(repos, [life]);
    expect(await rows(repos, SILVER_LIFE)).toEqual([[ADA, "purchase"], [DEE, "grant"]]);
  });

  it("does not store a holder whose contact is already removed, and picks up a contact synced later", async () => {
    const { dataset, repos } = world();
    await repos.kajabiCourses.upsertOfferHolders([
      { offer_kajabi_id: OFFER_LIFE, contact_kajabi_id: "c-gone" },
      { offer_kajabi_id: OFFER_LIFE, contact_kajabi_id: "c-late" },
    ]);
    expect(dataset.kajabiOfferHolders.map((h) => h.contact_kajabi_id)).toEqual(["c-late"]);
    // c-late is synced as Bea's address next night: now matched
    dataset.kajabiContacts.push(contact("c-late", "bea@example.test") as never);
    await rebuildCourseAccess(repos, [life]);
    expect(await rows(repos, SILVER_LIFE)).toEqual([[ADA, "purchase"], [BEA, "offer_holder"]]);
  });
});
