import type { Repos } from "@/lib/data/repos";
import { getMemberDisplayName } from "@/lib/member-display-name";
import { membersForPurchases } from "@/lib/kajabi-purchase-members";
import { resolveMatchDate } from "@/lib/kajabi-cohort-matching";
import type { NotAttendingReason } from "@/lib/event-not-attending";
import type { TicketSource } from "@/lib/event-tickets";
import { attendeesWithSponsoredTickets } from "@/lib/event-ticket-sponsorship";
import { hasWindow, purchaseCountsForEvent } from "@/lib/event-offer-window";
import { stripePaymentsForEvent, type StripePayments } from "@/lib/event-stripe-payments";
import { isPurchaseInvoice } from "@/lib/event-stripe-products";
import type { StripeInvoiceRow } from "@/lib/data/billing";

type EventRepos = Pick<Repos, "aliases" | "billing" | "events" | "members" | "sponsoredAccess">;

/** Most Kajabi contacts looked up in one search, and how many at once. */
const GRANT_LOOKUP_LIMIT = 25;
const GRANT_LOOKUP_CONCURRENCY = 4;

/** A member who bought a ticket to the event and is not an attendee yet. */
export interface EventTicketBuyer {
  member_id: string;
  member_name: string;
  /** Their legal name when it differs from the name shown. */
  member_real_name: string | null;
  member_status: string;
  offer_names: string[];
  /** The earliest matching purchase's transaction date. */
  purchase_date: string | null;
  /** What they paid in Stripe for the event's offers and Stripe products (charged, refunded, still owed), from the stored Stripe data; null when none was found (no Stripe customer, or no matching payment). Kajabi's own amount is not money paid, so it is not shown. */
  stripe: StripePayments | null;
  purchase_count: number;
  /** Every one of their purchases of these offers was deactivated: review before adding. */
  deactivated: boolean;
  /** An attendee with no ticket on record who may be the same person under another member record: merge them before adding this buyer. */
  possible_duplicate: PossibleDuplicate | null;
}

/** The other member record that a buyer or an attendee may be the same person as. */
export interface PossibleDuplicate {
  member_id: string;
  member_name: string;
}

/**
 * A buyer with no member in the Hub: a Kajabi purchase whose email matches no member (a different email, or never
 * joined), or an issued invoice for a linked Stripe product whose Stripe customer is no member's
 * (`members.stripe_customer_id`).
 */
export interface UnmatchedBuyer {
  /** The Kajabi customer's email, or the Stripe customer's (a placeholder when it has none). */
  email: string;
  offer_names: string[];
  purchase_date: string | null;
  /** Where the purchase is: a Kajabi purchase, or a Stripe product's invoices (link the member's Stripe customer to match it). Absent: Kajabi. */
  source?: "kajabi" | "stripe";
  /** What the Stripe customer paid and still owes for the event (a Stripe buyer); null when nothing was found. */
  stripe?: StripePayments | null;
}

const NO_STRIPE_EMAIL = "(no email on the Stripe customer)";

/** An attendee with no matching purchase and no recorded reason (comped or gifted). */
export interface AttendeeWithoutTicket {
  member_id: string;
  member_name: string;
  ticket_source: TicketSource | null;
  /**
   * Whether Kajabi says the member's contact holds one of the event's offers although they bought none
   * (an offer granted from Kajabi's admin): "held", "not_held" (none of the event's offers),
   * "shared" (holds one, but every one they hold has purchase dates or also serves another event, so Kajabi
   * can't say which event it was for), "unknown" (Kajabi didn't answer) or "no_contact" (the member has no
   * Kajabi contact), or "not_checked" (the search was asked to skip Kajabi, as on page load).
   */
  kajabi_offer: "held" | "not_held" | "shared" | "unknown" | "no_contact" | "not_checked";
  /** A buyer who is not an attendee and may be the same person under another member record. */
  possible_duplicate: PossibleDuplicate | null;
}

