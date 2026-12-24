import { buildAliasMap, resolveEmail } from "@/lib/email-aliases";
import { clock } from "@/lib/clock";
import type { NewKajabiOfferHolder } from "@/lib/data/kajabi-courses";
import type { Repos } from "@/lib/data/repos";
import { chunk } from "@/lib/supabase/paginate";

/**
 * Who holds a course's offer in Kajabi, bought or granted (docs/product/COURSES.md, "Access").
 *
 * Kajabi's purchases list leaves out an offer staff granted, so `course_access` derived from purchases
 * alone leaves those students out. `GET /v1/contacts?filter[has_offer_id]=` returns every holder; this
 * stores them in `bronze.kajabi_offer_holders` (an upsert on (offer, contact); a holder missing from a
 * fully successful fetch of that offer is soft-deleted; a failed offer changes nothing) and, as a dry
 * run, reports what it would do as counts only. The access rule is in `src/lib/courses/access.ts`.
 *
 * Rows are keyed by Kajabi ids and hold no email: the address is read from `bronze.kajabi_contacts`
 * (refreshed by the same sync) when matching, so an email change in Kajabi flows through. A holder whose
 * contact is not in Bronze yet is kept and counted (`contactNotSynced`), and picked up on a later run.
 */

export type OfferHolderRepos = Pick<Repos, "aliases" | "billing" | "courses" | "kajabiCourses" | "members">;

export interface KajabiOfferHoldersApi {
  /** The Kajabi contact ids holding the offer (every page; throws instead of returning a partial list). */
  fetchOfferHolders(offerId: string): Promise<string[]>;
}

/** Offers not started when this much time has passed are left for the next run (a failed offer changes nothing). */
export const OFFER_HOLDERS_TIME_BUDGET_MS = 120_000;

/** How a holder's address lines up with the Hub's members. */
export type HolderMatch = { kind: "member"; memberId: string; email: string } | { kind: "unmatched" } | { kind: "ambiguous" };

export interface HolderMatcher {
  match(rawEmail: string): HolderMatch;
  /** The address purchases are compared by: the alias target when there is exactly one, else the address itself. */
  canonical(rawEmail: string): string;
}

/**
 * Pure: matches an address to one member by their own address or an active alias. Two different members
 * that it could be (an alias of one that is another's own address, or an alias with two targets) is
 * `ambiguous`: it is counted and never guessed.
 */
export function buildHolderMatcher(
  aliases: { alias_email: string; canonical_email: string }[],
  memberIdByEmail: Map<string, string>
): HolderMatcher {
  const targets = new Map<string, Set<string>>();
  for (const a of aliases) {
    const key = a.alias_email.toLowerCase();
    if (!targets.has(key)) targets.set(key, new Set());
    targets.get(key)!.add(a.canonical_email.toLowerCase());
  }
  const aliasMap = buildAliasMap(aliases);
  const canonical = (rawEmail: string) => {
    const raw = rawEmail.trim().toLowerCase();
    const t = targets.get(raw);
    // An address that is itself a member's own address is not resolved away (it would be guessed to be someone else).
    return t && t.size === 1 && !memberIdByEmail.has(raw) ? resolveEmail(raw, aliasMap) : raw;
  };
  return {
    canonical,
    match(rawEmail) {
      const raw = rawEmail.trim().toLowerCase();
      const found = new Map<string, string>(); // member id -> the address it is known by
      const own = memberIdByEmail.get(raw);
      if (own) found.set(own, raw);
      for (const t of targets.get(raw) ?? []) {
        const id = memberIdByEmail.get(t);
        if (id) found.set(id, t);
      }
      if (found.size > 1) return { kind: "ambiguous" };
      const [only] = found;
      return only ? { kind: "member", memberId: only[0], email: only[1] } : { kind: "unmatched" };
    },
  };
}

/** Loads what matching needs for these addresses (members by their own address and by every alias target). */
export async function loadHolderMatcher(repos: Pick<Repos, "aliases" | "members">, rawEmails: string[]): Promise<HolderMatcher> {
  const aliases = await repos.aliases.emailAliases({ activeOnly: true });
  const wanted = new Set(rawEmails.map((e) => e.toLowerCase()));
  for (const a of aliases) if (wanted.has(a.alias_email.toLowerCase())) wanted.add(a.canonical_email.toLowerCase());
  const memberIdByEmail = new Map<string, string>();
  for (const part of chunk([...wanted], 200)) {
    for (const m of await repos.members.byEmails(part)) memberIdByEmail.set(m.email.toLowerCase(), m.id);
  }
  return buildHolderMatcher(aliases, memberIdByEmail);
}

