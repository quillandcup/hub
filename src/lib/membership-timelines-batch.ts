/**
 * Every member's membership timeline at once, for counts over the whole community (the Revenue & Churn page). The
 * same inputs and engine as one member's (`memberStatusTimeline` in `src/lib/member-status.ts`): the Kajabi membership
 * stints (`buildMembershipStints`, with Stripe's trial dates), hiatuses, cohorts of programs that include membership,
 * and the coverage no Kajabi stint backs (sponsored access periods, membership subscriptions made directly in Stripe:
 * `src/lib/membership-coverage.ts`), swept by `buildMembershipTimeline`. Read in one batch of repository calls, not per
 * member.
 *
 * Kajabi customers are matched to members by email, through the member's email aliases (each Kajabi email resolves
 * to its canonical email, which is the member's), as the one-member path does; Stripe customers the same way.
 */
import type { Repos } from "@/lib/data/repos";
import type { KajabiCustomerRef, KajabiOfferRow, KajabiPurchaseSummary, StripeCustomerRef, StripeSubscriptionRow } from "@/lib/data/billing";
import type { Member } from "@/lib/data/members";
import type { MembershipWindow } from "@/lib/data/programs";
import type { HiatusOfMember } from "@/lib/data/member-status-overrides";
import type { SponsoredAccess } from "@/lib/sponsored-access";
import { grantedWindowsByEmail, membershipOfferIds, type GrantHolder } from "@/lib/granted-membership";
import { directStripeWindowsByCustomer, sponsoredMembershipWindows, type CoverageWindow } from "@/lib/membership-coverage";
import { coverageToday, membershipProductIds } from "@/lib/membership-coverage-loader";
import { buildAliasMap, resolveEmail } from "@/lib/email-aliases";
import { buildMembershipStints, fetchStripeTrialInfoByEmail, type StripeTrialInfo } from "@/lib/kajabi/membership-history";
import { buildMembershipTimeline } from "@/lib/membership-timeline";
import { isMembershipOffer } from "@/lib/membership";
import { easternDayStart, type PersonTimeline } from "@/lib/membership-movement";

export interface TimelineInputs {
  members: Pick<Member, "id" | "email" | "staffRole">[];
  emailAliases: { alias_email: string; canonical_email: string }[];
  kajabiCustomers: KajabiCustomerRef[];
  /** The membership offers' purchases (other offers are dropped by `buildMembershipStints` anyway). */
  purchases: KajabiPurchaseSummary[];
  offers: Pick<KajabiOfferRow, "kajabi_offer_id" | "name" | "data" | "trial_period_days">[];
  stripeTrialInfo: Map<string, StripeTrialInfo[]>;
  hiatuses: HiatusOfMember[];
  /** Cohorts of programs that include membership. */
  programWindows: MembershipWindow[];
  /** Sponsored access rows (only the membership periods count). */
  sponsored: SponsoredAccess[];
  /** Stripe customers (matched to members by email) and their subscriptions, for memberships made directly in Stripe. */
  stripeCustomers: Pick<StripeCustomerRef, "stripe_customer_id" | "email">[];
  stripeSubscriptions: Pick<StripeSubscriptionRow, "stripe_customer_id" | "status" | "created_at_stripe" | "canceled_at" | "pause_collection" | "data">[];
  membershipProductIds: ReadonlySet<string>;
  /** Holders of the membership offers in Kajabi (bought or granted), and the contacts (id to address) they are matched through. Absent = none. */
  grantHolders?: GrantHolder[];
  kajabiContacts?: { kajabi_contact_id: string; email: string | null }[];
  /** The Eastern day the direct Stripe windows are read for (a paused one covers up to it). */
  today: string;
}

const groupBy = <T>(rows: readonly T[], key: (row: T) => string | null | undefined) => {
  const map = new Map<string, T[]>();
  for (const row of rows) {
    const k = key(row);
    if (k) map.set(k, [...(map.get(k) ?? []), row]);
  }
  return map;
};