/** A buyer of more than one ticket to the event: the extra ones may be gifts for someone else. */
export interface MultiTicketBuyer {
  /** The member, or null when the buyer has no member (then `name` is their email). */
  member_id: string | null;
  name: string;
  tickets: number;
  first_bought: string | null;
  is_attendee: boolean;
  /** The attendees recorded as gifted by this buyer (their "gifted by" names them). */
  passed_to: string[];
  /** Tickets that should be someone else's and no gifted attendee names the buyer for: an attendee keeps one, a non-attendee keeps none. */
  unexplained: number;
}

/** A buyer who is not an attendee because every ticket they bought went to someone else. */
export interface PassedOnTicket {
  giver_id: string;
  giver_name: string;
  tickets: number;
  receivers: string[];
}

/** A buyer who is not an attendee because their ticket was moved to another event (derived from that event's transferred attendee). */
export interface MovedTicketBuyer {
  member_id: string;
  member_name: string;
  /** Their legal name when it differs from the name shown. */
  member_real_name: string | null;
  /** The events the ticket went to, by title. */
  destinations: string[];
}

/** A buyer staff marked as not attending: left out of `buyers`, so the bulk add can't pick them. */
export interface NotAttendingBuyer {
  member_id: string;
  member_name: string;
  /** Their legal name when it differs from the name shown. */
  member_real_name: string | null;
  reason: NotAttendingReason;
  note: string | null;
}

/** An attendee with Stripe money for the event: what they paid and what they still owe. */
export interface AttendeePayment {
  member_id: string;
  member_name: string;
  stripe: StripePayments;
}

export interface EventKajabiMatches {
  /** False when neither a Kajabi offer nor a Stripe product is linked to the event yet. */
  offersLinked: boolean;
  /** Attendees with Stripe payments or open invoices for the event, those who still owe first. */
  attendeePayments: AttendeePayment[];
  /** Buyers of two or more tickets (active purchases of the same offer), most tickets first. */
  multiTicketBuyers: MultiTicketBuyer[];
  /** Buyers who are not attendees because their tickets went to gifted attendees; they are left out of `buyers`. */
  passedOn: PassedOnTicket[];
  /** Buyers marked as not attending (a forfeited deposit, a rare other case), with the reason. */
  notAttending: NotAttendingBuyer[];
  /** Buyers whose ticket was moved to another event (a transferred attendee there names this event); left out of `buyers`. */
  movedAway: MovedTicketBuyer[];
  buyers: EventTicketBuyer[];
  unmatched: UnmatchedBuyer[];
  attendeesWithoutTicket: AttendeeWithoutTicket[];
}

/** A name as people compare it: case, accents and extra spaces ignored. */
const nameKey = (name: string) => name.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

const EXPLAINED_WITHOUT_PURCHASE: ReadonlySet<TicketSource | null> = new Set(["comped", "gifted", "transferred"]);

/**
 * Compares who bought the event's linked Kajabi offers and Stripe-only products with who is on its
 * attendee list. Read-only: nothing is added. A purchase counts only when it was made inside the
 * purchase window of the linked offer it was bought on (an offer reused for a later event has
 * windows), and a buyer with no member is listed, not skipped. A Stripe product's buyers are the
 * members whose Stripe customer has an issued invoice for it (not a draft, not void).
 */
