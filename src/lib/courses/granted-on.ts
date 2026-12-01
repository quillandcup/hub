import { activeBuyersByOffer, loadHolderMatcher } from "@/lib/courses/offer-holders";
import { clock } from "@/lib/clock";
import type { Repos } from "@/lib/data/repos";
import { orgToday } from "@/lib/finishers";

/**
 * The real day an offer was granted, for holders who have no purchase (docs/product/COURSES.md, "Access from held
 * offers"). Kajabi's API does not return it; the logged-in-browser capture (`scripts/kajabi-course-content.ts --grant-dates`)
 * reads it from each contact's Products tab and sends it here. Two halves, both counts and ids only (no names, no emails):
 *
 *  - `findGrantDateTargets`: which contacts of a course still need a date (live holder, no active purchase of any of the
 *    course's offers, no `granted_on` yet).
 *  - `applyGrantedOn`: validates what the capture found and writes `granted_on` of those holder rows and nothing else.
 *    Idempotent; a different date than the one stored replaces it and is counted as `changed`.
 */

export type GrantedOnRepos = Pick<Repos, "aliases" | "billing" | "courses" | "kajabiCourses" | "members">;

/** The earliest grant date accepted: older than this is a misread, not a grant. */
export const EARLIEST_GRANTED_ON = "2015-01-01";
/** The most dates one request may carry. */
export const MAX_GRANTED_ON_ENTRIES = 5000;

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** `YYYY-MM-DD` that is a real calendar day, from 2015 to `today` (the org's calendar day) inclusive. */
export function isSaneGrantedOn(value: unknown, today: string): value is string {
  if (typeof value !== "string" || !DATE.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== value) return false;
  return value >= EARLIEST_GRANTED_ON && value <= today;
}

export interface GrantDateTargets {
  course: {
    kajabiId: string;
    title: string;
    /** As stored; null is lifetime. */
    accessDuration: string | null;
    timed: boolean;
    /** False when the Hub has no processed course for it yet, so its access length is not known (a course still being migrated): the capture then reads the dates anyway. */
    known: boolean;
  };
  /** Kajabi contact ids still needing a date, sorted. */
  contactIds: string[];
  counts: {
    liveHolders: number;
    /** Hold by purchase too: their purchase says when access runs. */
    bought: number;
    /** Already have a `granted_on` on every live row. */
    dated: number;
    /** Not in `bronze.kajabi_contacts` yet (no address to tell a buyer from a grant): left for a later run. */
    contactNotSynced: number;
    /** An address a member asked to have removed (never stored, so normally 0). */
    removed: number;
    needDate: number;
  };
}

/** Null when the course is not a live Kajabi course. */
export async function findGrantDateTargets(repos: GrantedOnRepos, courseKajabiId: string): Promise<GrantDateTargets | null> {
  const kc = repos.kajabiCourses;
  const course = (await kc.liveCourses()).find((c) => c.kajabi_id === courseKajabiId);
  if (!course) return null;
  const offerIds = [...new Set((await kc.liveOffers([courseKajabiId])).map((o) => o.offer_kajabi_id))].sort();
  const silver = (await repos.courses.courses({ source: "kajabi" })).find((c) => c.source_key === courseKajabiId);
  const accessDuration = silver?.access_duration ?? null;

  const live = (await kc.offerHolders(offerIds)).filter((h) => h.deleted_at === null);
  const byContact = new Map<string, typeof live>();
  for (const h of live) byContact.set(h.contact_kajabi_id, [...(byContact.get(h.contact_kajabi_id) ?? []), h]);

  const emailOfContact = new Map<string, string>();
  for (const c of await repos.billing.kajabiContactsByIds([...byContact.keys()])) {
    const e = c.email?.trim().toLowerCase();
    if (e) emailOfContact.set(c.kajabi_contact_id, e);
  }
  const emails = [...new Set(emailOfContact.values())];
  const [removedSet, matcher] = await Promise.all([kc.removedEmails(emails), loadHolderMatcher(repos, emails)]);
  const buyers = new Set([...(await activeBuyersByOffer(repos, offerIds, matcher)).values()].flatMap((s) => [...s]));

  const counts = { liveHolders: byContact.size, bought: 0, dated: 0, contactNotSynced: 0, removed: 0, needDate: 0 };
  const contactIds: string[] = [];
  for (const [contactId, rows] of byContact) {
    const email = emailOfContact.get(contactId);
    if (!email) counts.contactNotSynced++;
    else if (removedSet.has(email)) counts.removed++;
    else if (buyers.has(matcher.canonical(email))) counts.bought++;
    else if (rows.every((r) => r.granted_on)) counts.dated++;
    else {
      counts.needDate++;
      contactIds.push(contactId);
    }
  }
  return {
    course: { kajabiId: course.kajabi_id, title: course.title, accessDuration, timed: accessDuration !== null, known: !!silver },
    contactIds: contactIds.sort(),
    counts,
  };
}

export interface GrantedOnEntry {
  contactId: string;
  /** `YYYY-MM-DD`. */
  grantedOn: string;
}

export interface GrantedOnResult {
  dryRun: boolean;
  courseKajabiId: string;
  received: number;
  /** Contacts whose rows had no date and get one. */
  set: number;
  /** Contacts that already had a different date, which is replaced. */
  changed: number;
  /** Contacts that already have exactly this date. */
  unchanged: number;
  rejected: {
    /** Not a real day, before 2015 or after today. */
    invalidDate: number;
    /** Not a live holder of one of this course's offers (or not a string). */
    notLiveHolder: number;
    /** The same contact twice with different days: neither is written. */
    conflicting: number;
  };
  /** Holder rows updated, or in a dry run the ones that would be (a contact holding two offers of the course has two). */
  rows: number;
}

/**
 * Validates the dates the capture read and, unless `dryRun`, writes `granted_on` of the live holder rows of the course's
 * offers for those contacts. Only that column is touched. A second run with the same input writes nothing.
 */
export async function applyGrantedOn(
  repos: Pick<Repos, "kajabiCourses">,
  courseKajabiId: string,
  entries: unknown[],
  options: { dryRun: boolean; today?: string }
): Promise<GrantedOnResult | null> {
  const kc = repos.kajabiCourses;
  if (!(await kc.liveCourses()).some((c) => c.kajabi_id === courseKajabiId)) return null;
  const today = options.today ?? orgToday(clock.now());
  const offerIds = [...new Set((await kc.liveOffers([courseKajabiId])).map((o) => o.offer_kajabi_id))];
  const live = (await kc.offerHolders(offerIds)).filter((h) => h.deleted_at === null);
  const rowsOf = new Map<string, typeof live>();
  for (const h of live) rowsOf.set(h.contact_kajabi_id, [...(rowsOf.get(h.contact_kajabi_id) ?? []), h]);

  const result: GrantedOnResult = {
    dryRun: options.dryRun,
    courseKajabiId,
    received: entries.length,
    set: 0,
    changed: 0,
    unchanged: 0,
    rejected: { invalidDate: 0, notLiveHolder: 0, conflicting: 0 },
    rows: 0,
  };

  // One accepted date per contact; the same contact with two different days is refused whole.
  const accepted = new Map<string, string>();
  const conflicting = new Set<string>();
  for (const raw of entries) {
    const e = raw as Partial<GrantedOnEntry> | null;
    const contactId = typeof e?.contactId === "string" ? e.contactId : "";
    if (!contactId || !rowsOf.has(contactId)) {
      result.rejected.notLiveHolder++;
      continue;
    }
    if (!isSaneGrantedOn(e?.grantedOn, today)) {
      result.rejected.invalidDate++;
      continue;
    }
    const prior = accepted.get(contactId);
    if (prior !== undefined && prior !== e!.grantedOn) conflicting.add(contactId);
    else accepted.set(contactId, e!.grantedOn);
  }
  for (const id of conflicting) {
    accepted.delete(id);
    result.rejected.conflicting++;
  }

  const writes: { offer_kajabi_id: string; contact_kajabi_id: string; granted_on: string }[] = [];
  for (const [contactId, date] of accepted) {
    const rows = rowsOf.get(contactId)!;
    const stale = rows.filter((r) => r.granted_on !== date);
    if (stale.length === 0) {
      result.unchanged++;
      continue;
    }
    if (stale.some((r) => r.granted_on)) result.changed++;
    else result.set++;
    for (const r of stale) writes.push({ offer_kajabi_id: r.offer_kajabi_id, contact_kajabi_id: contactId, granted_on: date });
  }
  result.rows = writes.length;
  if (!options.dryRun && writes.length > 0) await kc.setOfferHolderGrantedOn(writes);
  return result;
}
