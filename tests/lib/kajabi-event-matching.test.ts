import { describe, expect, it, vi } from "vitest";
import { InMemoryDataset } from "@/lib/data/in-memory";
import { createInMemoryRepos } from "@/lib/data/repos";
import { findKajabiMatchesForEvent, purchasersOfEvent } from "@/lib/kajabi-event-matching";
import { eventSeed } from "@/tests/helpers/event-fixtures";

const EVENT = "evt_AAAAAAAAAAA1";
const FULL = "offer_full";
const DEPOSIT = "offer_deposit";

const purchase = (id: string, customer: string | null, offer: string, extra: Record<string, unknown> = {}) => ({
  kajabi_purchase_id: id,
  kajabi_customer_id: customer,
  kajabi_offer_id: offer,
  amount_in_cents: 5000,
  created_at_kajabi: "2097-01-10T12:00:00Z",
  deactivated_at: null,
  ...extra,
});

function repos(over: Record<string, unknown> = {}) {
  return createInMemoryRepos(
    new InMemoryDataset({
      ...eventSeed([{ id: EVENT, title: "Summer Retreat", slug: "summer-retreat" }]),
      members: [
        { id: "mbr_AAAAAAAAAAA1", name: "Ada Example", displayName: "Ada E", email: "ada@example.com" },
        { id: "mbr_AAAAAAAAAAA2", name: "Bo Example", email: "bo@example.com" },
        { id: "mbr_AAAAAAAAAAA3", name: "Cy Example", email: "cy@example.com" },
        { id: "mbr_AAAAAAAAAAA4", name: "Di Example", email: "di@example.com" },
      ],
      kajabiOffers: [
        { kajabi_offer_id: FULL, name: "Summer Retreat" },
        { kajabi_offer_id: DEPOSIT, name: "Summer Retreat deposit" },
        { kajabi_offer_id: "offer_other", name: "Something else" },
      ],
      kajabiCustomers: [
        { kajabi_customer_id: "c1", email: "ada@example.com" },
        { kajabi_customer_id: "c2", email: "BO@example.com" },
        { kajabi_customer_id: "c3", email: "cy.old@example.com" },
        { kajabi_customer_id: "c4", email: "stranger@example.com" },
      ],
      emailAliases: [{ id: "al1", memberId: "mbr_AAAAAAAAAAA3", active: true, alias_email: "cy.old@example.com", canonical_email: "cy@example.com" }],
      eventOffers: [
        { event_id: EVENT, kajabi_offer_id: FULL },
        { event_id: EVENT, kajabi_offer_id: DEPOSIT },
      ],
      ...over,
    } as never),
  );
}

/** A comped or gifted event ticket as a `sponsored_access` row (what comped and gifted tickets are stored as). */
const sponsoredTicket = (id: string, member: string, kind: string, giver: string | null) => ({
  id,
  member_id: member,
  covers: "event",
  starts_on: null,
  ends_on: null,
  kajabi_purchase_id: null,
  event_id: EVENT,
  kind,
  giver_member_id: giver,
  in_exchange_for: null,
  note: null,
  created_by: null,
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
});

