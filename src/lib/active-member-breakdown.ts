/**
 * Where every current member comes from: the Hub's members who are active or on hiatus (`members.status`, the statuses its
 * member counts use) split into groups that add up to that number, so nobody is missing and nobody counts twice. Pure: the
 * loader (`src/lib/active-member-breakdown-loader.ts`) reads the rows. Architecture notes: docs/architecture/REVENUE_INSIGHT.md,
 * "Where the members come from".
 *
 * Each member lands in the FIRST group that fits, in this order:
 * 0. on hiatus: `members.status` is on_hiatus, whatever else holds (hiatus is the person's state; the reason names a program,
 *    sponsorship or running subscription that also holds). The five below are the active members:
 * 1. paying: a running, not collection-paused membership subscription that is charged (staff who pay land here);
 * 2. program: in a cohort of a program that includes membership that covers today;
 * 3. sponsored: sponsored access to the membership covering today (a staff member in sponsored access shows here);
 * 4. staff: staff by `StaffRepository.memberIds()`, who are not expected to pay;
 * 5. unexplained: everything else, usually a paused Stripe membership with no hiatus, program or sponsored access recorded.
 */
import { formatCents } from "@/lib/member-transactions";
import { easternDayStart } from "@/lib/membership-movement";
import { orgYmd } from "@/lib/org-week";
import { sponsorPhrase, type SponsoredAccess } from "@/lib/sponsored-access";
import type { RevenueSubscription } from "@/lib/revenue-metrics";

/** The groups of active members, in the order they are matched. */
export const ACTIVE_GROUPS = ["paying", "program", "sponsored", "staff", "unexplained"] as const;
export type ActiveGroup = (typeof ACTIVE_GROUPS)[number];
/** Every group, one page each: the active ones, then on hiatus. */
export const BREAKDOWN_GROUPS = [...ACTIVE_GROUPS, "hiatus"] as const;
export type BreakdownGroup = (typeof BREAKDOWN_GROUPS)[number];

export const BREAKDOWN_LABELS: Record<BreakdownGroup, string> = {
  paying: "Paying",
  program: "Through a program",
  sponsored: "Sponsored access",
  staff: "Staff",
  unexplained: "Unexplained",
  hiatus: "On hiatus",
};

/** What each group means, in a sentence for the top of its page. */
export const BREAKDOWN_MEANINGS: Record<BreakdownGroup, string> = {
  paying: "Active members with a running Stripe membership that is being charged. Staff who pay for their membership are here.",
  program: "Active members whose membership is covered today by a cohort of a program that includes it, such as The Ready Writer.",
  sponsored: "Active members whose membership is paid for by someone else (comped by Quill & Cup, or gifted by a member) through sponsored access that covers today. A staff member in sponsored access is shown here.",
  staff: "Active members who are on the team and not expected to pay for the membership.",
  unexplained: "Active members who are none of the above. Usually their Stripe membership is paused and the Hub has no hiatus, program or sponsored access to say why, so someone needs to look.",
  hiatus: "Members whose status in the Hub is on hiatus. They count as members but not as active ones, whatever else covers them.",
};

/** How each active group reads after its number in the sentence. */
export const BREAKDOWN_SENTENCE_LABELS: Record<ActiveGroup, string> = {
  paying: "paying",
  program: "through a program",
  sponsored: "sponsored access",
  staff: "staff",
  unexplained: "unexplained",
};

export interface BreakdownRow {
  memberId: string;
  name: string;
  /** The team role, when staff. */
  staffRole: string | null;
  /** What makes the member part of the group, in a sentence. */
  reason: string;
  /** The day (Eastern, YYYY-MM-DD) it ends or is expected to end, when there is one. */
  endsOn: string | null;
  /** What the member's membership lists a month, in cents, when it is a Stripe amount. */
  monthlyCents: number | null;
}

export interface ActiveMemberBreakdown {
  /** Members active or on hiatus: the groups add up to it. */
  total: number;
  /** The active ones: the groups other than on hiatus add up to it. */
  active: number;
  groups: Record<BreakdownGroup, BreakdownRow[]>;
}