export async function findKajabiMatchesForEvent(
  repos: EventRepos,
  eventId: string,
  /** Reads the offer ids a Kajabi contact holds (null when Kajabi didn't say). Left out: nobody is looked up. */
  contactOfferIds?: (kajabiContactId: string) => Promise<string[] | null>,
  /** `skipGrants`: never ask Kajabi (page load); attendees with a contact read "not_checked". */
  options: { skipGrants?: boolean } = {}
): Promise<EventKajabiMatches> {
  const [links, stripeProductIds] = await Promise.all([repos.events.offersOf(eventId), repos.events.stripeProductIdsOf(eventId)]);
  const offerIds = Array.from(new Set(links.map((l) => l.kajabi_offer_id)));
  if (offerIds.length === 0 && stripeProductIds.length === 0) {
    return { offersLinked: false, attendeePayments: [], multiTicketBuyers: [], passedOn: [], notAttending: [], movedAway: [], buyers: [], unmatched: [], attendeesWithoutTicket: [] };
  }

  const [offers, allPurchases, attendees, allLinks, marks, moved, productInvoices, products] = await Promise.all([
    offerIds.length > 0 ? repos.billing.kajabiOffersByIds(offerIds) : [],
    offerIds.length > 0 ? repos.billing.kajabiPurchases({ offerIds }) : [],
    attendeesWithSponsoredTickets(repos, eventId),
    repos.events.linkedOffers(),
    repos.events.notAttendingOf(eventId),
    repos.events.ticketsMovedAwayFrom(eventId),
    stripeProductIds.length > 0 ? repos.billing.stripeInvoicesForProducts(stripeProductIds) : [],
    stripeProductIds.length > 0 ? repos.billing.stripeProductsByIds(stripeProductIds) : [],
  ]);
  const purchases = allPurchases.filter((p) => purchaseCountsForEvent(p, links));
  const offerNameById = new Map(offers.map((o) => [o.kajabi_offer_id, o.name ?? "Unknown offer"]));
  const { emailByCustomerId, memberByEmail } = await membersForPurchases(repos, purchases);

  // The Stripe products' buyers, by their member's Stripe customer.
  const productBuys = productInvoices.filter(isPurchaseInvoice);
  const productBuyers = productBuys.length > 0 ? await repos.members.byStripeCustomerIds(Array.from(new Set(productBuys.map((i) => i.stripe_customer_id)))) : [];
  const productNameById = new Map(products.map((p) => [p.stripe_product_id, p.name]));

  // Invoices whose Stripe customer is no member's: listed with the unmatched Kajabi buyers, by the Stripe customer's email.
  const memberCustomers = new Set(productBuyers.map((m) => m.stripeCustomerId));
  const strangerInvoices = productBuys.filter((i) => !memberCustomers.has(i.stripe_customer_id));
  const strangerIds = Array.from(new Set(strangerInvoices.map((i) => i.stripe_customer_id)));
  const strangerEmail = new Map(strangerIds.length > 0 ? (await repos.billing.stripeCustomers({ ids: strangerIds })).map((c) => [c.stripe_customer_id, c.email]) : []);

  const memberById = new Map(Array.from(memberByEmail.values(), (m) => [m.id, m]));
  for (const m of productBuyers) memberById.set(m.id, m);
  const attendeeIds = new Set(attendees.map((a) => a.member_id));
  type Accum = { purchases: typeof purchases; offerNames: Set<string>; stripeInvoices: StripeInvoiceRow[] };
  const byMember = new Map<string, Accum>();
  const byUnmatchedEmail = new Map<string, Accum>();
  const buyerIds = new Set<string>();

  for (const p of purchases) {
    const email = p.kajabi_customer_id ? emailByCustomerId.get(p.kajabi_customer_id) : undefined;
    const member = email ? memberByEmail.get(email) : undefined;
    const name = (p.kajabi_offer_id && offerNameById.get(p.kajabi_offer_id)) || "Unknown offer";
    const target = member ? byMember : byUnmatchedEmail;
    const key = member ? member.id : (email ?? `customer:${p.kajabi_customer_id ?? p.kajabi_purchase_id}`);
    if (member) buyerIds.add(member.id);
    const acc = target.get(key) ?? { purchases: [], offerNames: new Set<string>(), stripeInvoices: [] };
    acc.purchases.push(p);
    acc.offerNames.add(name);
    target.set(key, acc);
  }
  for (const invoice of productBuys) {
    for (const member of productBuyers.filter((m) => m.stripeCustomerId === invoice.stripe_customer_id)) {
      buyerIds.add(member.id);
      const acc = byMember.get(member.id) ?? { purchases: [], offerNames: new Set<string>(), stripeInvoices: [] };
      acc.stripeInvoices.push(invoice);
      acc.offerNames.add((invoice.stripe_product_id && productNameById.get(invoice.stripe_product_id)) || "Stripe product");
      byMember.set(member.id, acc);
    }
  }

  // Who gave tickets to whom: the gifted attendees that name a giver, by giver.
  const receiversOf = new Map<string, string[]>();
  for (const a of attendees) {
    if (a.ticket_source !== "gifted" || !a.ticket_giver) continue;
    const list = receiversOf.get(a.ticket_giver.id) ?? [];
    list.push(a.member ? getMemberDisplayName(a.member) : "Unknown");
    receiversOf.set(a.ticket_giver.id, list);
  }
  const activeTickets = (acc: Accum) => {
    const perOffer = new Map<string, number>();
    for (const p of acc.purchases) if (p.deactivated_at === null) perOffer.set(p.kajabi_offer_id ?? "", (perOffer.get(p.kajabi_offer_id ?? "") ?? 0) + 1);
    return Math.max(0, ...perOffer.values());
  };

  // Tickets paid for, deactivated ones included: a purchase with its access revoked (a member who
  // lapsed before the retreat) was still paid for, and its ticket could be given to someone else.
  // A Stripe product bought (any number of invoices: a balance, the instalments of a plan) is one ticket.
  const paidTickets = (acc: Accum) => {
    const perOffer = new Map<string, number>();
    for (const p of acc.purchases) perOffer.set(p.kajabi_offer_id ?? "", (perOffer.get(p.kajabi_offer_id ?? "") ?? 0) + 1);
    return Math.max(acc.stripeInvoices.length > 0 ? 1 : 0, ...perOffer.values());
  };

  const earliest = (acc: Accum) =>
    [...acc.purchases.map(resolveMatchDate), ...acc.stripeInvoices.map((i) => i.created_at_stripe)].filter((d): d is string => !!d).sort()[0] ?? null;

  // A mark for someone who is an attendee now means nothing: the roster wins.
  const markOf = new Map(marks.filter((m) => !attendeeIds.has(m.member_id)).map((m) => [m.member_id, m]));
  const markedBuyers = new Set<string>();
  // Where each buyer's ticket went, when it was moved to another event (the same member holds it there).
  const movedTo = new Map<string, string[]>();
  for (const m of moved) movedTo.set(m.member_id, [...(movedTo.get(m.member_id) ?? []), m.event_title]);
  const movedBuyers = new Set<string>();

  const buyers: EventTicketBuyer[] = [];
  const passedOn: PassedOnTicket[] = [];
  // The names each buyer goes by (legal and shown), to compare with attendees that have no ticket.
  const legalNames = new Map<string, string[]>();
  for (const [memberId, acc] of byMember) {
    if (attendeeIds.has(memberId)) continue;
    const member = memberById.get(memberId)!;
    const display = getMemberDisplayName({ name: member.name, display_name: member.displayName });
    const tickets = paidTickets(acc);
    const receivers = receiversOf.get(memberId) ?? [];
    if (tickets > 0 && receivers.length >= tickets) {
      passedOn.push({ giver_id: memberId, giver_name: display, tickets, receivers });
      continue;
    }
    if (movedTo.has(memberId)) {
      movedBuyers.add(memberId);
      continue;
    }
    if (markOf.has(memberId)) {
      markedBuyers.add(memberId);
      continue;
    }
    buyers.push({
      member_id: memberId,
      member_name: display,
      member_real_name: display !== member.name ? member.name : null,
      member_status: member.status,
      offer_names: Array.from(acc.offerNames),
      purchase_date: earliest(acc),
      stripe: null,
      purchase_count: acc.purchases.length + new Set(acc.stripeInvoices.map((i) => i.stripe_product_id)).size,
      deactivated: acc.stripeInvoices.length === 0 && acc.purchases.every((p) => p.deactivated_at !== null),
      possible_duplicate: null,
    });
    legalNames.set(memberId, [member.name, display]);
  }
  // Stripe money for the buyers and for the attendees (what each paid, and what is still owed).
  const attendeeMembers = attendees.length > 0 ? await repos.members.byIds(attendees.map((a) => a.member_id)) : [];
  const customerOf = new Map<string, string | null>(buyers.map((b) => [b.member_id, memberById.get(b.member_id)?.stripeCustomerId ?? null]));
  for (const m of attendeeMembers) customerOf.set(m.id, m.stripeCustomerId);
  // The unmatched Stripe customers ride along under their own keys, so their money is counted by the same rule.
  const strangerKey = (customerId: string) => `stripe-customer:${customerId}`;
  for (const id of strangerIds) customerOf.set(strangerKey(id), id);
  const stripeByMember = await stripePaymentsForEvent(repos, links, offerNameById, customerOf, stripeProductIds);
  for (const buyer of buyers) buyer.stripe = stripeByMember.get(buyer.member_id) ?? null;
  const attendeePayments: AttendeePayment[] = attendees
    .flatMap((a) => {
      const stripe = stripeByMember.get(a.member_id);
      if (!stripe || (stripe.charged_cents === 0 && stripe.owed_cents === 0)) return [];
      return [{ member_id: a.member_id, member_name: a.member ? getMemberDisplayName(a.member) : "Unknown", stripe }];
    })
    .sort((a, b) => b.stripe.owed_cents - a.stripe.owed_cents || a.member_name.localeCompare(b.member_name));
  passedOn.sort((a, b) => a.giver_name.localeCompare(b.giver_name));

  const notAttending: NotAttendingBuyer[] = Array.from(markedBuyers, (memberId) => {
    const member = memberById.get(memberId)!;
    const mark = markOf.get(memberId)!;
    const display = getMemberDisplayName({ name: member.name, display_name: member.displayName });
    return { member_id: memberId, member_name: display, member_real_name: display !== member.name ? member.name : null, reason: mark.reason, note: mark.note };
  }).sort((a, b) => a.member_name.localeCompare(b.member_name));
  const movedAway: MovedTicketBuyer[] = Array.from(movedBuyers, (memberId) => {
    const member = memberById.get(memberId)!;
    const display = getMemberDisplayName({ name: member.name, display_name: member.displayName });
    return { member_id: memberId, member_name: display, member_real_name: display !== member.name ? member.name : null, destinations: movedTo.get(memberId)! };
  }).sort((a, b) => a.member_name.localeCompare(b.member_name));
  buyers.sort((a, b) => (a.purchase_date ?? "").localeCompare(b.purchase_date ?? "") || a.member_name.localeCompare(b.member_name));

  const unmatched: UnmatchedBuyer[] = [
    ...Array.from(byUnmatchedEmail, ([key, acc]): UnmatchedBuyer => ({
      email: key.startsWith("customer:") ? "(no email on the Kajabi customer)" : key,
      offer_names: Array.from(acc.offerNames),
      purchase_date: earliest(acc),
      source: "kajabi",
    })),
    ...strangerIds.map((customerId): UnmatchedBuyer => {
      const invoices = strangerInvoices.filter((i) => i.stripe_customer_id === customerId);
      return {
        email: strangerEmail.get(customerId) || NO_STRIPE_EMAIL,
        offer_names: Array.from(new Set(invoices.map((i) => (i.stripe_product_id && productNameById.get(i.stripe_product_id)) || "Stripe product"))),
        purchase_date: invoices.map((i) => i.created_at_stripe).filter((d): d is string => !!d).sort()[0] ?? null,
        source: "stripe",
        stripe: stripeByMember.get(strangerKey(customerId)) ?? null,
      };
    }),
  ].sort((a, b) => (a.purchase_date ?? "").localeCompare(b.purchase_date ?? ""));

  const attendeesWithoutTicket: AttendeeWithoutTicket[] = attendees
    .filter((a) => !buyerIds.has(a.member_id) && !EXPLAINED_WITHOUT_PURCHASE.has(a.ticket_source))
    .map((a) => ({
      member_id: a.member_id,
      member_name: a.member ? getMemberDisplayName(a.member) : "Unknown",
      ticket_source: a.ticket_source,
      kajabi_offer: "unknown" as const,
      possible_duplicate: null,
    }));

  // The same name on both lists is usually one person with two member records (the roster has
  // one, the purchase belongs to the other). Say so on both sides, so staff merge instead of
  // adding the buyer a second time. Only a hint: two people can share a name.
  const attendeeNames = new Map(attendees.map((a) => [a.member_id, a.member ? [a.member.name, getMemberDisplayName(a.member)] : []]));
  for (const attendee of attendeesWithoutTicket) {
    const keys = new Set((attendeeNames.get(attendee.member_id) ?? []).map(nameKey));
    const buyer = buyers.find((b) => (legalNames.get(b.member_id) ?? []).some((n) => keys.has(nameKey(n))));
    if (!buyer) continue;
    attendee.possible_duplicate = { member_id: buyer.member_id, member_name: buyer.member_name };
    buyer.possible_duplicate = { member_id: attendee.member_id, member_name: attendee.member_name };
  }

  // Kajabi says which offers a contact holds, not when they got them. Holding none of the event's offers
  // is a definite answer whatever the windows are; holding one is only attributable to this event when the
  // offer has no purchase window here and is linked to no other event. Otherwise it says "shared".
  const attributable = new Set(
    links
      .filter((l) => !hasWindow(l) && allLinks.every((o) => o.kajabi_offer_id !== l.kajabi_offer_id || o.event_id === eventId))
      .map((l) => l.kajabi_offer_id)
  );
  // With only Stripe products linked there is no Kajabi offer to ask about.
  const skipGrants = options.skipGrants === true || offerIds.length === 0;
  await checkGrants(repos, attendeesWithoutTicket, new Set(offerIds), attributable, skipGrants ? undefined : contactOfferIds, skipGrants);

  // Two active purchases of the same offer are two tickets: Kajabi records no failed or pending
  // payments here, so the extra one is for someone else, whoever the buyer is.
  const multiTicketBuyers: MultiTicketBuyer[] = [];
  const addMulti = (acc: Accum, id: string | null, name: string) => {
    const tickets = activeTickets(acc);
    if (tickets <= 1) return;
    const isAttendee = id !== null && attendeeIds.has(id);
    const passedTo = id ? (receiversOf.get(id) ?? []) : [];
    const extras = isAttendee ? tickets - 1 : tickets;
    multiTicketBuyers.push({ member_id: id, name, tickets, first_bought: earliest(acc), is_attendee: isAttendee, passed_to: passedTo, unexplained: Math.max(0, extras - passedTo.length) });
  };
  for (const [memberId, acc] of byMember) {
    const member = memberById.get(memberId);
    addMulti(acc, memberId, member ? getMemberDisplayName({ name: member.name, display_name: member.displayName }) : memberId);
  }
  for (const [key, acc] of byUnmatchedEmail) addMulti(acc, null, key.startsWith("customer:") ? "(no email on the Kajabi customer)" : key);
  multiTicketBuyers.sort((a, b) => b.tickets - a.tickets || (a.first_bought ?? "").localeCompare(b.first_bought ?? "") || a.name.localeCompare(b.name));

  return { offersLinked: true, attendeePayments, multiTicketBuyers, passedOn, notAttending, movedAway, buyers, unmatched, attendeesWithoutTicket };
}

