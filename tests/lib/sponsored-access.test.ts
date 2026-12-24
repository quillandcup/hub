import { describe, expect, it } from "vitest";
import {
  IN_EXCHANGE_FOR_MAX,
  SUPPORTED_NOTE_MAX,
  cleanSponsoredInput,
  isSponsorKind,
  isSponsoredCovers,
  periodText,
  periodTouches,
  sponsorPhrase,
  sponsorablePurchases,
  withEventChoices,
  sponsoredInputError,
  type SponsoredAccessInput,
} from "@/lib/sponsored-access";

const ADA = "mbr_AAAAAAAAAAA1";
const BEA = "mbr_AAAAAAAAAAA2";

const membership = (extra: Partial<SponsoredAccessInput> = {}): SponsoredAccessInput => ({
  covers: "membership",
  startsOn: "2026-06-01",
  endsOn: "2026-08-31",
  kajabiPurchaseId: null,
  eventId: null,
  kind: "comped",
  giverMemberId: null,
  inExchangeFor: null,
  note: null,
  ...extra,
});

describe("cleanSponsoredInput", () => {
  it("trims, turns empty text into none, and keeps what applies to the kind of row", () => {
    expect(
      cleanSponsoredInput({ covers: "membership", startsOn: " 2026-06-01 ", endsOn: "", kajabiPurchaseId: "kp_1", eventId: "evt_1", kind: "comped", giverMemberId: BEA, inExchangeFor: "  hosting  ", note: "  " })
    ).toEqual(membership({ endsOn: null, inExchangeFor: "hosting" }));
  });

  it("drops the dates from a purchase, the event from a course, and the giver from a comped row", () => {
    expect(cleanSponsoredInput({ covers: "course", startsOn: "2026-06-01", kajabiPurchaseId: "kp_1", eventId: "evt_1", kind: "comped", giverMemberId: BEA })).toMatchObject({
      covers: "course",
      startsOn: null,
      endsOn: null,
      kajabiPurchaseId: "kp_1",
      eventId: null,
      giverMemberId: null,
    });
    expect(cleanSponsoredInput({ covers: "event", eventId: "evt_1", kind: "gifted", giverMemberId: BEA })).toMatchObject({ eventId: "evt_1", giverMemberId: BEA });
  });

  it("falls back to a comped membership period for anything unknown", () => {
    expect(cleanSponsoredInput({ covers: "boat", kind: "pirates" })).toMatchObject({ covers: "membership", kind: "comped" });
    expect(cleanSponsoredInput(null)).toMatchObject({ covers: "membership", startsOn: null });
  });
});

describe("sponsoredInputError", () => {
  it("accepts a comped period, an open-ended one, a one-day one and a gifted one with a giver", () => {
    expect(sponsoredInputError(membership(), ADA)).toBeNull();
    expect(sponsoredInputError(membership({ endsOn: null }), ADA)).toBeNull();
    expect(sponsoredInputError(membership({ endsOn: "2026-06-01" }), ADA)).toBeNull();
    expect(sponsoredInputError(membership({ kind: "gifted", giverMemberId: BEA }), ADA)).toBeNull();
    expect(sponsoredInputError(membership({ covers: "course", startsOn: null, endsOn: null, kajabiPurchaseId: "kp_1" }), ADA)).toBeNull();
    expect(sponsoredInputError(membership({ covers: "event", startsOn: null, endsOn: null, eventId: "evt_1" }), ADA)).toBeNull();
  });

  it("requires the giver of a gift, and someone other than the member", () => {
    expect(sponsoredInputError(membership({ kind: "gifted" }), ADA)).toBe("Choose the member who gave it.");
    expect(sponsoredInputError(membership({ kind: "gifted", giverMemberId: ADA }), ADA)).toBe("The giver has to be someone else.");
  });

  it("requires a first day, real dates, and a last day not before the first", () => {
    expect(sponsoredInputError(membership({ startsOn: null }), ADA)).toBe("Choose the first day it covers.");
    expect(sponsoredInputError(membership({ startsOn: "2026-02-30" }), ADA)).toBe("Choose the first day it covers.");
    expect(sponsoredInputError(membership({ endsOn: "next year" }), ADA)).toBe("The last day is not a date.");
    expect(sponsoredInputError(membership({ endsOn: "2026-05-31" }), ADA)).toBe("The last day can't be before the first.");
  });

  it("requires the purchase a purchase row covers", () => {
    expect(sponsoredInputError(membership({ covers: "program", startsOn: null, endsOn: null }), ADA)).toBe("Choose the purchase it covers.");
  });

  it("does not offer the scholarship yet, nor an unknown kind", () => {
    expect(sponsoredInputError(membership({ kind: "scholarship" }), ADA)).toBe("Choose who paid: comped or gifted.");
    expect(sponsoredInputError(membership({ covers: "boat" as never }), ADA)).toBe("Choose what it covers.");
  });

  it("limits the length of what staff type", () => {
    expect(sponsoredInputError(membership({ inExchangeFor: "x".repeat(IN_EXCHANGE_FOR_MAX + 1) }), ADA)).toMatch(/in exchange for/);
    expect(sponsoredInputError(membership({ note: "x".repeat(SUPPORTED_NOTE_MAX + 1) }), ADA)).toMatch(/note/);
  });
});

