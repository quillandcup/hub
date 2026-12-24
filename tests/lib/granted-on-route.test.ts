import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { InMemoryDataset } from "@/lib/data/in-memory";
import { createInMemoryRepos } from "@/lib/data/repos";
import { isSaneGrantedOn, MAX_GRANTED_ON_ENTRIES } from "@/lib/courses/granted-on";
import { resetClock, setClock } from "@/lib/clock";

// GET and POST /api/import/kajabi-offer-holders/granted-on: the repositories are the in-memory twins. Invented people only.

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

import { GET, POST } from "@/app/api/import/kajabi-offer-holders/granted-on/route";

// "Today" is 1 December 2026, 10:00 in New York.
const NOW = Date.parse("2026-12-01T15:00:00Z");
afterEach(() => resetClock());

const URL_BASE = "http://localhost/api/import/kajabi-offer-holders/granted-on";
const get = (course?: string) => GET(new NextRequest(course === undefined ? URL_BASE : `${URL_BASE}?course=${course}`));
const post = (body: unknown) => POST(new NextRequest(URL_BASE, { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body) }));

const COURSE = "kc-timed";
const OFFER = "off-timed";
const OFFER_2 = "off-timed-2";
const holder = (contact: string, over: Record<string, unknown> = {}) => ({
  offer_kajabi_id: OFFER,
  contact_kajabi_id: contact,
  fetched_at: "2026-12-01T00:00:00Z",
  first_seen_at: "2026-12-01T00:00:00Z",
  deleted_at: null,
  granted_on: null,
  ...over,
});
const contact = (id: string, email: string) => ({ kajabi_contact_id: id, email, name: null, data: {}, imported_at: "2026-01-01T00:00:00Z" });
const stored = (c: string, offer = OFFER) => dataset.kajabiOfferHolders.find((h) => h.contact_kajabi_id === c && h.offer_kajabi_id === offer)!;