describe("findKajabiMatchesForEvent", () => {
  it("says so when no offer is linked", async () => {
    const result = await findKajabiMatchesForEvent(repos({ eventOffers: [] }), EVENT);
    expect(result).toEqual({ offersLinked: false, attendeePayments: [], multiTicketBuyers: [], passedOn: [], notAttending: [], movedAway: [], buyers: [], unmatched: [], attendeesWithoutTicket: [] });
  });

  it("lists buyers of the linked offers who are not attendees, by display name, through email aliases", async () => {
    const r = repos({
      kajabiPurchases: [
        purchase("p1", "c1", FULL),
        purchase("p2", "c2", FULL, { created_at_kajabi: "2097-01-05T12:00:00Z" }),
        purchase("p3", "c3", DEPOSIT, { amount_in_cents: 2500 }),
        purchase("p4", "c1", "offer_other"),
      ],
    });

    const { offersLinked, buyers } = await findKajabiMatchesForEvent(r, EVENT);

    expect(offersLinked).toBe(true);
    // Oldest purchase first; the unlinked offer is ignored; Ada shows by display name with her legal name beside it.
    expect(buyers.map((b) => [b.member_name, b.member_real_name, b.offer_names, b.stripe, b.deactivated])).toEqual([
      ["Bo Example", null, ["Summer Retreat"], null, false],
      ["Ada E", "Ada Example", ["Summer Retreat"], null, false],
      ["Cy Example", null, ["Summer Retreat deposit"], null, false],
    ]);
  });

  it("combines several purchases of one buyer and flags one whose purchases were all deactivated", async () => {
    const r = repos({
      kajabiPurchases: [
        purchase("p1", "c1", DEPOSIT, { amount_in_cents: 2000 }),
        purchase("p2", "c1", FULL, { amount_in_cents: 3000 }),
        purchase("p3", "c2", FULL, { deactivated_at: "2097-02-01T00:00:00Z" }),
      ],
    });

    const { buyers } = await findKajabiMatchesForEvent(r, EVENT);

    const ada = buyers.find((b) => b.member_id === "mbr_AAAAAAAAAAA1")!;
    expect(ada).toMatchObject({ purchase_count: 2, stripe: null, deactivated: false });
    expect(ada.offer_names.sort()).toEqual(["Summer Retreat", "Summer Retreat deposit"]);
    expect(buyers.find((b) => b.member_id === "mbr_AAAAAAAAAAA2")!.deactivated).toBe(true);
  });

  it("leaves out buyers who are already attendees", async () => {
    const r = repos({
      kajabiPurchases: [purchase("p1", "c1", FULL), purchase("p2", "c2", FULL)],
      eventAttendees: [{ id: "a1", event_id: EVENT, member_id: "mbr_AAAAAAAAAAA1", ticket_source: null }],
    });

    const { buyers } = await findKajabiMatchesForEvent(r, EVENT);

    expect(buyers.map((b) => b.member_id)).toEqual(["mbr_AAAAAAAAAAA2"]);
  });

  it("lists a purchase whose buyer has no member instead of skipping it", async () => {
    const r = repos({ kajabiPurchases: [purchase("p1", "c4", FULL), purchase("p2", null, FULL)] });

    const { buyers, unmatched } = await findKajabiMatchesForEvent(r, EVENT);

    expect(buyers).toEqual([]);
    expect(unmatched.map((u) => u.email).sort()).toEqual(["(no email on the Kajabi customer)", "stranger@example.com"]);
    expect(unmatched[0].offer_names).toEqual(["Summer Retreat"]);
  });

  it("lists attendees with no purchase and no recorded reason, but not comped or gifted ones", async () => {
    const r = repos({
      kajabiPurchases: [purchase("p1", "c1", FULL)],
      eventAttendees: [
        { id: "a1", event_id: EVENT, member_id: "mbr_AAAAAAAAAAA1", ticket_source: null },
        { id: "a2", event_id: EVENT, member_id: "mbr_AAAAAAAAAAA2", ticket_source: null },
        { id: "a3", event_id: EVENT, member_id: "mbr_AAAAAAAAAAA3", ticket_source: null },
        { id: "a4", event_id: EVENT, member_id: "mbr_AAAAAAAAAAA4", ticket_source: "purchased" },
      ],
      sponsoredAccess: [sponsoredTicket("spon_AAAAAAAAAAA3", "mbr_AAAAAAAAAAA3", "comped", null)],
    });

    const { attendeesWithoutTicket } = await findKajabiMatchesForEvent(r, EVENT);

    // Ada bought; Cy is comped; Bo has nothing recorded; Di's stored "purchased" (older rows, and what
    // the add button used to write) is ignored, so with no purchase behind it Di is listed too.
    expect(attendeesWithoutTicket.map((a) => [a.member_name, a.ticket_source])).toEqual([
      ["Bo Example", null],
      ["Di Example", null],
    ]);
  });
  describe("the same person under two member records", () => {
    // The roster has one record (no ticket on record); the purchase belongs to the other.
    const twoRecords = (roster: { name: string; displayName?: string | null }) =>
      repos({
        members: [
          { id: "mbr_AAAAAAAAAAA1", name: "Wren Example", displayName: "Ivy E", email: "ada@example.com" },
          { id: "mbr_AAAAAAAAAAA2", name: roster.name, displayName: roster.displayName ?? null, email: "bo@example.com", status: "lead" },
        ],
        kajabiPurchases: [purchase("p1", "c1", FULL)],
        eventAttendees: [{ id: "a1", event_id: EVENT, member_id: "mbr_AAAAAAAAAAA2", ticket_source: null }],
      });

    it("points the buyer and the attendee at each other when their legal names match", async () => {
      const { buyers, attendeesWithoutTicket } = await findKajabiMatchesForEvent(twoRecords({ name: "Wren Example" }), EVENT);

      expect(buyers[0].possible_duplicate).toEqual({ member_id: "mbr_AAAAAAAAAAA2", member_name: "Wren Example" });
      expect(attendeesWithoutTicket[0].possible_duplicate).toEqual({ member_id: "mbr_AAAAAAAAAAA1", member_name: "Ivy E" });
    });

    it("ignores case, accents and spacing, and matches a shown name too", async () => {
      expect((await findKajabiMatchesForEvent(twoRecords({ name: "  wrén   EXAMPLE " }), EVENT)).buyers[0].possible_duplicate).not.toBeNull();
      expect((await findKajabiMatchesForEvent(twoRecords({ name: "Someone Else", displayName: "ivy e" }), EVENT)).buyers[0].possible_duplicate).not.toBeNull();
    });

    it("says nothing when the names differ", async () => {
      const { buyers, attendeesWithoutTicket } = await findKajabiMatchesForEvent(twoRecords({ name: "Someone Else" }), EVENT);

      expect(buyers[0].possible_duplicate).toBeNull();
      expect(attendeesWithoutTicket[0].possible_duplicate).toBeNull();
    });
  });
  describe("tickets moved to another event", () => {
    const ADA = "mbr_AAAAAAAAAAA1";
    const BO = "mbr_AAAAAAAAAAA2";
    const DEST = "evt_AAAAAAAAAAA2";
    const events = eventSeed([
      { id: EVENT, title: "Summer Retreat", slug: "summer-retreat" },
      { id: DEST, title: "Autumn Retreat", slug: "autumn-retreat" },
    ]);
    const bought = [purchase("p1", "c1", FULL), purchase("p2", "c2", FULL)];
    const transferred = (member: string, from: string | null, event = DEST) => ({ id: `a_${member}_${event}`, event_id: event, member_id: member, ticket_source: "transferred", ticket_from_event_id: from });

    it("takes a buyer whose ticket is a transferred attendee elsewhere out of the buyers and says where it went", async () => {
      const r = repos({ ...events, kajabiPurchases: bought, eventAttendees: [transferred(ADA, EVENT)] });

      const { buyers, movedAway, notAttending, passedOn } = await findKajabiMatchesForEvent(r, EVENT);

      expect(buyers.map((b) => b.member_id)).toEqual([BO]);
      expect(movedAway).toEqual([{ member_id: ADA, member_name: "Ada E", member_real_name: "Ada Example", destinations: ["Autumn Retreat"] }]);
      expect(notAttending).toEqual([]);
      expect(passedOn).toEqual([]);
    });

    it("is for the same member only: someone else's transferred ticket does not move the buyer", async () => {
      const r = repos({ ...events, kajabiPurchases: bought, eventAttendees: [transferred(BO, EVENT)] });

      const { buyers, movedAway } = await findKajabiMatchesForEvent(r, EVENT);

      expect(buyers.map((b) => b.member_id)).toEqual([ADA]);
      expect(movedAway.map((m) => m.member_id)).toEqual([BO]);
    });

    it("ignores a transferred attendee whose origin is another event, or none, and a buyer who is an attendee here", async () => {
      const r = repos({
        ...events,
        kajabiPurchases: bought,
        eventAttendees: [transferred(ADA, null), transferred(BO, DEST), { id: "here", event_id: EVENT, member_id: BO }],
      });

      const { buyers, movedAway } = await findKajabiMatchesForEvent(r, EVENT);

      expect(buyers.map((b) => b.member_id)).toEqual([ADA]);
      expect(movedAway).toEqual([]);
    });

    it("wins over a mark but loses to a ticket passed on as a gift", async () => {
      const mark = { id: "evna_1", event_id: EVENT, member_id: ADA, reason: "forfeited", note: null, created_by: null, created_at: "2097-02-01T00:00:00Z" };
      const moved = repos({ ...events, kajabiPurchases: bought, eventNotAttending: [mark], eventAttendees: [transferred(ADA, EVENT)] });
      const first = await findKajabiMatchesForEvent(moved, EVENT);
      expect(first.movedAway.map((m) => m.member_id)).toEqual([ADA]);
      expect(first.notAttending).toEqual([]);

      const gifted = repos({
        ...events,
        kajabiPurchases: bought,
        eventAttendees: [transferred(ADA, EVENT), { id: "g1", event_id: EVENT, member_id: "mbr_AAAAAAAAAAA3", ticket_source: null }],
        sponsoredAccess: [sponsoredTicket("spon_AAAAAAAAAAA1", "mbr_AAAAAAAAAAA3", "gifted", ADA)],
      });
      const second = await findKajabiMatchesForEvent(gifted, EVENT);
      expect(second.passedOn.map((p) => p.giver_id)).toEqual([ADA]);
      expect(second.movedAway).toEqual([]);
    });

    it("never says a transferred attendee has no ticket on record", async () => {
      const r = repos({ ...events, kajabiPurchases: [], eventAttendees: [transferred(ADA, DEST, EVENT), { id: "n", event_id: EVENT, member_id: BO, ticket_source: null }] });

      const { attendeesWithoutTicket } = await findKajabiMatchesForEvent(r, EVENT);

      expect(attendeesWithoutTicket.map((a) => a.member_id)).toEqual([BO]);
    });
  });
  describe("buyers marked as not attending", () => {
    const ADA = "mbr_AAAAAAAAAAA1";
    const BO = "mbr_AAAAAAAAAAA2";
    const mark = (member: string, reason: string, note: string | null = null) => ({ id: `evna_${member}`, event_id: EVENT, member_id: member, reason, note, created_by: null, created_at: "2097-02-01T00:00:00Z" });
    const bought = [purchase("p1", "c1", FULL), purchase("p2", "c2", FULL)];

    it("takes a marked buyer out of the buyers and lists them with the reason and note", async () => {
      const r = repos({ kajabiPurchases: bought, eventNotAttending: [mark(ADA, "other", "ticket moved to the autumn retreat")] });

      const { buyers, notAttending } = await findKajabiMatchesForEvent(r, EVENT);

      expect(buyers.map((b) => b.member_id)).toEqual([BO]);
      expect(notAttending).toEqual([{ member_id: ADA, member_name: "Ada E", member_real_name: "Ada Example", reason: "other", note: "ticket moved to the autumn retreat" }]);
    });

    it("lists marked buyers by name", async () => {
      const r = repos({ kajabiPurchases: bought, eventNotAttending: [mark(BO, "forfeited"), mark(ADA, "forfeited")] });

      expect((await findKajabiMatchesForEvent(r, EVENT)).notAttending.map((n) => [n.member_name, n.reason, n.note])).toEqual([
        ["Ada E", "forfeited", null],
        ["Bo Example", "forfeited", null],
      ]);
    });

    it("ignores a mark for someone who is an attendee now, and does not list them as a buyer either", async () => {
      const r = repos({
        kajabiPurchases: bought,
        eventNotAttending: [mark(ADA, "forfeited")],
        eventAttendees: [{ id: "a1", event_id: EVENT, member_id: ADA }],
      });

      const { buyers, notAttending } = await findKajabiMatchesForEvent(r, EVENT);

      expect(notAttending).toEqual([]);
      expect(buyers.map((b) => b.member_id)).toEqual([BO]);
    });

    it("leaves a mark for another event alone", async () => {
      const r = repos({ kajabiPurchases: bought, eventNotAttending: [{ ...mark(ADA, "forfeited"), event_id: "evt_AAAAAAAAAAA2" }] });

      const { buyers, notAttending } = await findKajabiMatchesForEvent(r, EVENT);

      expect(notAttending).toEqual([]);
      expect(buyers.map((b) => b.member_id)).toEqual([ADA, BO]);
    });

    it("keeps a marked buyer who gave every ticket away under tickets passed on, not both", async () => {
      const r = repos({
        kajabiPurchases: bought,
        eventNotAttending: [mark(ADA, "forfeited")],
        eventAttendees: [{ id: "a1", event_id: EVENT, member_id: "mbr_AAAAAAAAAAA3", ticket_source: null }],
        sponsoredAccess: [sponsoredTicket("spon_AAAAAAAAAAA1", "mbr_AAAAAAAAAAA3", "gifted", ADA)],
      });

      const { passedOn, notAttending } = await findKajabiMatchesForEvent(r, EVENT);

      expect(passedOn.map((p) => p.giver_id)).toEqual([ADA]);
      expect(notAttending).toEqual([]);
    });

    it("does not hint a duplicate for a marked buyer, who is no longer listed", async () => {
      const r = repos({
        members: [
          { id: ADA, name: "Wren Example", email: "ada@example.com" },
          { id: BO, name: "Ivy E", email: "bo@example.com" },
        ],
        kajabiPurchases: [purchase("p1", "c1", FULL)],
        eventNotAttending: [mark(ADA, "forfeited")],
        eventAttendees: [{ id: "a1", event_id: EVENT, member_id: BO, ticket_source: null }],
      });

      const { attendeesWithoutTicket, notAttending } = await findKajabiMatchesForEvent(r, EVENT);

      expect(notAttending).toHaveLength(1);
      expect(attendeesWithoutTicket[0].possible_duplicate).toBeNull();
    });
  });
  describe("tickets passed on", () => {
    const gifted = (member: string, giver: string | null, id: string) => ({
      attendees: [{ id, event_id: EVENT, member_id: member, ticket_source: null }],
      sponsoredAccess: [sponsoredTicket(`spon_${id}`, member, "gifted", giver)],
    });

    it("takes a non-attendee buyer whose every ticket went to a gifted attendee out of the buyers", async () => {
      const r = repos({
        kajabiPurchases: [purchase("p1", "c1", FULL), purchase("p2", "c2", FULL)],
        eventAttendees: gifted("mbr_AAAAAAAAAAA3", "mbr_AAAAAAAAAAA1", "a1").attendees,
        sponsoredAccess: gifted("mbr_AAAAAAAAAAA3", "mbr_AAAAAAAAAAA1", "a1").sponsoredAccess,
      });

      const { buyers, passedOn } = await findKajabiMatchesForEvent(r, EVENT);

      expect(buyers.map((b) => b.member_id)).toEqual(["mbr_AAAAAAAAAAA2"]);
      expect(passedOn).toEqual([{ giver_id: "mbr_AAAAAAAAAAA1", giver_name: "Ada E", tickets: 1, receivers: ["Cy Example"] }]);
    });

    it("reads a gift recorded as sponsored access for the event the same way, and a comped one as explained without a purchase", async () => {
      const r = repos({
        kajabiPurchases: [purchase("p1", "c1", FULL), purchase("p2", "c2", FULL)],
        eventAttendees: [
          { id: "a1", event_id: EVENT, member_id: "mbr_AAAAAAAAAAA3", ticket_source: null },
          { id: "a2", event_id: EVENT, member_id: "mbr_AAAAAAAAAAA4", ticket_source: null },
        ],
        sponsoredAccess: [sponsoredTicket("spon_AAAAAAAAAAA1", "mbr_AAAAAAAAAAA3", "gifted", "mbr_AAAAAAAAAAA1"), sponsoredTicket("spon_AAAAAAAAAAA2", "mbr_AAAAAAAAAAA4", "comped", null)],
      });

      const { buyers, passedOn, attendeesWithoutTicket } = await findKajabiMatchesForEvent(r, EVENT);

      expect(buyers.map((b) => b.member_id)).toEqual(["mbr_AAAAAAAAAAA2"]);
      expect(passedOn).toEqual([{ giver_id: "mbr_AAAAAAAAAAA1", giver_name: "Ada E", tickets: 1, receivers: ["Cy Example"] }]);
      expect(attendeesWithoutTicket).toEqual([]);
    });

    it("counts a deactivated purchase as a ticket that was paid for and could be given away", async () => {
      // Access was revoked (a lapsed member), but the payment went through and the ticket went to someone.
      const r = repos({
        kajabiPurchases: [purchase("p1", "c1", FULL, { deactivated_at: "2097-01-20T00:00:00Z" }), purchase("p2", "c2", FULL)],
        eventAttendees: gifted("mbr_AAAAAAAAAAA3", "mbr_AAAAAAAAAAA1", "a1").attendees,
        sponsoredAccess: gifted("mbr_AAAAAAAAAAA3", "mbr_AAAAAAAAAAA1", "a1").sponsoredAccess,
      });

      const { buyers, passedOn } = await findKajabiMatchesForEvent(r, EVENT);

      expect(buyers.map((b) => b.member_id)).toEqual(["mbr_AAAAAAAAAAA2"]);
      expect(passedOn).toEqual([{ giver_id: "mbr_AAAAAAAAAAA1", giver_name: "Ada E", tickets: 1, receivers: ["Cy Example"] }]);
    });

    it("still lists a deactivated purchase nobody received, for review", async () => {
      const r = repos({ kajabiPurchases: [purchase("p1", "c1", FULL, { deactivated_at: "2097-01-20T00:00:00Z" })] });

      const { buyers, passedOn } = await findKajabiMatchesForEvent(r, EVENT);

      expect(passedOn).toEqual([]);
      expect(buyers.map((b) => [b.member_id, b.deactivated])).toEqual([["mbr_AAAAAAAAAAA1", true]]);
    });

    it("keeps a buyer who passed on only some of their tickets, and reports the rest as unexplained", async () => {
      const r = repos({
        kajabiPurchases: [purchase("p1", "c2", FULL), purchase("p2", "c2", FULL)],
        eventAttendees: gifted("mbr_AAAAAAAAAAA3", "mbr_AAAAAAAAAAA2", "a1").attendees,
        sponsoredAccess: gifted("mbr_AAAAAAAAAAA3", "mbr_AAAAAAAAAAA2", "a1").sponsoredAccess,
      });

      const { buyers, passedOn, multiTicketBuyers } = await findKajabiMatchesForEvent(r, EVENT);

      expect(passedOn).toEqual([]);
      expect(buyers.map((b) => b.member_id)).toEqual(["mbr_AAAAAAAAAAA2"]);
      expect(multiTicketBuyers.map((b) => [b.passed_to, b.unexplained])).toEqual([[["Cy Example"], 1]]);
    });

    it("explains nothing for a gifted attendee with no giver recorded", async () => {
      const r = repos({
        kajabiPurchases: [purchase("p1", "c1", FULL)],
        eventAttendees: gifted("mbr_AAAAAAAAAAA3", null, "a1").attendees,
        sponsoredAccess: gifted("mbr_AAAAAAAAAAA3", null, "a1").sponsoredAccess,
      });

      const { buyers, passedOn } = await findKajabiMatchesForEvent(r, EVENT);

      expect(passedOn).toEqual([]);
      expect(buyers).toHaveLength(1);
    });

    it("does not treat a comped ticket as one passed on", async () => {
      const r = repos({
        kajabiPurchases: [purchase("p1", "c1", FULL)],
        eventAttendees: [{ id: "a1", event_id: EVENT, member_id: "mbr_AAAAAAAAAAA3", ticket_source: null }],
        sponsoredAccess: [sponsoredTicket("spon_AAAAAAAAAAA1", "mbr_AAAAAAAAAAA3", "comped", null)],
      });

      expect((await findKajabiMatchesForEvent(r, EVENT)).passedOn).toEqual([]);
    });
  });

  describe("buyers of more than one ticket", () => {
    it("lists each buyer of two or more active purchases of the same offer, attendee or not, most tickets first", async () => {
      const r = repos({
        kajabiPurchases: [
          purchase("p1", "c1", FULL),
          purchase("p2", "c1", FULL, { created_at_kajabi: "2097-01-08T12:00:00Z" }),
          purchase("p3", "c2", FULL),
          purchase("p4", "c2", FULL),
          purchase("p5", "c2", FULL),
          purchase("p6", "c4", FULL),
          purchase("p7", "c4", FULL),
          purchase("p8", "c3", FULL),
        ],
        eventAttendees: [
          { id: "a1", event_id: EVENT, member_id: "mbr_AAAAAAAAAAA1", ticket_source: null },
          { id: "a2", event_id: EVENT, member_id: "mbr_AAAAAAAAAAA4", ticket_source: null },
        ],
        sponsoredAccess: [sponsoredTicket("spon_AAAAAAAAAAA1", "mbr_AAAAAAAAAAA4", "gifted", null)],
      });

      const { multiTicketBuyers } = await findKajabiMatchesForEvent(r, EVENT);

      expect(multiTicketBuyers.map((b) => [b.name, b.tickets, b.is_attendee, b.first_bought?.slice(0, 10)])).toEqual([
        ["Bo Example", 3, false, "2097-01-10"],
        ["Ada E", 2, true, "2097-01-08"],
        ["stranger@example.com", 2, false, "2097-01-10"],
      ]);
      // No gifted attendee names a giver, so every extra is unexplained.
      expect(multiTicketBuyers.map((b) => [b.passed_to, b.unexplained])).toEqual([[[], 3], [[], 1], [[], 2]]);
    });

    it("explains an attendee buyer's extra ticket by the attendee who names them as giver, and reports the rest", async () => {
      const r = repos({
        kajabiPurchases: [purchase("p1", "c1", FULL), purchase("p2", "c1", FULL), purchase("p3", "c1", FULL), purchase("p4", "c2", FULL), purchase("p5", "c2", FULL)],
        eventAttendees: [
          { id: "a1", event_id: EVENT, member_id: "mbr_AAAAAAAAAAA1", ticket_source: null },
          { id: "a2", event_id: EVENT, member_id: "mbr_AAAAAAAAAAA4", ticket_source: null },
          { id: "a3", event_id: EVENT, member_id: "mbr_AAAAAAAAAAA3", ticket_source: null },
        ],
        sponsoredAccess: [sponsoredTicket("spon_AAAAAAAAAAA1", "mbr_AAAAAAAAAAA4", "gifted", "mbr_AAAAAAAAAAA1"), sponsoredTicket("spon_AAAAAAAAAAA2", "mbr_AAAAAAAAAAA3", "gifted", null)],
      });

      const { multiTicketBuyers } = await findKajabiMatchesForEvent(r, EVENT);

      expect(multiTicketBuyers.map((b) => [b.name, b.passed_to, b.unexplained])).toEqual([
        ["Ada E", ["Di Example"], 1],
        ["Bo Example", [], 2],
      ]);
    });

    it("does not count a deactivated purchase, nor one purchase each of two different offers", async () => {
      const r = repos({
        kajabiPurchases: [
          purchase("p1", "c1", FULL),
          purchase("p2", "c1", FULL, { deactivated_at: "2097-02-01T00:00:00Z" }),
          purchase("p3", "c2", FULL),
          purchase("p4", "c2", DEPOSIT),
        ],
      });

      expect((await findKajabiMatchesForEvent(r, EVENT)).multiTicketBuyers).toEqual([]);
    });
  });

  describe("offers held in Kajabi without a purchase", () => {
    const withoutPurchase = (kajabiIds: Record<string, string | null>) =>
      repos({
        members: [
          { id: "mbr_AAAAAAAAAAA1", name: "Ada Example", email: "ada@example.com", kajabiId: kajabiIds.a },
          { id: "mbr_AAAAAAAAAAA2", name: "Bo Example", email: "bo@example.com", kajabiId: kajabiIds.b },
          { id: "mbr_AAAAAAAAAAA3", name: "Cy Example", email: "cy@example.com", kajabiId: kajabiIds.c },
        ],
        eventAttendees: ["a", "b", "c"].map((k, i) => ({ id: `a${i}`, event_id: EVENT, member_id: `mbr_AAAAAAAAAAA${i + 1}`, ticket_source: null })),
      });
    const byName = async (r: ReturnType<typeof repos>, lookup?: (id: string) => Promise<string[] | null>) =>
      Object.fromEntries((await findKajabiMatchesForEvent(r, EVENT, lookup)).attendeesWithoutTicket.map((a) => [a.member_name, a.kajabi_offer]));

    it("says held, not held, unknown or no contact", async () => {
      const r = withoutPurchase({ a: "k1", b: "k2", c: null });
      const lookup = async (id: string) => (id === "k1" ? ["other", FULL] : ["other"]);

      expect(await byName(r, lookup)).toEqual({ "Ada Example": "held", "Bo Example": "not_held", "Cy Example": "no_contact" });
    });

    describe("an offer with purchase dates, or one that also serves another event", () => {
      const OTHER_EVENT = "evt_AAAAAAAAAAA2";
      const windowed = (extra: Record<string, unknown>[] = []) =>
        withoutPurchaseWith({
          eventOffers: [
            { event_id: EVENT, kajabi_offer_id: FULL, purchased_from: "2097-02-01", purchased_until: null },
            { event_id: EVENT, kajabi_offer_id: DEPOSIT },
            ...extra,
          ],
        });
      const withoutPurchaseWith = (over: Record<string, unknown>) =>
        repos({
          members: [
            { id: "mbr_AAAAAAAAAAA1", name: "Ada Example", email: "ada@example.com", kajabiId: "k1" },
            { id: "mbr_AAAAAAAAAAA2", name: "Bo Example", email: "bo@example.com", kajabiId: "k2" },
            { id: "mbr_AAAAAAAAAAA3", name: "Cy Example", email: "cy@example.com", kajabiId: "k3" },
          ],
          eventAttendees: [0, 1, 2].map((i) => ({ id: `a${i}`, event_id: EVENT, member_id: `mbr_AAAAAAAAAAA${i + 1}`, ticket_source: null })),
          ...over,
        });
      const holds = (offers: Record<string, string[]>) => async (id: string) => offers[id] ?? [];

      it("still answers when the contact holds none of the event's offers: that is definite whatever the dates", async () => {
        const r = windowed();

        expect(await byName(r, holds({ k1: ["unrelated"], k2: [], k3: ["unrelated"] }))).toEqual({
          "Ada Example": "not_held",
          "Bo Example": "not_held",
          "Cy Example": "not_held",
        });
      });

      it("says shared when the only offer held has dates here, or also serves another event", async () => {
        const r = windowed([{ event_id: OTHER_EVENT, kajabi_offer_id: DEPOSIT, purchased_from: null, purchased_until: "2097-01-31" }]);

        // Ada holds the dated offer, Bo the one linked to another event too: neither can be pinned to this event.
        expect(await byName(r, holds({ k1: [FULL], k2: [DEPOSIT], k3: [] }))).toEqual({
          "Ada Example": "shared",
          "Bo Example": "shared",
          "Cy Example": "not_held",
        });
      });

      it("says held when a contact also holds an offer that belongs to this event alone", async () => {
        const withAlone = windowed([{ event_id: EVENT, kajabi_offer_id: "offer_alone" }]);

        expect(await byName(withAlone, holds({ k1: [FULL, "offer_alone"], k2: [FULL], k3: [] }))).toEqual({
          "Ada Example": "held",
          "Bo Example": "shared",
          "Cy Example": "not_held",
        });
      });
    });

    it("says unknown when Kajabi does not answer, throws, or no lookup is given", async () => {
      const r = withoutPurchase({ a: "k1", b: "k2", c: "k3" });
      const lookup = async (id: string) => {
        if (id === "k1") return null;
        if (id === "k2") throw new Error("Kajabi is down");
        return [DEPOSIT];
      };

      expect(await byName(r, lookup)).toEqual({ "Ada Example": "unknown", "Bo Example": "unknown", "Cy Example": "held" });
      expect(await byName(r)).toEqual({ "Ada Example": "unknown", "Bo Example": "unknown", "Cy Example": "unknown" });
    });

    it("never calls the lookup with skipGrants, and says not_checked (no_contact stays)", async () => {
      const r = withoutPurchase({ a: "k1", b: null, c: "k3" });
      const lookup = vi.fn(async () => ["other"]);
      const found = await findKajabiMatchesForEvent(r, EVENT, lookup, { skipGrants: true });

      expect(lookup).not.toHaveBeenCalled();
      expect(Object.fromEntries(found.attendeesWithoutTicket.map((a) => [a.member_name, a.kajabi_offer]))).toEqual({ "Ada Example": "not_checked", "Bo Example": "no_contact", "Cy Example": "not_checked" });
    });

    it("looks up a limited number of contacts, a few at a time", async () => {
      const members = Array.from({ length: 30 }, (_, i) => ({ id: `mbr_BBBBBBBBB${String(i).padStart(3, "0")}`, name: `Member ${i}`, email: `m${i}@example.com`, kajabiId: `k${i}` }));
      const r = repos({
        members,
        eventAttendees: members.map((m, i) => ({ id: `a${i}`, event_id: EVENT, member_id: m.id, ticket_source: null })),
      });
      let running = 0;
      let peak = 0;
      let calls = 0;
      const lookup = async () => {
        calls++;
        peak = Math.max(peak, ++running);
        await Promise.resolve();
        running--;
        return [] as string[];
      };

      const { attendeesWithoutTicket } = await findKajabiMatchesForEvent(r, EVENT, lookup);

      expect(calls).toBe(25);
      expect(peak).toBeLessThanOrEqual(4);
      expect(attendeesWithoutTicket.filter((a) => a.kajabi_offer === "unknown")).toHaveLength(5);
    });
  });
  describe("purchasersOfEvent", () => {
    it("is the members with an active purchase of a linked offer, through email aliases", async () => {
      const r = repos({
        kajabiPurchases: [
          purchase("p1", "c1", FULL),
          purchase("p2", "c2", DEPOSIT),
          purchase("p3", "c3", FULL),
          purchase("p4", "c4", FULL),
          purchase("p5", "c1", "offer_other"),
        ],
      });

      // c3 resolves to Cy through an alias; c4 has no member; the unlinked offer is ignored.
      expect([...(await purchasersOfEvent(r, EVENT))].sort()).toEqual(["mbr_AAAAAAAAAAA1", "mbr_AAAAAAAAAAA2", "mbr_AAAAAAAAAAA3"]);
    });

    it("leaves out a member whose only purchase was deactivated", async () => {
      const r = repos({
        kajabiPurchases: [purchase("p1", "c1", FULL, { deactivated_at: "2097-02-01T00:00:00Z" }), purchase("p2", "c2", FULL)],
      });

      expect([...(await purchasersOfEvent(r, EVENT))]).toEqual(["mbr_AAAAAAAAAAA2"]);
    });

    it("is empty when no offer is linked", async () => {
      expect((await purchasersOfEvent(repos({ eventOffers: [], kajabiPurchases: [purchase("p1", "c1", FULL)] }), EVENT)).size).toBe(0);
    });
  });
});