describe("periods", () => {
  it("covers both ends, and every day after the start when open-ended", () => {
    const summer = { startsOn: "2026-06-01", endsOn: "2026-08-31" };
    expect(["2026-05-31", "2026-06-01", "2026-08-31", "2026-09-01"].map((d) => periodTouches(d, summer))).toEqual([false, true, true, false]);
    expect(periodTouches("2030-01-01", { startsOn: "2026-06-01", endsOn: null })).toBe(true);
    expect(periodTouches("2026-06-01", { startsOn: null, endsOn: null })).toBe(false);
  });

  it("says the dates in words", () => {
    expect(periodText({ startsOn: "2026-06-01", endsOn: "2026-08-31" })).toBe("2026-06-01 to 2026-08-31");
    expect(periodText({ startsOn: "2026-06-01", endsOn: null })).toBe("from 2026-06-01, open-ended");
    expect(periodText({ startsOn: null, endsOn: null })).toBe("");
  });
});

describe("sponsorPhrase", () => {
  it("says who paid, until when, and what for", () => {
    expect(sponsorPhrase({ covers: "membership", kind: "comped", endsOn: "2027-05-31", inExchangeFor: "hosting a retreat at her home" }, null)).toBe("Comped through 2027-05-31, in exchange for hosting a retreat at her home");
    expect(sponsorPhrase({ covers: "membership", kind: "gifted", endsOn: null, inExchangeFor: null }, "Bea E.")).toBe("Gifted by Bea E., open-ended");
    expect(sponsorPhrase({ covers: "membership", kind: "gifted", endsOn: null, inExchangeFor: null }, null)).toBe("Gifted by a member, open-ended");
    expect(sponsorPhrase({ covers: "course", kind: "comped", endsOn: null, inExchangeFor: null }, null)).toBe("Comped");
    expect(sponsorPhrase({ covers: "event", kind: "scholarship", endsOn: null, inExchangeFor: null }, null)).toBe("Scholarship");
  });
});

describe("guards", () => {
  it("knows the kinds the database accepts", () => {
    expect(["comped", "gifted", "scholarship", "member", "quill_and_cup"].map(isSponsorKind)).toEqual([true, true, true, false, false]);
    expect(["membership", "event", "course", "program", "other"].map(isSponsoredCovers)).toEqual([true, true, true, true, false]);
  });
});

describe("sponsorablePurchases", () => {
  it("lists the event, course and program purchases once each, oldest first, an event with no purchase by the event", () => {
    const options = sponsorablePurchases([
      { purchaseType: "membership", label: "Membership", purchase: { purchaseId: null, day: "2025-01-01", offerName: "Membership" } },
      { purchaseType: "course", label: "Craft Course", purchase: { purchaseId: "kp_2", day: "2026-04-01", offerName: "Craft Course" } },
      { purchaseType: "event", label: "Spring Retreat", event: { id: "evt_1" }, purchase: { purchaseId: "kp_1", day: "2026-02-01", offerName: "Spring Retreat" } },
      { purchaseType: "event", label: "Spring Retreat", event: { id: "evt_1" }, purchase: { purchaseId: "kp_1", day: "2026-02-01", offerName: "Spring Retreat" } },
      { purchaseType: "event", label: "Fall Retreat", event: { id: "evt_2" } },
      { purchaseType: "other", label: "A hand-made plan" },
      { purchaseType: "program", label: "No reference" },
    ]);
    expect(options).toEqual([
      { covers: "event", kajabiPurchaseId: null, eventId: "evt_2", label: "Fall Retreat, no purchase on record" },
      { covers: "event", kajabiPurchaseId: "kp_1", eventId: "evt_1", label: "Spring Retreat, bought 2026-02-01" },
      { covers: "course", kajabiPurchaseId: "kp_2", eventId: null, label: "Craft Course, bought 2026-04-01" },
    ]);
  });

  it("is empty for a member with only a membership", () => {
    expect(sponsorablePurchases([{ purchaseType: "membership", label: "Membership" }])).toEqual([]);
  });

  it("names a purchase without a day by its label alone", () => {
    expect(sponsorablePurchases([{ purchaseType: "program", label: "Ready Writers", purchase: { purchaseId: "kp_3", day: null, offerName: "Ready Writers" } }])[0].label).toBe("Ready Writers");
  });
});

describe("withEventChoices", () => {
  const events = [
    { id: "evt_AAAAAAAAAAA1", title: "Spring Retreat", starts_at: "2026-04-10T13:00:00Z" },
    { id: "evt_AAAAAAAAAAA2", title: "Fall Retreat", starts_at: "2026-10-10T13:00:00Z" },
    { id: "evt_AAAAAAAAAAA3", title: "Open House", starts_at: "2026-10-10T13:00:00Z" },
  ];

  it("adds the events the member's schedules do not name, newest first (by title on a tie), after their purchases", () => {
    const purchases = [{ covers: "event" as const, kajabiPurchaseId: "kp_1", eventId: "evt_AAAAAAAAAAA1", label: "Spring Retreat, bought 2026-01-05" }];
    expect(withEventChoices(purchases, events)).toEqual([
      purchases[0],
      { covers: "event", kajabiPurchaseId: null, eventId: "evt_AAAAAAAAAAA2", label: "Fall Retreat, 2026-10-10, no purchase on record" },
      { covers: "event", kajabiPurchaseId: null, eventId: "evt_AAAAAAAAAAA3", label: "Open House, 2026-10-10, no purchase on record" },
    ]);
  });

  it("leaves the list alone when there are no events", () => {
    expect(withEventChoices([], [])).toEqual([]);
  });
});
