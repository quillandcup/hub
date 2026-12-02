import type { Repos } from "@/lib/data/repos";
import { getMemberDisplayName } from "@/lib/member-display-name";
import { buildMemberTimelines, loadTimelineInputs } from "@/lib/membership-timelines-batch";
import {
  breaksByMonth,
  findBreaks,
  summarizeBreaks,
  type BreakKind,
  type BreakMonth,
  type BreakStats,
  type MemberBreaks,
  type MembershipBreak,
  type MemberState,
} from "@/lib/membership-breaks";

type BreaksRepos = Pick<Repos, "aliases" | "billing" | "kajabiCourses" | "members" | "memberStatus" | "programs" | "sponsoredAccess">;

export interface MemberWithBreaks {
  memberId: string;
  /** The name shown (display name, else legal name). */
  memberName: string;
  /** The legal name, when it differs from the one shown. */
  memberRealName: string | null;
  state: MemberState;
  breaks: MembershipBreak[];
}

export interface BreakKindData {
  stats: BreakStats;
  byMonth: BreakMonth[];
  /** Members with at least one break of this kind, with only those breaks. */
  members: MemberWithBreaks[];
}

export interface BreaksData {
  /** Both kinds together. */
  overall: BreakStats;
  cancellation: BreakKindData;
  hiatus: BreakKindData;
}

/**
 * Every member's breaks (cancellations and hiatuses) and the counts over them, as of `asOf`. Reads
 * every member's membership timeline in one batch, the same way the Revenue & Churn page does
 * (`src/lib/membership-timelines-batch.ts`). Staff are left out: they are counted active whatever
 * their subscription says. Takes service role repositories (Stripe invoices and charges, which
 * decide whether a trial converted, are service role only), so check the caller first.
 */
export async function fetchBreaksData(repos: BreaksRepos, asOf: Date): Promise<BreaksData> {
  const inputs = await loadTimelineInputs(repos);
  const memberById = new Map(inputs.members.map((m) => [m.id, m]));

  const everyone: MemberBreaks[] = [];
  const named: MemberWithBreaks[] = [];
  for (const person of buildMemberTimelines(inputs)) {
    if (person.staff) continue;
    const result = findBreaks(person.segments, asOf);
    if (!result.everMember) continue;
    everyone.push(result);
    const member = memberById.get(person.memberId);
    if (member && result.breaks.length > 0) {
      const shown = getMemberDisplayName({ name: member.name, display_name: member.displayName });
      named.push({
        memberId: member.id,
        memberName: shown,
        memberRealName: shown !== member.name ? member.name : null,
        state: result.state,
        breaks: result.breaks,
      });
    }
  }

  const forKind = (kind: BreakKind): BreakKindData => ({
    stats: summarizeBreaks(everyone, kind),
    byMonth: breaksByMonth(everyone, kind, asOf),
    members: named
      .map((m) => ({ ...m, breaks: m.breaks.filter((b) => b.kind === kind) }))
      .filter((m) => m.breaks.length > 0)
      .sort((a, b) => a.memberName.localeCompare(b.memberName)),
  });

  return { overall: summarizeBreaks(everyone), cancellation: forKind("cancellation"), hiatus: forKind("hiatus") };
}