export interface BreakdownInput {
  /** Members with their `status` and the name to show (`getMemberDisplayName`). Only active and on_hiatus are counted. */
  members: readonly { id: string; name: string; status: string; staffRole: string | null }[];
  /** `StaffRepository.memberIds()`. */
  staffIds: ReadonlySet<string>;
  subscriptions: readonly RevenueSubscription[];
  /** Stripe customer id → member id (`matchStripeCustomersToMembers`). */
  memberByCustomer: ReadonlyMap<string, string>;
  /** When a paused subscription resumes (ISO), by subscription id, where Stripe says. */
  resumesAt: ReadonlyMap<string, string>;
  /** Cohorts of programs that include membership, with the program's name. */
  programWindows: readonly { memberId: string; startsAt: string; expiresAt: string; programName: string | null }[];
  sponsored: readonly SponsoredAccess[];
  /** Display names of the givers of gifted sponsored access, by member id. */
  giverNames: ReadonlyMap<string, string>;
  hiatuses: readonly { member_id: string; start_date: string; end_date: string | null }[];
  nowMs: number;
}

const LIVE_STATUSES = new Set(["active", "past_due"]);

/** Whether a window (Eastern days, the end day not covered) covers an instant. */
const windowCovers = (w: { startsAt: string; expiresAt: string | null }, at: number) =>
  easternDayStart(w.startsAt).getTime() <= at && (!w.expiresAt || easternDayStart(w.expiresAt).getTime() > at);

const day = (iso: string) => orgYmd(easternDayStart(iso));
const money = (cents: number) => formatCents(cents, "usd");
const byName = (a: BreakdownRow, b: BreakdownRow) => a.name.localeCompare(b.name) || a.memberId.localeCompare(b.memberId);

