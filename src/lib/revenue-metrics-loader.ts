import { clock } from "@/lib/clock";
import type { Repos } from "@/lib/data/repos";
import { MEMBERSHIP_PRODUCT_NAMES } from "@/lib/membership";
import { getMemberDisplayName } from "@/lib/member-display-name";
import { computeMembershipMovement, easternDayStart, type MembershipMovement } from "@/lib/membership-movement";
import { buildMemberTimelines, loadTimelineInputs } from "@/lib/membership-timelines-batch";
import { computeRevenueNow, toRevenueSubscription, type RevenueNow } from "@/lib/revenue-metrics";

export interface RevenueInsight {
  now: RevenueNow;
  /** Members a program that includes membership covers today (staff left out), whatever Stripe says. */
  inProgramNow: number;
  movement: MembershipMovement;
  /** Display names of the people who left or came back in the months shown, by member id. */
  names: Record<string, string>;
}

/** Whether a cohort window (Eastern days, the end day not covered) covers an instant. */
const covers = (window: { startsAt: string; expiresAt: string | null }, at: number) =>
  easternDayStart(window.startsAt).getTime() <= at && (!window.expiresAt || easternDayStart(window.expiresAt).getTime() > at);

/**
 * Reads what the Revenue & Churn page shows, in one batch: the Stripe subscriptions (for now), and every member's
 * membership timeline inputs (for the months). Payment data is service role only: call with service repositories
 * after the permission check (`analytics.revenue.read`).
 */
export async function loadRevenueInsight(repos: Pick<Repos, "aliases" | "billing" | "members" | "memberStatus" | "programs">): Promise<RevenueInsight> {
  const nowMs = clock.now();
  const [products, subscriptionRows, inputs] = await Promise.all([
    repos.billing.stripeProductsByName([...MEMBERSHIP_PRODUCT_NAMES]),
    repos.billing.stripeSubscriptionRows(),
    loadTimelineInputs(repos),
  ]);
  const membershipProductIds = new Set(products.map((p) => p.stripe_product_id));
  const memberById = new Map(inputs.members.map((m) => [m.id, m]));

  const inProgram = new Set(inputs.programWindows.filter((w) => covers(w, nowMs)).map((w) => w.memberId));
  const onHiatus = inputs.hiatuses.filter((h) => covers({ startsAt: h.start_date, expiresAt: h.end_date }, nowMs)).map((h) => h.member_id);
  const customersOf = (ids: Iterable<string>) => new Set([...ids].flatMap((id) => memberById.get(id)?.stripeCustomerId ?? []));
  const now = computeRevenueNow(
    subscriptionRows.map((row) => toRevenueSubscription(row, membershipProductIds, nowMs)),
    { onHiatusNow: customersOf(onHiatus), inProgramNow: customersOf(inProgram) }
  );

  const movement = computeMembershipMovement({ people: buildMemberTimelines(inputs), nowMs });
  const named = new Set(movement.months.flatMap((m) => [...m.departures, ...m.returns].map((e) => e.memberId)));
  const names: Record<string, string> = {};
  for (const id of named) {
    const member = memberById.get(id);
    if (member) names[id] = getMemberDisplayName({ name: member.name, display_name: member.displayName });
  }
  return { now, inProgramNow: [...inProgram].filter((id) => !memberById.get(id)?.staffRole).length, movement, names };
}
