import { describe, expect, it } from "vitest";
import {
  IN_EXCHANGE_FOR_MAX,
  SPONSORED_NOTE_MAX,
  cleanSponsoredInput,
  isSponsor,
  isSponsoredCovers,
  periodText,
  periodTouches,
  sponsorPhrase,
  sponsorablePurchases,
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
  sponsor: "quill_and_cup",
  giverMemberId: null,
  inExchangeFor: null,
  note: null,
  ...extra,
});

describe("cleanSponsoredInput", () => {
  it("trims, turns empty text into none, and keeps what applies to the kind of row", () => {
    expect(
      cleanSponsoredInput({ covers: "membership", startsOn: " 2026-06-01 ", endsOn: "", kajabiPurchaseId: "kp_1", eventId: "evt_1", sponsor: "quill_and_cup", giverMemberId: BEA, inExchangeFor: "  hosting  ", note: "  " })
    ).toEqual(membership({ endsOn: null, inExchangeFor: "hosting" }));
  });

  it("drops the dates from a purchase, the event from a course, and the giver from a complimentary row", () => {
    expect(cleanSponsoredInput({ covers: "course", startsOn: "2026-06-01", kajabiPurchaseId: "kp_1", eventId: "evt_1", sponsor: "quill_and_cup", giverMemberId: BEA })).toMatchObject({
      covers: "course",
      startsOn: null,
      endsOn: null,
      kajabiPurchaseId: "kp_1",
      eventId: null,
      giverMemberId: null,
    });
    expect(cleanSponsoredInput({ covers: "event", eventId: "evt_1", sponsor: "member", giverMemberId: BEA })).toMatchObject({ eventId: "evt_1", giverMemberId: BEA });
  });

  it("falls back to a complimentary membership period for anything unknown", () => {
    expect(cleanSponsoredInput({ covers: "boat", sponsor: "pirates" })).toMatchObject({ covers: "membership", sponsor: "quill_and_cup" });
    expect(cleanSponsoredInput(null)).toMatchObject({ covers: "membership", startsOn: null });
  });
});

describe("sponsoredInputError", () => {
  it("accepts a complimentary period, an open-ended one, a one-day one and a gift with a giver", () => {
    expect(sponsoredInputError(membership(), ADA)).toBeNull();
    expect(sponsoredInputError(membership({ endsOn: null }), ADA)).toBeNull();
    expect(sponsoredInputError(membership({ endsOn: "2026-06-01" }), ADA)).toBeNull();
    expect(sponsoredInputError(membership({ sponsor: "member", giverMemberId: BEA }), ADA)).toBeNull();
    expect(sponsoredInputError(membership({ covers: "course", startsOn: null, endsOn: null, kajabiPurchaseId: "kp_1" }), ADA)).toBeNull();
    expect(sponsoredInputError(membership({ covers: "event", startsOn: null, endsOn: null, eventId: "evt_1" }), ADA)).toBeNull();
  });

  it("requires the giver of a gift, and someone other than the member", () => {
    expect(sponsoredInputError(membership({ sponsor: "member" }), ADA)).toBe("Choose the member who gave it.");
    expect(sponsoredInputError(membership({ sponsor: "member", giverMemberId: ADA }), ADA)).toBe("The giver has to be someone else.");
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
    expect(sponsoredInputError(membership({ sponsor: "scholarship" }), ADA)).toBe("Choose who paid: complimentary or a gift.");
    expect(sponsoredInputError(membership({ covers: "boat" as never }), ADA)).toBe("Choose what it covers.");
  });

  it("limits the length of what staff type", () => {
    expect(sponsoredInputError(membership({ inExchangeFor: "x".repeat(IN_EXCHANGE_FOR_MAX + 1) }), ADA)).toMatch(/in exchange for/);
    expect(sponsoredInputError(membership({ note: "x".repeat(SPONSORED_NOTE_MAX + 1) }), ADA)).toMatch(/note/);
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
    expect(sponsorPhrase({ covers: "membership", sponsor: "quill_and_cup", endsOn: "2027-05-31", inExchangeFor: "hosting a retreat at her home" }, null)).toBe("Complimentary through 2027-05-31, in exchange for hosting a retreat at her home");
    expect(sponsorPhrase({ covers: "membership", sponsor: "member", endsOn: null, inExchangeFor: null }, "Bea E.")).toBe("Gift from Bea E., open-ended");
    expect(sponsorPhrase({ covers: "membership", sponsor: "member", endsOn: null, inExchangeFor: null }, null)).toBe("Gift from a member, open-ended");
    expect(sponsorPhrase({ covers: "course", sponsor: "quill_and_cup", endsOn: null, inExchangeFor: null }, null)).toBe("Complimentary");
    expect(sponsorPhrase({ covers: "event", sponsor: "scholarship", endsOn: null, inExchangeFor: null }, null)).toBe("Scholarship");
  });
});

describe("guards", () => {
  it("knows the sponsors and kinds the database accepts", () => {
    expect(["quill_and_cup", "member", "scholarship", "staff"].map(isSponsor)).toEqual([true, true, true, false]);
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
