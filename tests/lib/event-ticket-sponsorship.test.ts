import { beforeEach, describe, expect, it } from "vitest";
import { InMemoryDataset } from "@/lib/data/in-memory";
import { createInMemoryRepos, type Repos } from "@/lib/data/repos";
import { attendeesWithSponsoredTickets, overlayTickets, setAttendeeTicketSource, ticketRowsOf } from "@/lib/event-ticket-sponsorship";
import type { SponsoredAccess } from "@/lib/sponsored-access";
import { eventSeed } from "@/tests/helpers/event-fixtures";

// Comped and gifted event tickets are sponsored access rows for the event; transferred stays on the attendee row.

const EVENT = "evt_AAAAAAAAAAA1";
const OTHER = "evt_AAAAAAAAAAA2";
const ADA = "mbr_AAAAAAAAAAA1";
const BO = "mbr_AAAAAAAAAAA2";
const CY = "mbr_AAAAAAAAAAA3";
const STAFF = "00000000-0000-4000-a000-000000000001";

let dataset: InMemoryDataset;
let repos: Repos;

beforeEach(() => {
  dataset = new InMemoryDataset({
    ...eventSeed([
      { id: EVENT, title: "Open house", slug: "open-house" },
      { id: OTHER, title: "Spring retreat", slug: "spring" },
    ]),
    members: [
      { id: ADA, name: "Ada Example", displayName: "Ada E", email: "ada@example.com" },
      { id: BO, name: "Bo Example", displayName: null, email: "bo@example.com" },
      { id: CY, name: "Cy Example", displayName: null, email: "cy@example.com" },
    ],
    eventAttendees: [
      { id: "a1", event_id: EVENT, member_id: BO, created_at: "2097-01-02T00:00:00Z", created_by: null },
      { id: "a2", event_id: EVENT, member_id: CY, created_at: "2097-01-03T00:00:00Z", created_by: null },
    ],
  } as never);
  repos = createInMemoryRepos(dataset);
});

const row = (extra: Partial<SponsoredAccess> = {}): SponsoredAccess => ({
  id: "spon_AAAAAAAAAAA1",
  memberId: BO,
  covers: "event",
  startsOn: null,
  endsOn: null,
  kajabiPurchaseId: null,
  eventId: EVENT,
  kind: "comped",
  giverMemberId: null,
  inExchangeFor: null,
  note: null,
  createdBy: null,
  createdAt: "2026-01-01T00:00:00Z",
  ...extra,
});
const rowsOf = (memberId: string) => dataset.sponsoredAccess.filter((r) => r.member_id === memberId && r.event_id === EVENT);
const attendeeOf = (memberId: string) => dataset.eventAttendees.find((a) => a.member_id === memberId && a.event_id === EVENT)!;

describe("ticketRowsOf", () => {
  it("keeps the comped and gifted rows of an event, one per event and member (the oldest), and nothing else", () => {
    const rows = [
      row({ id: "spon_AAAAAAAAAAA1" }),
      row({ id: "spon_AAAAAAAAAAA2", kind: "gifted" }),
      row({ id: "spon_AAAAAAAAAAA3", kind: "scholarship" }),
      row({ id: "spon_AAAAAAAAAAA4", covers: "course", eventId: null, kajabiPurchaseId: "kp_1" }),
      row({ id: "spon_AAAAAAAAAAA5", covers: "membership", eventId: null, startsOn: "2026-01-01" }),
      row({ id: "spon_AAAAAAAAAAA6", memberId: CY, eventId: null, kajabiPurchaseId: "kp_9" }),
    ];
    expect([...ticketRowsOf(rows)].map(([key, r]) => [key, r.id])).toEqual([[`${EVENT}:${BO}`, "spon_AAAAAAAAAAA1"]]);
  });
});