/** Puts every active or on-hiatus member in exactly one group. Rows come ordered by name. */
export function classifyMembers(input: BreakdownInput): ActiveMemberBreakdown {
  const { nowMs } = input;
  const today = orgYmd(new Date(nowMs));
  const chargedByMember = new Map<string, RevenueSubscription[]>();
  const pausedByMember = new Map<string, RevenueSubscription[]>();
  for (const s of input.subscriptions) {
    const memberId = input.memberByCustomer.get(s.customerId);
    if (!memberId || !s.membership || !LIVE_STATUSES.has(s.status)) continue;
    const target = !s.paused && s.monthlyCents > 0 ? chargedByMember : s.paused ? pausedByMember : null;
    if (target) target.set(memberId, [...(target.get(memberId) ?? []), s]);
  }
  const programByMember = new Map<string, (typeof input.programWindows)[number]>();
  for (const w of input.programWindows) {
    if (!windowCovers(w, nowMs)) continue;
    const kept = programByMember.get(w.memberId);
    // The cohort that ends last, so the date shown is when the cover runs out.
    if (!kept || easternDayStart(w.expiresAt).getTime() > easternDayStart(kept.expiresAt).getTime()) programByMember.set(w.memberId, w);
  }
  const sponsoredByMember = new Map<string, SponsoredAccess>();
  for (const s of input.sponsored) {
    if (s.covers !== "membership" || (s.startsOn && s.startsOn > today) || (s.endsOn && s.endsOn < today)) continue;
    const kept = sponsoredByMember.get(s.memberId);
    if (!kept || (kept.endsOn !== null && (s.endsOn === null || s.endsOn > kept.endsOn))) sponsoredByMember.set(s.memberId, s);
  }
  const hiatusNow = new Map<string, { start_date: string; end_date: string | null }>();
  const lastHiatusEnd = new Map<string, string>();
  for (const h of input.hiatuses) {
    if (windowCovers({ startsAt: h.start_date, expiresAt: h.end_date }, nowMs)) hiatusNow.set(h.member_id, h);
    else if (h.end_date && day(h.end_date) <= today) {
      const kept = lastHiatusEnd.get(h.member_id);
      if (!kept || day(h.end_date) > kept) lastHiatusEnd.set(h.member_id, day(h.end_date));
    }
  }

  const groups: Record<BreakdownGroup, BreakdownRow[]> = { paying: [], program: [], sponsored: [], staff: [], unexplained: [], hiatus: [] };
  let active = 0;
  for (const m of input.members) {
    if (m.status !== "active" && m.status !== "on_hiatus") continue;
    const base = { memberId: m.id, name: m.name, staffRole: m.staffRole, endsOn: null, monthlyCents: null };
    const charged = chargedByMember.get(m.id);
    const program = programByMember.get(m.id);
    const sponsored = sponsoredByMember.get(m.id);
    if (m.status === "on_hiatus") {
      const h = hiatusNow.get(m.id);
      const also = [
        charged ? "a Stripe membership is still being charged" : null,
        program ? `${program.programName ?? "a program"} covers them` : null,
        sponsored ? "sponsored access covers them" : null,
      ].filter((t): t is string => t !== null);
      const when = h
        ? `On hiatus since ${day(h.start_date)}, ${h.end_date ? `expected back ${day(h.end_date)}` : "no end date set"}`
        : "Marked on hiatus, but no recorded hiatus covers today";
      groups.hiatus.push({ ...base, endsOn: h?.end_date ? day(h.end_date) : null, reason: also.length > 0 ? `${when}; also ${also.join(" and ")}` : when });
      continue;
    }
    active++;
    if (charged) {
      const monthlyCents = charged.reduce((sum, s) => sum + s.monthlyCents, 0);
      groups.paying.push({ ...base, monthlyCents, reason: `Pays ${money(monthlyCents)} a month${input.staffIds.has(m.id) ? ", and is on the team" : ""}` });
    } else if (program) {
      groups.program.push({ ...base, endsOn: day(program.expiresAt), reason: `${program.programName ?? "A program"}, cohort ends ${day(program.expiresAt)}` });
    } else if (sponsored) {
      const giver = sponsored.giverMemberId ? (input.giverNames.get(sponsored.giverMemberId) ?? null) : null;
      groups.sponsored.push({ ...base, endsOn: sponsored.endsOn, reason: `${sponsorPhrase(sponsored, giver)}${input.staffIds.has(m.id) ? " (on the team)" : ""}` });
    } else if (input.staffIds.has(m.id)) {
      groups.staff.push({ ...base, reason: `${m.staffRole ? `Team role: ${m.staffRole}` : "On the team"}, not paying` });
    } else {
      const paused = pausedByMember.get(m.id);
      const hiatusEnd = lastHiatusEnd.get(m.id);
      const hiatusText = hiatusEnd ? `last hiatus ended ${hiatusEnd}` : "no hiatus ever recorded";
      if (paused) {
        const monthlyCents = paused.reduce((sum, s) => sum + s.monthlyCents, 0);
        const resumes = paused.map((s) => input.resumesAt.get(s.id)).find((r): r is string => !!r);
        groups.unexplained.push({
          ...base,
          monthlyCents,
          endsOn: resumes ? day(resumes) : null,
          reason: `Stripe membership paused (${money(monthlyCents)} a month listed, ${resumes ? `resumes ${day(resumes)}` : "no resume date"}); ${hiatusText}`,
        });
      } else {
        groups.unexplained.push({ ...base, reason: `No running Stripe membership; ${hiatusText}` });
      }
    }
  }

  for (const g of BREAKDOWN_GROUPS) groups[g].sort(byName);
  return { total: active + groups.hiatus.length, active, groups };
}

/** The active groups with members in them: for the one-line sum. */
export function breakdownCounts(breakdown: ActiveMemberBreakdown): { group: ActiveGroup; count: number }[] {
  return ACTIVE_GROUPS.map((group) => ({ group, count: breakdown.groups[group].length })).filter((g) => g.count > 0);
}

/** The sum as words: "97 members = 81 active (51 paying + 21 through a program + ...) + 16 on hiatus"; empty groups are left out. */
export function breakdownSentence(breakdown: ActiveMemberBreakdown): string {
  const parts = breakdownCounts(breakdown).map(({ group, count }) => `${count} ${BREAKDOWN_SENTENCE_LABELS[group]}`);
  const hiatus = breakdown.groups.hiatus.length;
  return `${breakdown.total} members = ${breakdown.active} active (${parts.join(" + ")})${hiatus > 0 ? ` + ${hiatus} on hiatus` : ""}`;
}