/** Every member's timeline from rows already read. Dates of a day (hiatuses, cohorts, coverage) begin at Eastern midnight. */
export function buildMemberTimelines(input: TimelineInputs): PersonTimeline[] {
  const aliasMap = buildAliasMap(input.emailAliases);
  const customersByEmail = groupBy(input.kajabiCustomers, (c) => (c.email ? resolveEmail(c.email, aliasMap) : null));
  const purchasesByCustomer = groupBy(input.purchases, (p) => p.kajabi_customer_id);
  const offerMap = new Map(input.offers.map((o) => [o.kajabi_offer_id, { name: o.name, data: o.data as never, trial_period_days: o.trial_period_days }]));
  const hiatusesByMember = groupBy(input.hiatuses, (h) => h.member_id);
  const programsByMember = groupBy(input.programWindows, (w) => w.memberId);
  const sponsoredByMember = groupBy(input.sponsored, (s) => s.memberId);
  const directByCustomer = directStripeWindowsByCustomer(input.stripeSubscriptions, input.membershipProductIds, input.today);
  const directByEmail = new Map<string, CoverageWindow[]>();
  for (const c of input.stripeCustomers) {
    const windows = directByCustomer.get(c.stripe_customer_id);
    if (!windows || !c.email) continue;
    const email = resolveEmail(c.email, aliasMap);
    directByEmail.set(email, [...(directByEmail.get(email) ?? []), ...windows]);
  }

  // Membership staff granted in Kajabi: a holder with no purchase of that offer (src/lib/granted-membership.ts).
  const contactEmail = new Map((input.kajabiContacts ?? []).flatMap((c) => (c.email ? [[c.kajabi_contact_id, resolveEmail(c.email, aliasMap)] as const] : [])));
  const boughtByEmail = new Map<string, Set<string>>();
  for (const [email, customers] of customersByEmail) {
    boughtByEmail.set(email, new Set(customers.flatMap((c) => (purchasesByCustomer.get(c.kajabi_customer_id) ?? []).flatMap((p) => (p.kajabi_offer_id ? [p.kajabi_offer_id] : [])))));
  }
  const grantedByEmail = grantedWindowsByEmail(input.grantHolders ?? [], membershipOfferIds(input.offers), (id) => contactEmail.get(id) ?? null, boughtByEmail);

  return input.members.map((member) => {
    const email = resolveEmail(member.email, aliasMap);
    const purchases = (customersByEmail.get(email) ?? []).flatMap((c) => purchasesByCustomer.get(c.kajabi_customer_id) ?? []);
    const stints = buildMembershipStints(
      purchases.flatMap((p) => (p.kajabi_offer_id && p.status ? [{ created_at_kajabi: p.created_at_kajabi, effective_start_at: p.effective_start_at, deactivated_at: p.deactivated_at, kajabi_offer_id: p.kajabi_offer_id, status: p.status }] : [])),
      offerMap,
      email,
      input.stripeTrialInfo
    );
    const segments = buildMembershipTimeline(
      stints,
      (hiatusesByMember.get(member.id) ?? []).map((h) => ({ id: h.id, start_date: h.start_date, end_date: h.end_date, reason: null, notes: null })),
      (programsByMember.get(member.id) ?? []).map((w) => ({ starts_at: w.startsAt, expires_at: w.expiresAt, reason: null })),
      [...sponsoredMembershipWindows(sponsoredByMember.get(member.id) ?? []), ...(directByEmail.get(email) ?? []), ...(grantedByEmail.get(email) ?? [])],
      { dayStart: easternDayStart }
    );
    return { memberId: member.id, staff: !!member.staffRole, segments };
  });
}

/** Reads every member's timeline inputs in one batch (each read pages past 1000 rows). Service role repositories. */
export async function loadTimelineInputs(
  repos: Pick<Repos, "aliases" | "billing" | "kajabiCourses" | "members" | "memberStatus" | "programs" | "sponsoredAccess">
): Promise<Omit<TimelineInputs, "members"> & { members: Member[]; allOffers: KajabiOfferRow[] }> {
  const [members, emailAliases, kajabiCustomers, offerRows, hiatuses, programWindows, sponsored, stripeCustomers, stripeSubscriptions, productIds] = await Promise.all([
    repos.members.list(),
    repos.aliases.emailAliases(),
    repos.billing.kajabiCustomers(),
    repos.billing.kajabiOfferRows(),
    repos.memberStatus.allHiatuses(),
    repos.programs.membershipEnrollmentWindows(),
    repos.sponsoredAccess.all(),
    repos.billing.stripeCustomers(),
    repos.billing.stripeSubscriptionRows(),
    membershipProductIds(repos),
  ]);
  const offers = offerRows.filter((o) => (o.data as { attributes?: { subscription?: boolean } } | null)?.attributes?.subscription === true && isMembershipOffer(o.name ?? ""));
  const [purchases, stripeTrialInfo, grantHolders, kajabiContacts] = await Promise.all([
    offers.length > 0 ? repos.billing.kajabiPurchases({ offerIds: offers.map((o) => o.kajabi_offer_id) }) : Promise.resolve([]),
    fetchStripeTrialInfoByEmail(repos, emailAliases),
    offers.length > 0 ? repos.kajabiCourses.offerHolders(offers.map((o) => o.kajabi_offer_id)) : Promise.resolve([]),
    repos.billing.kajabiContacts(),
  ]);
  return {
    members,
    emailAliases,
    kajabiCustomers,
    purchases,
    offers,
    stripeTrialInfo,
    grantHolders,
    kajabiContacts,
    hiatuses,
    programWindows,
    sponsored,
    stripeCustomers,
    stripeSubscriptions,
    membershipProductIds: productIds,
    today: coverageToday(),
    allOffers: offerRows,
  };
}