describe("overlayTickets and attendeesWithSponsoredTickets", () => {
  it("shows a sponsored row's kind and giver on the attendee, and leaves everyone else as they were", async () => {
    dataset.sponsoredAccess.push(
      { ...row({ kind: "gifted", giverMemberId: ADA }), member_id: BO, id: "spon_AAAAAAAAAAA1", covers: "event", event_id: EVENT, giver_member_id: ADA } as never
    );
    const entries = await attendeesWithSponsoredTickets(repos, EVENT);
    const bo = entries.find((e) => e.member_id === BO)!;
    expect(bo).toMatchObject({ ticket_source: "gifted", ticket_giver: { id: ADA, name: "Ada Example", display_name: "Ada E" }, ticket_from_event: null });
    expect(entries.find((e) => e.member_id === CY)).toMatchObject({ ticket_source: null, ticket_giver: null });
  });

  it("ignores a comped value an old attendee row still holds, and keeps a transferred one", async () => {
    attendeeOf(BO).ticket_source = "comped";
    attendeeOf(CY).ticket_source = "transferred";
    attendeeOf(CY).ticket_from_event_id = OTHER;
    const entries = await attendeesWithSponsoredTickets(repos, EVENT);
    expect(entries.find((e) => e.member_id === BO)?.ticket_source).toBeNull();
    expect(entries.find((e) => e.member_id === CY)).toMatchObject({ ticket_source: "transferred", ticket_from_event: { id: OTHER, title: "Spring retreat" } });
  });

  it("carries what a comp was given in exchange for, and none for a ticket with no sponsored row", () => {
    const entry = (member_id: string) => ({ id: `a_${member_id}`, member_id, ticket_source: null, ticket_note: null, ticket_giver: null, ticket_from_event: null, member: null });
    const entries = overlayTickets([entry(BO), entry(CY)], EVENT, [row({ inExchangeFor: "editing a member's book" })], new Map());
    expect(entries.find((e) => e.member_id === BO)?.ticket_in_exchange_for).toBe("editing a member's book");
    expect(entries.find((e) => e.member_id === CY)?.ticket_in_exchange_for).toBeUndefined();
  });

  it("shows no giver for a gift whose giver is gone", () => {
    const entries = overlayTickets(
      [{ id: "a1", member_id: BO, ticket_source: null, ticket_note: null, ticket_giver: null, ticket_from_event: null, member: null }],
      EVENT,
      [row({ kind: "gifted", giverMemberId: null })],
      new Map()
    );
    expect(entries[0]).toMatchObject({ ticket_source: "gifted", ticket_giver: null });
  });
});

describe("setAttendeeTicketSource: in exchange for", () => {
  it("saves it on the sponsored row, keeps it through other edits, and clears it with null", async () => {
    await setAttendeeTicketSource(repos, EVENT, BO, { source: "comped", inExchangeFor: "editing a member's book" }, STAFF);
    expect(rowsOf(BO)).toEqual([expect.objectContaining({ kind: "comped", in_exchange_for: "editing a member's book" })]);

    await setAttendeeTicketSource(repos, EVENT, BO, { note: "agreed in December" }, STAFF);
    expect(rowsOf(BO)).toEqual([expect.objectContaining({ in_exchange_for: "editing a member's book", note: "agreed in December" })]);

    await setAttendeeTicketSource(repos, EVENT, BO, { inExchangeFor: "hosting a prickle" }, STAFF);
    expect(rowsOf(BO)[0]).toMatchObject({ in_exchange_for: "hosting a prickle" });

    await setAttendeeTicketSource(repos, EVENT, BO, { inExchangeFor: null }, STAFF);
    expect(rowsOf(BO)[0]).toMatchObject({ in_exchange_for: null });
  });

  it("works for a gifted ticket too", async () => {
    await setAttendeeTicketSource(repos, EVENT, BO, { source: "gifted", giverId: ADA, inExchangeFor: "a favor" }, STAFF);
    expect(rowsOf(BO)).toEqual([expect.objectContaining({ kind: "gifted", giver_member_id: ADA, in_exchange_for: "a favor" })]);
  });
});

