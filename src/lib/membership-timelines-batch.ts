/**
 * Every member's membership timeline at once, for counts over the whole community (the Revenue & Churn page). The
 * same inputs and engine as one member's (`memberStatusTimeline` in `src/lib/member-status.ts`): the Kajabi membership
 * stints (`buildMembershipStints`, with Stripe's trial dates), hiatuses, cohorts of programs that include membership,
 * and status overrides, swept by `buildMembershipTimeline`. Read in one batch of repository calls, not per member.
 *
 * Kajabi customers are matched to members by email, through the member's email aliases (each Kajabi email resolves
 * to its canonical email, which is the member's), as the one-member path does.
 */
import type { Repos } from "@/lib/data/repos";
import type { KajabiCustomerRef, KajabiOfferRow, KajabiPurchaseSummary } from "@/lib/data/billing";
import type { Member } from "@/lib/data/members";
import type { MembershipWindow } from "@/lib/data/programs";
import type { HiatusOfMember, StatusOverrideRow } from "@/lib/data/member-status-overrides";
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
  overrides: Pick<StatusOverrideRow, "member_id" | "override_type" | "reason" | "starts_at" | "expires_at">[];
}

const groupBy = <T>(rows: readonly T[], key: (row: T) => string | null | undefined) => {
  const map = new Map<string, T[]>();
  for (const row of rows) {
    const k = key(row);
    if (k) map.set(k, [...(map.get(k) ?? []), row]);
  }
  return map;
};

/** Every member's timeline from rows already read. Dates of a day (hiatuses, cohorts, overrides) begin at Eastern midnight. */
export function buildMemberTimelines(input: TimelineInputs): PersonTimeline[] {
  const aliasMap = buildAliasMap(input.emailAliases);
  const customersByEmail = groupBy(input.kajabiCustomers, (c) => (c.email ? resolveEmail(c.email, aliasMap) : null));
  const purchasesByCustomer = groupBy(input.purchases, (p) => p.kajabi_customer_id);
  const offerMap = new Map(input.offers.map((o) => [o.kajabi_offer_id, { name: o.name, data: o.data as never, trial_period_days: o.trial_period_days }]));
  const hiatusesByMember = groupBy(input.hiatuses, (h) => h.member_id);
  const programsByMember = groupBy(input.programWindows, (w) => w.memberId);
  const overridesByMember = groupBy(input.overrides, (o) => o.member_id);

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
      (overridesByMember.get(member.id) ?? []).map((o) => ({ override_type: o.override_type, reason: o.reason, starts_at: o.starts_at, expires_at: o.expires_at })),
      { dayStart: easternDayStart }
    );
    return { memberId: member.id, staff: !!member.staffRole, segments };
  });
}

/** Reads every member's timeline inputs in one batch (each read pages past 1000 rows). Service role repositories. */
export async function loadTimelineInputs(
  repos: Pick<Repos, "aliases" | "billing" | "members" | "memberStatus" | "programs">
): Promise<Omit<TimelineInputs, "members"> & { members: Member[]; allOffers: KajabiOfferRow[] }> {
  const [members, emailAliases, kajabiCustomers, offerRows, hiatuses, programWindows, overrides] = await Promise.all([
    repos.members.list(),
    repos.aliases.emailAliases(),
    repos.billing.kajabiCustomers(),
    repos.billing.kajabiOfferRows(),
    repos.memberStatus.allHiatuses(),
    repos.programs.membershipEnrollmentWindows(),
    repos.memberStatus.allStatusOverrides(),
  ]);
  const offers = offerRows.filter((o) => (o.data as { attributes?: { subscription?: boolean } } | null)?.attributes?.subscription === true && isMembershipOffer(o.name ?? ""));
  const [purchases, stripeTrialInfo] = await Promise.all([
    offers.length > 0 ? repos.billing.kajabiPurchases({ offerIds: offers.map((o) => o.kajabi_offer_id) }) : Promise.resolve([]),
    fetchStripeTrialInfoByEmail(repos, emailAliases),
  ]);
  return { members, emailAliases, kajabiCustomers, purchases, offers, stripeTrialInfo, hiatuses, programWindows, overrides, allOffers: offerRows };
}