/**
 * For attendees with no purchase, asks Kajabi whether their contact holds one of the event's offers
 * anyway: an offer granted from Kajabi's admin leaves no purchase, and our import does not keep a
 * contact's offers. Bounded (a few lookups at a time, at most GRANT_LOOKUP_LIMIT per search); anything
 * Kajabi doesn't answer stays "unknown".
 */
async function checkGrants(
  repos: Pick<Repos, "members">,
  attendees: AttendeeWithoutTicket[],
  eventOfferIds: Set<string>,
  /** The event's offers a held offer can be pinned to this event for: no purchase window here, linked to no other event. */
  attributableOfferIds: Set<string>,
  contactOfferIds: ((kajabiContactId: string) => Promise<string[] | null>) | undefined,
  skipped = false
): Promise<void> {
  if (attendees.length === 0) return;
  const members = await repos.members.byIds(attendees.map((a) => a.member_id));
  const kajabiIdOf = new Map(members.map((m) => [m.id, m.kajabiId]));
  const queue: { attendee: AttendeeWithoutTicket; kajabiId: string }[] = [];
  for (const attendee of attendees) {
    const kajabiId = kajabiIdOf.get(attendee.member_id) ?? null;
    if (!kajabiId) attendee.kajabi_offer = "no_contact";
    else if (skipped) attendee.kajabi_offer = "not_checked";
    else if (contactOfferIds && queue.length < GRANT_LOOKUP_LIMIT) queue.push({ attendee, kajabiId });
  }
  const lookup = contactOfferIds;
  if (!lookup) return;
  const work = [...queue];
  await Promise.all(
    Array.from({ length: Math.min(GRANT_LOOKUP_CONCURRENCY, work.length) }, async () => {
      for (let next = work.shift(); next; next = work.shift()) {
        try {
          const held = await lookup(next.kajabiId);
          if (held === null) next.attendee.kajabi_offer = "unknown";
          else {
            const heldHere = held.filter((id) => eventOfferIds.has(id));
            next.attendee.kajabi_offer = heldHere.length === 0 ? "not_held" : heldHere.some((id) => attributableOfferIds.has(id)) ? "held" : "shared";
          }
        } catch {
          next.attendee.kajabi_offer = "unknown";
        }
      }
    })
  );
}

