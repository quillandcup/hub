import { createRepos, type Repos } from "@/lib/data/repos";
import { createServiceRoleClient } from "@/lib/supabase/service";
import { fetchMembershipHistory } from "@/lib/kajabi/membership-history";
import { buildMembershipTimeline } from "@/lib/membership-timeline";
import { loadMemberCoverage } from "@/lib/membership-coverage-loader";
import { syncAuthAccess, type ProvisioningRepos } from "@/lib/auth-provisioning";

type MemberStatusRepos = Pick<Repos, "aliases" | "billing" | "kajabiCourses" | "memberStatus" | "members" | "programs" | "sponsoredAccess">;

export type MemberStatus = "lead" | "active" | "on_hiatus" | "cancelled";

/** A member's membership state over time: the state at any instant, and when they first stopped being active after one. */
export type MemberStatusTimeline = {
  statusAt: (at: Date) => MemberStatus;
  /**
   * The first moment after `after`, up to and including `until`, that they went on hiatus (`on_hiatus`) or left (`cancelled`):
   * the start of the first hiatus or gap in the membership timeline that begins in that stretch. Null when none did. A
   * member who came back later still has the first one, so an early lapse stays visible.
   */
  firstLapse: (after: Date, until: Date) => { status: "on_hiatus" | "cancelled"; at: Date } | null;
};

/**
 * A member's membership state at any instant, from the same history `recomputeMemberStatus` reads (the Membership
 * Timeline's engine, `buildMembershipTimeline`), so "was a member then" is derived, never assumed: a member on hiatus is
 * `on_hiatus`, not gone, and staff are always `active`. The history is read once; call `statusAt` for as many instants as
 * needed. Null when the member does not exist. Before a member's first stretch the answer is the same "lead" or
 * "cancelled" the cached column would give today (a past stint that ended reads "cancelled").
 */
export async function memberStatusTimeline(
  repos: MemberStatusRepos,
  memberId: string
): Promise<MemberStatusTimeline | null> {
  const member = await repos.members.byId(memberId);
  if (!member) return null;

  // Staff are always active regardless of subscription/hiatus state (see reprocess_members_atomic's staff_role handling).
  if (member.staffRole) return { statusAt: () => "active", firstLapse: () => null };

  const [emailAliasRows, hiatusRows, enrollments] = await Promise.all([
    repos.aliases.emailsOf(memberId),
    repos.memberStatus.hiatusesOf(memberId),
    repos.programs.enrollmentsOf(memberId),
  ]);

  const allEmails = [member.email, ...emailAliasRows.map((a) => a.alias_email)];
  const kajabiCustomers = await repos.billing.kajabiCustomers({ emails: allEmails });
  const customerIds = kajabiCustomers.map((c) => c.kajabi_customer_id).filter(Boolean);
  // Sponsored access and the Stripe subscriptions are read with the caller's repositories (an admin, or the service role).
  const [membershipHistory, otherCoverage] = await Promise.all([
    fetchMembershipHistory(repos, customerIds, createRepos(createServiceRoleClient())),
    loadMemberCoverage(repos, memberId, allEmails),
  ]);

  const programOverrides = enrollments.map((e) => ({
    id: e.id,
    starts_at: e.startsAt,
    expires_at: e.expiresAt,
    reason: e.programName,
  }));

  const segments = buildMembershipTimeline(membershipHistory, hiatusRows, programOverrides, otherCoverage);
  return {
    firstLapse(after, until) {
      // Moments they stopped being active: a hiatus or a gap beginning, or an active stretch ending with nothing after it (the
      // timeline drops a trailing open-ended gap, so a final cancellation shows only as the end of the last active stretch).
      const events: { status: "on_hiatus" | "cancelled"; at: Date }[] = [];
      for (const seg of segments) {
        if (seg.state !== "active") events.push({ status: seg.state === "hiatus" ? "on_hiatus" : "cancelled", at: seg.startDate });
        else if (seg.endDate && !segments.some((other) => other.startDate.getTime() === seg.endDate!.getTime())) events.push({ status: "cancelled", at: seg.endDate });
      }
      return (
        events
          .filter((e) => e.at.getTime() > after.getTime() && e.at.getTime() <= until.getTime())
          .sort((x, y) => x.at.getTime() - y.at.getTime())[0] ?? null
      );
    },
    statusAt(at) {
      const instant = at.getTime();
      const current = segments.find((s) => s.startDate.getTime() <= instant && (s.endDate === null || s.endDate.getTime() > instant));
      if (current?.state === "hiatus") return "on_hiatus";
      if (current?.state === "active") return "active";
      // A lapsed real subscription or a lapsed program-only enrollment both count as "was a member, left" (Step 4c)
      // rather than "never subscribed".
      // A grant staff made in Kajabi and later revoked counts the same (a grant is a membership, not sponsored help).
      return membershipHistory.length > 0 || programOverrides.length > 0 || otherCoverage.some((w) => w.source === "granted") ? "cancelled" : "lead";
    },
  };
}

// members.status is a cached column, normally kept correct only by the full
// /api/process/members reprocess (reprocess_members_atomic). Admin actions
// that write directly to Local tables (member_hiatus_history,
// sponsored_access) don't run that job, so without this the Status
// badge on the member detail page goes stale the moment a hiatus is
// started/ended/deleted through the UI (it shows "on hiatus" long after a
// "Return Early" has ended it, for example).
//
// This mirrors reprocess_members_atomic's priority (hiatus > sponsored access,
// direct Stripe membership or program > real Kajabi stint > lead/cancelled), but scoped to one
// member, by reusing buildMembershipTimeline — the same engine that already
// renders the live, correct Membership Timeline on that page — instead of
// duplicating its state-priority rules. Call after any write to hiatus/
// sponsored-access/program-enrollment tables for a member so the cached column
// doesn't drift.
export async function recomputeMemberStatus(
  repos: MemberStatusRepos,
  memberId: string,
  /** Where the sign-in is kept in step (service role: Auth's admin API); the service-role repositories when not given. */
  accessRepos?: ProvisioningRepos
): Promise<MemberStatus | null> {
  const member = await repos.members.byId(memberId);
  if (!member) return null;

  const timeline = await memberStatusTimeline(repos, memberId);
  if (!timeline) return null;
  const status = timeline.statusAt(new Date());

  if (member.status !== status) {
    await repos.members.setStatus(memberId, status).catch(() => {});
  }
  // Also when the status did not change: a login that drifted (or a failed earlier sync) is repaired by the next write.
  // For every status: a cancelled member or lead is only touched when a course is (or was) open to them (src/lib/course-only.ts).
  try {
    await syncAuthAccess(accessRepos ?? createRepos(createServiceRoleClient()), { apply: true, memberId, createForActive: true });
  } catch (error) {
    console.error("Could not sync the sign-in with the member's status:", error instanceof Error ? error.message : error);
  }
  return status;
}