/**
 * Who has an active (not deactivated) purchase of each offer, by canonical address (an alias resolves to its
 * member's address, so a buyer under another address still counts as a buyer). Holders outside these sets hold
 * the offer by grant only.
 */
export async function activeBuyersByOffer(
  repos: Pick<Repos, "billing">,
  offerIds: string[],
  matcher: HolderMatcher
): Promise<Map<string, Set<string>>> {
  const purchases = await repos.billing.kajabiPurchases({ offerIds });
  const customerIds = [...new Set(purchases.filter((p) => !p.deactivated_at && p.kajabi_customer_id).map((p) => p.kajabi_customer_id!))];
  const customers = await repos.billing.kajabiCustomers({ customerIds });
  const emailOfCustomer = new Map(customers.flatMap((c) => (c.email ? [[c.kajabi_customer_id, matcher.canonical(c.email)] as const] : [])));
  const buyersByOffer = new Map<string, Set<string>>();
  for (const p of purchases) {
    if (p.deactivated_at || !p.kajabi_customer_id || !p.kajabi_offer_id) continue;
    const email = emailOfCustomer.get(p.kajabi_customer_id);
    if (!email) continue;
    if (!buyersByOffer.has(p.kajabi_offer_id)) buyersByOffer.set(p.kajabi_offer_id, new Set());
    buyersByOffer.get(p.kajabi_offer_id)!.add(email);
  }
  return buyersByOffer;
}

export interface OfferHolderCounts {
  /** Distinct contacts Kajabi lists (counted by address for a course). */
  holders: number;
  /** Hold the offer with no active Bronze purchase of it (granted, or a purchase the Hub does not have). */
  grantOnly: number;
  /** Of those, the ones matched to a Hub member: the people who gain access. */
  grantOnlyMatched: number;
  matched: number;
  /** Kept in Bronze, picked up when a member with that address (or alias) exists. */
  keptWithNoMember: number;
  ambiguous: number;
  /** Addresses a member asked to have removed: not stored, no access. */
  removed: number;
  /** Holders whose contact is not in `bronze.kajabi_contacts` yet (or has no address): kept, matched on a later run. */
  contactNotSynced: number;
}

export interface OfferHolderOfferResult extends OfferHolderCounts {
  offerId: string;
  courseKajabiIds: string[];
  /** False when the fetch failed: nothing was stored or revoked for the offer. */
  ok: boolean;
  error?: string;
  /** What storing does (or did) to Bronze: new holders, restored ones, revoked ones, rows left as they were. */
  added: number;
  restored: number;
  revoked: number;
  unchanged: number;
}

export interface OfferHolderCourseResult extends OfferHolderCounts {
  kajabiId: string;
  title: string;
  /** The Hub course's slug, or null when it has no Hub row yet. */
  slug: string | null;
  isDraft: boolean | null;
  /** The access interval as stored; null is lifetime. */
  accessDuration: string | null;
  /** Access ends after `accessDuration`, so the start date matters. */
  timed: boolean;
  /** Timed, and at least one matched grant-only holder would start now (the start rule is an approximation). */
  timedAndAffected: boolean;
  /** Offers of the course whose fetch failed. */
  failedOffers: number;
  /** On a timed course: grant-only holders (not removed) whose real grant day (`granted_on`) is not captured yet, so their access runs from the day the Hub first saw them. Always 0 on a lifetime course. */
  grantOnlyWithoutDate: number;
}

export interface OfferHoldersSummary {
  dryRun: boolean;
  offers: OfferHolderOfferResult[];
  courses: OfferHolderCourseResult[];
  /** Counts over all offers (a person holding two offers counts twice here; see `courses` for people). */
  totals: { offers: number; failedOffers: number; added: number; restored: number; revoked: number; grantOnlyWithoutDate: number };
}

const emptyCounts = (): OfferHolderCounts => ({ holders: 0, grantOnly: 0, grantOnlyMatched: 0, matched: 0, keptWithNoMember: 0, ambiguous: 0, removed: 0, contactNotSynced: 0 });

/**
 * Fetches the holders of every live course offer from Kajabi and stores them (`dryRun: false`), or only
 * reports counts (`dryRun: true`: nothing is written). Idempotent: rows that did not change are not
 * rewritten, so a second run changes nothing. A failed fetch leaves its offer's rows alone.
 */