/**
 * The members who hold an active purchase of one of the event's linked offers, or an issued invoice
 * for one of its linked Stripe products. An attendee in this set bought a ticket, so the admin page can
 * say "Purchased" without anyone writing it down (it is derived, not stored, so a cancelled purchase
 * stops counting). Only purchases inside the linked offer's window count. Empty when nothing is linked.
 */
export async function purchasersOfEvent(repos: EventRepos, eventId: string): Promise<Set<string>> {
  const [links, stripeProductIds] = await Promise.all([repos.events.offersOf(eventId), repos.events.stripeProductIdsOf(eventId)]);
  const offerIds = Array.from(new Set(links.map((l) => l.kajabi_offer_id)));
  const ids = new Set<string>();
  if (stripeProductIds.length > 0) {
    const customers = Array.from(new Set((await repos.billing.stripeInvoicesForProducts(stripeProductIds)).filter(isPurchaseInvoice).map((i) => i.stripe_customer_id)));
    if (customers.length > 0) for (const m of await repos.members.byStripeCustomerIds(customers)) ids.add(m.id);
  }
  if (offerIds.length === 0) return ids;
  const purchases = (await repos.billing.kajabiPurchases({ offerIds })).filter((p) => p.deactivated_at === null && purchaseCountsForEvent(p, links));
  const { emailByCustomerId, memberByEmail } = await membersForPurchases(repos, purchases);
  for (const p of purchases) {
    const email = p.kajabi_customer_id ? emailByCustomerId.get(p.kajabi_customer_id) : undefined;
    const member = email ? memberByEmail.get(email) : undefined;
    if (member) ids.add(member.id);
  }
  return ids;
}
