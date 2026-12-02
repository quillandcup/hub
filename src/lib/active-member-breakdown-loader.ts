import { clock } from "@/lib/clock";
import type { Repos } from "@/lib/data/repos";
import { classifyMembers, type ActiveMemberBreakdown } from "@/lib/active-member-breakdown";
import { MEMBERSHIP_PRODUCT_NAMES } from "@/lib/membership";
import { getMemberDisplayName } from "@/lib/member-display-name";
import { toRevenueSubscription } from "@/lib/revenue-metrics";
import { matchStripeCustomersToMembers } from "@/lib/stripe-customer-owners";

type BreakdownRepos = Pick<Repos, "aliases" | "billing" | "memberStatus" | "members" | "programs" | "sponsoredAccess" | "staff" | "stripeCustomerDecisions">;

/** When Stripe says a paused subscription resumes (ISO), from the raw subscription's `pause_collection.resumes_at` (Unix seconds). */
function resumesAtOf(pause: unknown): string | null {
  return typeof (pause as { resumes_at?: unknown } | null)?.resumes_at === "number" ? new Date((pause as { resumes_at: number }).resumes_at * 1000).toISOString() : null;
}

/**
 * Every active or on-hiatus member in one group (`classifyMembers`), in one batch of repository reads (each pages past 1000
 * rows). The members are those the Hub counts by `members.status`; staff come from `StaffRepository.memberIds()`. Payment
 * data is service role only: call with service repositories after the permission check (`billing.reconciliation.read`, or
 * `analytics.revenue.read` for the Revenue page's line).
 */
export async function loadMemberBreakdown(repos: BreakdownRepos): Promise<ActiveMemberBreakdown> {
  const nowMs = clock.now();
  const [active, onHiatus, staffIds, productRows, subscriptionRows, stripeCustomers, emailAliases, hiatuses, windows, programs, sponsored, decisions] = await Promise.all([
    repos.members.list({ status: "active" }),
    repos.members.list({ status: "on_hiatus" }),
    repos.staff.memberIds(),
    repos.billing.stripeProductRows(),
    repos.billing.stripeSubscriptionRows(),
    repos.billing.stripeCustomers(),
    repos.aliases.emailAliases(),
    repos.memberStatus.allHiatuses(),
    repos.programs.membershipEnrollmentWindows(),
    repos.programs.names(),
    repos.sponsoredAccess.all(),
    repos.stripeCustomerDecisions.all(),
  ]);
  const members = [...active, ...onHiatus];
  const membershipNames = new Set<string>(MEMBERSHIP_PRODUCT_NAMES);
  const membershipProductIds = new Set(productRows.filter((p) => membershipNames.has(p.name)).map((p) => p.stripe_product_id));
  const programName = new Map(programs.map((p) => [p.id, p.name]));
  const giverIds = [...new Set(sponsored.flatMap((s) => (s.giverMemberId ? [s.giverMemberId] : [])))];
  const givers = giverIds.length > 0 ? await repos.members.byIds(giverIds) : [];

  const resumesAt = new Map<string, string>();
  for (const row of subscriptionRows) {
    const resumes = resumesAtOf(row.pause_collection) ?? resumesAtOf((row.data as { pause_collection?: unknown } | null)?.pause_collection);
    if (resumes) resumesAt.set(row.stripe_subscription_id, resumes);
  }
  return classifyMembers({
    members: members.map((m) => ({ id: m.id, name: getMemberDisplayName({ name: m.name, display_name: m.displayName }), status: m.status, staffRole: m.staffRole })),
    staffIds,
    subscriptions: subscriptionRows.map((row) => toRevenueSubscription(row, membershipProductIds, nowMs)),
    memberByCustomer: matchStripeCustomersToMembers({ members, emailAliases, stripeCustomers, decisions }),
    resumesAt,
    programWindows: windows.map((w) => ({ memberId: w.memberId, startsAt: w.startsAt, expiresAt: w.expiresAt, programName: programName.get(w.programId) ?? null })),
    sponsored,
    giverNames: new Map(givers.map((g) => [g.id, getMemberDisplayName({ name: g.name, display_name: g.displayName })])),
    hiatuses,
    nowMs,
  });
}