export async function importOfferHolders(
  repos: OfferHolderRepos,
  kajabi: KajabiOfferHoldersApi,
  options: { dryRun: boolean; now?: () => Date } = { dryRun: true }
): Promise<OfferHoldersSummary> {
  const at = (options.now ?? (() => new Date()))().toISOString();
  const kc = repos.kajabiCourses;

  const courses = await kc.liveCourses();
  const offerRows = await kc.liveOffers(courses.map((c) => c.kajabi_id));
  const coursesByOffer = new Map<string, Set<string>>();
  const offersByCourse = new Map<string, Set<string>>();
  for (const o of offerRows) {
    if (!coursesByOffer.has(o.offer_kajabi_id)) coursesByOffer.set(o.offer_kajabi_id, new Set());
    coursesByOffer.get(o.offer_kajabi_id)!.add(o.course_kajabi_id);
    if (!offersByCourse.has(o.course_kajabi_id)) offersByCourse.set(o.course_kajabi_id, new Set());
    offersByCourse.get(o.course_kajabi_id)!.add(o.offer_kajabi_id);
  }
  const offerIds = [...coursesByOffer.keys()].sort();

  // Kajabi: one fetch per offer. A failure is that offer's alone.
  const fetched = new Map<string, string[]>();
  const errors = new Map<string, string>();
  const startedAt = clock.now();
  for (const offerId of offerIds) {
    if (clock.now() - startedAt > OFFER_HOLDERS_TIME_BUDGET_MS) {
      errors.set(offerId, "Time budget reached before this offer; it is fetched on the next run");
      continue;
    }
    try {
      fetched.set(offerId, [...new Set((await kajabi.fetchOfferHolders(offerId)).map(String))]);
    } catch (error: any) {
      console.error(`Offer holders: fetching offer ${offerId} failed:`, error);
      errors.set(offerId, error?.message || "Fetch failed");
    }
  }

  // The address of each holder comes from the contacts Bronze holds, not from this fetch.
  const contactIds = [...new Set([...fetched.values()].flat())];
  const emailOfContact = new Map<string, string>();
  for (const c of await repos.billing.kajabiContactsByIds(contactIds)) {
    const e = c.email?.trim().toLowerCase();
    if (e) emailOfContact.set(c.kajabi_contact_id, e);
  }
  const emails = [...new Set(emailOfContact.values())];
  const [existing, removedSet, matcher] = await Promise.all([
    kc.offerHolders(offerIds),
    kc.removedEmails(emails),
    loadHolderMatcher(repos, emails),
  ]);
  const buyersByOffer = await activeBuyersByOffer(repos, offerIds, matcher);

  const storedByOffer = new Map<string, Map<string, (typeof existing)[number]>>();
  for (const row of existing) {
    if (!storedByOffer.has(row.offer_kajabi_id)) storedByOffer.set(row.offer_kajabi_id, new Map());
    storedByOffer.get(row.offer_kajabi_id)!.set(row.contact_kajabi_id, row);
  }

  const offerResults: OfferHolderOfferResult[] = [];
  // Per course, by canonical address, so a person holding two offers counts once.
  // `dated`: a stored holder row of the person has the real grant day (`granted_on`).
  const courseHolders = new Map<string, Map<string, { grantOnly: boolean; dated: boolean; kind: "member" | "unmatched" | "ambiguous" | "removed" | "notSynced" }>>();
  // Two uniform batches: a new holder carries `first_seen_at`, a restored one must not (an upsert would overwrite it).
  const toAdd: NewKajabiOfferHolder[] = [];
  const toRestore: NewKajabiOfferHolder[] = [];
  const toRevoke: { offerId: string; contactIds: string[] }[] = [];

  for (const offerId of offerIds) {
    const result: OfferHolderOfferResult = {
      offerId,
      courseKajabiIds: [...coursesByOffer.get(offerId)!].sort(),
      ok: !errors.has(offerId),
      ...(errors.has(offerId) ? { error: errors.get(offerId) } : {}),
      ...emptyCounts(),
      added: 0,
      restored: 0,
      revoked: 0,
      unchanged: 0,
    };
    offerResults.push(result);
    const holders = fetched.get(offerId);
    if (!holders) continue;

    const stored = storedByOffer.get(offerId) ?? new Map();
    const buyers = buyersByOffer.get(offerId) ?? new Set<string>();
    const listed = new Set<string>();
    const seenAddress = new Set<string>();
    for (const contactId of holders) {
      listed.add(contactId);
      const email = emailOfContact.get(contactId);
      // A contact Bronze does not know yet has no address to match: counted by its id, kept, matched on a later run.
      const canonical = email ? matcher.canonical(email) : `contact:${contactId}`;
      const grantOnly = !!email && !buyers.has(canonical);
      const removed = !!email && removedSet.has(email);
      const m = email && !removed ? matcher.match(email) : null;
      const kind = !email ? "notSynced" : removed ? "removed" : m!.kind;
      if (!seenAddress.has(canonical)) {
        // Counted by person: two contacts with the same address are one holder.
        seenAddress.add(canonical);
        result.holders++;
        if (removed) result.removed++;
        else {
          if (grantOnly) result.grantOnly++;
          if (kind === "member") {
            result.matched++;
            if (grantOnly) result.grantOnlyMatched++;
          } else if (kind === "unmatched") result.keptWithNoMember++;
          else if (kind === "notSynced") result.contactNotSynced++;
          else result.ambiguous++;
        }
      }
      for (const courseId of coursesByOffer.get(offerId)!) {
        if (!courseHolders.has(courseId)) courseHolders.set(courseId, new Map());
        const people = courseHolders.get(courseId)!;
        const prior = people.get(canonical);
        const dated = !!stored.get(contactId)?.granted_on;
        // A person is grant-only for the course unless an active purchase of any of its offers covers them.
        if (!prior) people.set(canonical, { grantOnly, dated, kind });
        else {
          prior.grantOnly = prior.grantOnly && grantOnly;
          prior.dated = prior.dated || dated;
        }
      }

      if (removed) continue; // never stored
      const row = stored.get(contactId);
      if (!row) {
        result.added++;
        toAdd.push({ offer_kajabi_id: offerId, contact_kajabi_id: contactId, fetched_at: at, first_seen_at: at, deleted_at: null });
      } else if (row.deleted_at !== null) {
        result.restored++;
        toRestore.push({ offer_kajabi_id: offerId, contact_kajabi_id: contactId, fetched_at: at, deleted_at: null });
      } else {
        result.unchanged++;
      }
    }

    // Only a fully successful fetch may revoke: a holder it no longer lists lost the offer in Kajabi.
    const gone = [...stored.values()].filter((r) => r.deleted_at === null && !listed.has(r.contact_kajabi_id)).map((r) => r.contact_kajabi_id);
    result.revoked = gone.length;
    if (gone.length > 0) toRevoke.push({ offerId, contactIds: gone });
  }

  if (!options.dryRun) {
    await kc.upsertOfferHolders(toAdd);
    await kc.upsertOfferHolders(toRestore);
    for (const r of toRevoke) await kc.softDeleteOfferHolders(r.offerId, r.contactIds, at);
  }

  const silver = new Map((await repos.courses.courses({ source: "kajabi" })).map((c) => [c.source_key, c]));
  const courseResults: OfferHolderCourseResult[] = courses.map((c) => {
    const counts = emptyCounts();
    let withoutDate = 0;
    for (const person of courseHolders.get(c.kajabi_id)?.values() ?? []) {
      counts.holders++;
      if (person.kind === "removed") {
        counts.removed++;
        continue;
      }
      if (person.grantOnly) {
        counts.grantOnly++;
        if (!person.dated) withoutDate++;
      }
      if (person.kind === "member") {
        counts.matched++;
        if (person.grantOnly) counts.grantOnlyMatched++;
      } else if (person.kind === "unmatched") counts.keptWithNoMember++;
      else if (person.kind === "notSynced") counts.contactNotSynced++;
      else counts.ambiguous++;
    }
    const s = silver.get(c.kajabi_id);
    const accessDuration = s?.access_duration ?? null;
    const timed = accessDuration !== null;
    return {
      kajabiId: c.kajabi_id,
      title: c.title,
      slug: s?.slug ?? null,
      isDraft: s ? s.is_draft : null,
      accessDuration,
      timed,
      timedAndAffected: timed && counts.grantOnlyMatched > 0,
      grantOnlyWithoutDate: timed ? withoutDate : 0,
      failedOffers: [...(offersByCourse.get(c.kajabi_id) ?? [])].filter((id) => errors.has(id)).length,
      ...counts,
    };
  });

  return {
    dryRun: options.dryRun,
    offers: offerResults,
    courses: courseResults,
    totals: {
      offers: offerIds.length,
      failedOffers: errors.size,
      added: offerResults.reduce((n, o) => n + o.added, 0),
      restored: offerResults.reduce((n, o) => n + o.restored, 0),
      revoked: offerResults.reduce((n, o) => n + o.revoked, 0),
      grantOnlyWithoutDate: courseResults.reduce((n, c) => n + c.grantOnlyWithoutDate, 0),
    },
  };
}