describe("setAttendeeTicketSource", () => {
  it("records comped as sponsored access for the event, as the person who made it, and leaves the attendee row without a source", async () => {
    expect(await setAttendeeTicketSource(repos, EVENT, BO, { source: "comped", note: "Guest of the host" }, STAFF)).toBe("set");
    expect(rowsOf(BO)).toEqual([expect.objectContaining({ covers: "event", kind: "comped", giver_member_id: null, note: "Guest of the host", created_by: STAFF, kajabi_purchase_id: null })]);
    expect(attendeeOf(BO)).toMatchObject({ ticket_source: null, ticket_note: "Guest of the host" });
  });

  it("does not record the service role or a cron job as a person", async () => {
    await setAttendeeTicketSource(repos, EVENT, BO, { source: "comped" }, "service-role");
    expect(rowsOf(BO)[0].created_by).toBeNull();
  });

  it("records a gift with its giver, changes it between comped and gifted in the same row, and moves the giver", async () => {
    await setAttendeeTicketSource(repos, EVENT, BO, { source: "gifted", giverId: ADA }, STAFF);
    const [first] = rowsOf(BO);
    expect(first).toMatchObject({ kind: "gifted", giver_member_id: ADA });
    await setAttendeeTicketSource(repos, EVENT, BO, { giverId: CY }, STAFF);
    expect(rowsOf(BO)).toEqual([expect.objectContaining({ id: first.id, kind: "gifted", giver_member_id: CY })]);
    await setAttendeeTicketSource(repos, EVENT, BO, { source: "comped" }, STAFF);
    expect(rowsOf(BO)).toEqual([expect.objectContaining({ id: first.id, kind: "comped", giver_member_id: null })]);
  });

  it("a note edit on a transferred ticket keeps the transfer and makes no sponsored row", async () => {
    await setAttendeeTicketSource(repos, EVENT, BO, { source: "transferred", fromEventId: OTHER }, STAFF);
    expect(await setAttendeeTicketSource(repos, EVENT, BO, { note: "thanks" }, STAFF)).toBe("set");
    expect(rowsOf(BO)).toEqual([]);
    expect(attendeeOf(BO)).toMatchObject({ ticket_source: "transferred", ticket_from_event_id: OTHER, ticket_note: "thanks" });
  });

  it("a note edit on an unchanged row writes nothing new to it", async () => {
    await setAttendeeTicketSource(repos, EVENT, BO, { source: "comped", note: "a" }, STAFF);
    const before = rowsOf(BO)[0].updated_at;
    await setAttendeeTicketSource(repos, EVENT, BO, { note: "a" }, STAFF);
    expect(rowsOf(BO)[0].updated_at).toBe(before);
  });

  it("keeps transferred on the attendee row, removes the sponsored row when the source changes to it, and clears it with an empty source", async () => {
    await setAttendeeTicketSource(repos, EVENT, BO, { source: "comped" }, STAFF);
    expect(await setAttendeeTicketSource(repos, EVENT, BO, { source: "transferred", fromEventId: OTHER }, STAFF)).toBe("set");
    expect(rowsOf(BO)).toEqual([]);
    expect(attendeeOf(BO)).toMatchObject({ ticket_source: "transferred", ticket_from_event_id: OTHER });

    // From transferred to comped: the origin goes with the old source.
    expect(await setAttendeeTicketSource(repos, EVENT, BO, { source: "comped" }, STAFF)).toBe("set");
    expect(attendeeOf(BO)).toMatchObject({ ticket_source: null, ticket_from_event_id: null });
    expect(rowsOf(BO)).toHaveLength(1);

    expect(await setAttendeeTicketSource(repos, EVENT, BO, { source: null, note: null }, STAFF)).toBe("set");
    expect(rowsOf(BO)).toEqual([]);
    expect(attendeeOf(BO)).toMatchObject({ ticket_source: null });
  });

  it("refuses what setAttendeeTicket refuses, and changes nothing", async () => {
    expect(await setAttendeeTicketSource(repos, EVENT, ADA, { source: "comped" }, STAFF)).toBe("not_attendee");
    expect(await setAttendeeTicketSource(repos, EVENT, BO, { source: "gifted" }, STAFF)).toBe("giver_required");
    expect(await setAttendeeTicketSource(repos, EVENT, BO, { source: "gifted", giverId: BO }, STAFF)).toBe("self_gift");
    expect(await setAttendeeTicketSource(repos, EVENT, BO, { source: "gifted", giverId: "mbr_ZZZZZZZZZZZ9" }, STAFF)).toBe("unknown_giver");
    expect(await setAttendeeTicketSource(repos, EVENT, BO, { source: "comped", giverId: ADA }, STAFF)).toBe("not_gifted");
    expect(await setAttendeeTicketSource(repos, EVENT, BO, { giverId: ADA }, STAFF)).toBe("not_gifted");
    expect(await setAttendeeTicketSource(repos, EVENT, BO, { source: "comped", fromEventId: OTHER }, STAFF)).toBe("not_transferred");
    expect(await setAttendeeTicketSource(repos, EVENT, BO, { source: "transferred" }, STAFF)).toBe("origin_required");
    expect(await setAttendeeTicketSource(repos, EVENT, BO, { source: "transferred", fromEventId: EVENT }, STAFF)).toBe("same_event");
    expect(dataset.sponsoredAccess).toEqual([]);
    expect(attendeeOf(BO).ticket_source ?? null).toBeNull();
  });

  it("refuses to clear the giver of a gifted ticket on its own, and keeps it", async () => {
    await setAttendeeTicketSource(repos, EVENT, BO, { source: "gifted", giverId: ADA }, STAFF);
    expect(await setAttendeeTicketSource(repos, EVENT, BO, { giverId: null }, STAFF)).toBe("giver_required");
    expect(rowsOf(BO)[0].giver_member_id).toBe(ADA);
  });

  it("keeps what the member's page recorded on the row (a purchase it covers, what it was in exchange for)", async () => {
    dataset.sponsoredAccess.push({
      id: "spon_AAAAAAAAAAA7",
      member_id: BO,
      covers: "event",
      starts_on: null,
      ends_on: null,
      kajabi_purchase_id: "kp_1",
      event_id: EVENT,
      kind: "comped",
      giver_member_id: null,
      in_exchange_for: "hosting",
      note: null,
      created_by: null,
      created_at: "2026-01-01T00:00:00Z",
      updated_at: "2026-01-01T00:00:00Z",
    });
    await setAttendeeTicketSource(repos, EVENT, BO, { source: "gifted", giverId: ADA }, STAFF);
    expect(rowsOf(BO)).toEqual([expect.objectContaining({ id: "spon_AAAAAAAAAAA7", kajabi_purchase_id: "kp_1", in_exchange_for: "hosting", kind: "gifted", giver_member_id: ADA })]);
  });
});