beforeEach(() => {
  setClock({ now: () => NOW, sleep: async () => {} });
  auth = "ok";
  dataset = new InMemoryDataset({
    members: [
      { id: "mbr_AAAAAAAAAAA1", name: "Ada Example", email: "ada@example.test" },
      { id: "mbr_AAAAAAAAAAA2", name: "Bea Example", email: "bea@example.test" },
    ],
    emailAliases: [{ id: "mea_AAAAAAAAAAA1", memberId: "mbr_AAAAAAAAAAA1", active: true, alias_email: "ada-old@example.test", canonical_email: "ada@example.test" }],
    kajabiContacts: [
      contact("c-ada", "ada-old@example.test"), // holds under her old address; she bought under the new one
      contact("c-bea", "bea@example.test"),
      contact("c-cy", "cy@example.test"),
      contact("c-dated", "dated@example.test"),
      contact("c-both", "both@example.test"),
      // c-late has no contact row yet
    ],
    kajabiCustomers: [{ kajabi_customer_id: "cust-ada", email: "ada@example.test" }],
    kajabiPurchases: [{ kajabi_purchase_id: "p-ada", kajabi_customer_id: "cust-ada", kajabi_offer_id: OFFER, created_at_kajabi: "2026-01-10T00:00:00Z", deactivated_at: null }],
    kajabiCourses: [
      { kajabi_id: COURSE, title: "Timed Course", deleted_at: null },
      { kajabi_id: "kc-life", title: "Lifetime Course", deleted_at: null },
    ] as never,
    kajabiCourseOffers: [
      { course_kajabi_id: COURSE, offer_kajabi_id: OFFER, deleted_at: null },
      { course_kajabi_id: COURSE, offer_kajabi_id: OFFER_2, deleted_at: null },
      { course_kajabi_id: "kc-life", offer_kajabi_id: "off-life", deleted_at: null },
    ] as never,
    courses: [
      { id: "crs_AAAAAAAAAAA1", source: "kajabi", source_key: COURSE, slug: "timed", is_draft: false, access_duration: "P1Y", launch_at: null },
      { id: "crs_AAAAAAAAAAA2", source: "kajabi", source_key: "kc-life", slug: "life", is_draft: false, access_duration: null, launch_at: null },
    ] as never,
    kajabiOfferHolders: [
      holder("c-ada"),
      holder("c-bea"),
      holder("c-cy"),
      holder("c-dated", { granted_on: "2026-10-31" }),
      holder("c-both"),
      holder("c-both", { offer_kajabi_id: OFFER_2 }),
      holder("c-late"),
      holder("c-gone", { deleted_at: "2026-11-01T00:00:00Z" }),
      holder("c-life", { offer_kajabi_id: "off-life" }),
    ] as never,
  });
  repos = createInMemoryRepos(dataset);
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("isSaneGrantedOn", () => {
  it("accepts a real day from 2015 to today, and nothing else", () => {
    const today = "2026-12-01";
    expect(isSaneGrantedOn("2026-10-31", today)).toBe(true);
    expect(isSaneGrantedOn("2015-01-01", today)).toBe(true);
    expect(isSaneGrantedOn("2026-12-01", today)).toBe(true);
    expect(isSaneGrantedOn("2026-12-02", today)).toBe(false); // the future
    expect(isSaneGrantedOn("2014-12-31", today)).toBe(false);
    expect(isSaneGrantedOn("2026-02-30", today)).toBe(false);
    expect(isSaneGrantedOn("2026-2-3", today)).toBe(false);
    expect(isSaneGrantedOn("October 31, 2026", today)).toBe(false);
    expect(isSaneGrantedOn(20261031, today)).toBe(false);
    expect(isSaneGrantedOn(null, today)).toBe(false);
  });
});

describe("GET /api/import/kajabi-offer-holders/granted-on", () => {
  it("needs a signed-in caller with the pipeline permission and a course", async () => {
    auth = "anonymous";
    expect((await get(COURSE)).status).toBe(401);
    auth = "forbidden";
    expect((await get(COURSE)).status).toBe(403);
    auth = "ok";
    expect((await get()).status).toBe(400);
    expect((await get("nope")).status).toBe(404);
  });

  it("lists, by Kajabi id, the live holders with no purchase and no date, and counts the rest", async () => {
    const response = await get(COURSE);
    expect(response.status).toBe(200);
    const json = await response.json();
    expect(json.course).toEqual({ kajabiId: COURSE, title: "Timed Course", accessDuration: "P1Y", timed: true, known: true });
    // c-ada bought (under her alias), c-dated has a day, c-late has no contact yet, c-gone left, c-life is another course
    expect(json.contactIds).toEqual(["c-bea", "c-both", "c-cy"]);
    expect(json.counts).toEqual({ liveHolders: 6, bought: 1, dated: 1, contactNotSynced: 1, removed: 0, needDate: 3 });
    expect(JSON.stringify(json)).not.toMatch(/example\.test/);
  });

  it("says a lifetime course is not timed", async () => {
    const json = await (await get("kc-life")).json();
    expect(json.course).toMatchObject({ timed: false, accessDuration: null, known: true });
  });

  it("says when the Hub has not processed the course yet, so its access length is unknown", async () => {
    dataset.courses.length = 0;
    const json = await (await get(COURSE)).json();
    expect(json.course).toMatchObject({ timed: false, accessDuration: null, known: false });
  });
});

describe("POST /api/import/kajabi-offer-holders/granted-on", () => {
  it("needs a signed-in caller with the pipeline permission", async () => {
    auth = "anonymous";
    expect((await post({ course: COURSE, dates: [] })).status).toBe(401);
    auth = "forbidden";
    expect((await post({ course: COURSE, dates: [] })).status).toBe(403);
  });

  it("answers a bad body with 400 and an unknown course with 404", async () => {
    expect((await post("{not json")).status).toBe(400);
    expect((await post({ dates: [] })).status).toBe(400);
    expect((await post({ course: COURSE })).status).toBe(400);
    expect((await post({ course: COURSE, dates: new Array(MAX_GRANTED_ON_ENTRIES + 1).fill({}) })).status).toBe(400);
    expect((await post({ course: "nope", dates: [] })).status).toBe(404);
  });

  it("is a dry run unless told otherwise: it counts what it would write and writes nothing", async () => {
    for (const extra of [{}, { dryRun: true }, { dryRun: "no" }]) {
      const json = await (await post({ course: COURSE, dates: [{ contactId: "c-bea", grantedOn: "2026-10-31" }], ...extra })).json();
      expect(json).toMatchObject({ success: true, dryRun: true, received: 1, set: 1, changed: 0, unchanged: 0, rows: 1 });
      expect(stored("c-bea").granted_on).toBeNull();
    }
  });

  it("writes granted_on of the contact's live rows for the course's offers and nothing else, and a repeat changes nothing", async () => {
    const before = JSON.stringify(dataset.kajabiOfferHolders.map(({ granted_on: _g, ...rest }) => rest));
    const dates = [
      { contactId: "c-bea", grantedOn: "2026-10-31" },
      { contactId: "c-both", grantedOn: "2026-09-02" }, // holds two offers of the course: both rows
    ];
    const first = await (await post({ course: COURSE, dates, dryRun: false })).json();
    expect(first).toMatchObject({ dryRun: false, set: 2, changed: 0, unchanged: 0, rows: 3 });
    expect(stored("c-bea").granted_on).toBe("2026-10-31");
    expect(stored("c-both").granted_on).toBe("2026-09-02");
    expect(stored("c-both", OFFER_2).granted_on).toBe("2026-09-02");
    expect(stored("c-cy").granted_on).toBeNull();
    expect(stored("c-life", "off-life").granted_on).toBeNull();
    expect(JSON.stringify(dataset.kajabiOfferHolders.map(({ granted_on: _g, ...rest }) => rest))).toBe(before);

    const second = await (await post({ course: COURSE, dates, dryRun: false })).json();
    expect(second).toMatchObject({ set: 0, changed: 0, unchanged: 2, rows: 0 });
    const targets = await (await get(COURSE)).json();
    expect(targets.contactIds).toEqual(["c-cy"]);
  });

  it("replaces a stored day only with a different one, and says so", async () => {
    const json = await (await post({ course: COURSE, dates: [{ contactId: "c-dated", grantedOn: "2026-10-30" }, { contactId: "c-bea", grantedOn: "2026-10-31" }], dryRun: false })).json();
    expect(json).toMatchObject({ set: 1, changed: 1, unchanged: 0, rows: 2 });
    expect(stored("c-dated").granted_on).toBe("2026-10-30");
    const same = await (await post({ course: COURSE, dates: [{ contactId: "c-dated", grantedOn: "2026-10-30" }], dryRun: false })).json();
    expect(same).toMatchObject({ changed: 0, unchanged: 1, rows: 0 });
  });

  it("refuses insane days, contacts that are not live holders of this course, and a contact given two different days", async () => {
    const json = await (
      await post({
        course: COURSE,
        dryRun: false,
        dates: [
          { contactId: "c-bea", grantedOn: "2026-12-02" }, // tomorrow in New York
          { contactId: "c-cy", grantedOn: "2014-06-01" },
          { contactId: "c-cy", grantedOn: "2026-02-30" },
          { contactId: "c-gone", grantedOn: "2026-10-31" }, // revoked
          { contactId: "c-life", grantedOn: "2026-10-31" }, // another course's holder
          { contactId: "nobody", grantedOn: "2026-10-31" },
          { contactId: 7, grantedOn: "2026-10-31" },
          null,
          { contactId: "c-both", grantedOn: "2026-10-01" },
          { contactId: "c-both", grantedOn: "2026-10-02" }, // two days for one contact: neither is written
          { contactId: "c-ada", grantedOn: "2026-10-31" }, // fine: a holder (a buyer is the target list's call)
          { contactId: "c-ada", grantedOn: "2026-10-31" }, // the same day twice is one answer
        ],
      })
    ).json();
    expect(json).toMatchObject({ received: 12, set: 1, changed: 0, unchanged: 0, rejected: { invalidDate: 3, notLiveHolder: 5, conflicting: 1 } });
    expect(dataset.kajabiOfferHolders.filter((h) => h.granted_on).map((h) => h.contact_kajabi_id).sort()).toEqual(["c-ada", "c-dated"]);
    expect(stored("c-both").granted_on).toBeNull();
  });

  it("does not let the Kajabi sync forget a stored day", async () => {
    await post({ course: COURSE, dates: [{ contactId: "c-bea", grantedOn: "2026-10-31" }], dryRun: false });
    await repos.kajabiCourses.softDeleteOfferHolders(OFFER, ["c-bea"], "2026-12-01T00:00:00Z");
    await repos.kajabiCourses.upsertOfferHolders([{ offer_kajabi_id: OFFER, contact_kajabi_id: "c-bea", fetched_at: "2026-12-02T00:00:00Z", deleted_at: null }]);
    expect(stored("c-bea")).toMatchObject({ deleted_at: null, granted_on: "2026-10-31" });
    // a revoked holder is not written to
    await repos.kajabiCourses.softDeleteOfferHolders(OFFER, ["c-bea"], "2026-12-03T00:00:00Z");
    await repos.kajabiCourses.setOfferHolderGrantedOn([{ offer_kajabi_id: OFFER, contact_kajabi_id: "c-bea", granted_on: "2026-01-01" }]);
    expect(stored("c-bea").granted_on).toBe("2026-10-31");
  });

  it("answers 500 when a repository call fails", async () => {
    vi.spyOn(repos.kajabiCourses, "liveCourses").mockRejectedValue(new Error("database down"));
    const response = await post({ course: COURSE, dates: [] });
    expect(response.status).toBe(500);
    expect((await response.json()).error).toBe("database down");
    expect((await get(COURSE)).status).toBe(500);
  });
});
