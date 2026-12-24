import Link from "next/link";
import { ACTIVE_GROUPS, BREAKDOWN_SENTENCE_LABELS, type ActiveMemberBreakdown, type BreakdownGroup } from "@/lib/active-member-breakdown";

/** Where a group's people are listed: the Members tab of the billing reconciliation. */
export const MEMBERS_TAB_PATH = "/admin/hygiene/reconciliation/members";
export const memberGroupPath = (group: BreakdownGroup) => `${MEMBERS_TAB_PATH}/${group}`;

const LINK = "underline hover:text-plum-600";

/**
 * "97 members = 81 active (51 paying + 21 through a program + 5 sponsored access + 2 staff + 2 unexplained) + 16 on hiatus":
 * every member accounted for, each group's number linked to the page that lists them (empty groups are left out, the
 * unexplained one in the warning colour). The same line sits on Revenue & Churn and on the billing reconciliation's Members tab.
 */
export default function MemberBreakdownSentence({ breakdown }: { breakdown: ActiveMemberBreakdown }) {
  const groups = ACTIVE_GROUPS.filter((g) => breakdown.groups[g].length > 0);
  const hiatus = breakdown.groups.hiatus.length;
  return (
    <p className="text-sm text-slate-700 dark:text-slate-300" data-testid="member-breakdown">
      <Link href={MEMBERS_TAB_PATH} className={LINK}>
        {breakdown.total} members
      </Link>
      {` = ${breakdown.active} active (`}
      {groups.map((g, i) => (
        <span key={g}>
          {i > 0 && " + "}
          <Link href={memberGroupPath(g)} className={g === "unexplained" ? "font-medium text-amber-700 dark:text-amber-400 underline" : LINK} data-group={g}>
            {`${breakdown.groups[g].length} ${BREAKDOWN_SENTENCE_LABELS[g]}`}
          </Link>
        </span>
      ))}
      {")"}
      {hiatus > 0 && (
        <>
          {" + "}
          <Link href={memberGroupPath("hiatus")} className={LINK} data-group="hiatus">
            {`${hiatus} on hiatus`}
          </Link>
        </>
      )}
    </p>
  );
}
