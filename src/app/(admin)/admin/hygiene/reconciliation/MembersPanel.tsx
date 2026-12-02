import Link from "next/link";
import MemberBreakdownSentence, { memberGroupPath } from "@/components/MemberBreakdownSentence";
import { BREAKDOWN_GROUPS, BREAKDOWN_LABELS, BREAKDOWN_MEANINGS, type ActiveMemberBreakdown, type BreakdownGroup } from "@/lib/active-member-breakdown";
import MemberGroupTable from "./MemberGroupTable";

/** What the last column holds for each group. */
const ENDS_LABELS: Record<BreakdownGroup, string> = {
  paying: "Ends",
  program: "Cohort ends",
  sponsored: "Ends",
  staff: "Ends",
  unexplained: "Resumes",
  hiatus: "Expected back",
};

export function isBreakdownGroup(value: string): value is BreakdownGroup {
  return (BREAKDOWN_GROUPS as readonly string[]).includes(value);
}

/**
 * Reconciliation, Members tab: every current member (active or on hiatus) accounted for, as one sentence whose numbers link
 * to a page per group, and the people of the group shown. The base path shows the Unexplained group, the one to act on.
 */
export default function MembersPanel({ breakdown, group }: { breakdown: ActiveMemberBreakdown; group: BreakdownGroup }) {
  const rows = breakdown.groups[group];
  return (
    <div className="space-y-4">
      <h2 className="text-xl font-semibold text-slate-900 dark:text-slate-100">Members</h2>
      <p className="max-w-4xl text-sm text-slate-600 dark:text-slate-400">
        Every member the Hub counts (active or on hiatus), in the first group that fits: on hiatus; else paying (a running Stripe membership
        that is charged); else in a program that includes the membership; else sponsored access; else staff; else unexplained. Each person
        is in one group, so the groups add up to the total.
      </p>
      <MemberBreakdownSentence breakdown={breakdown} />
      <nav aria-label="Member groups" className="flex flex-wrap gap-2" data-testid="member-group-nav">
        {BREAKDOWN_GROUPS.map((g) => (
          <Link
            key={g}
            href={memberGroupPath(g)}
            aria-current={g === group ? "page" : undefined}
            className={`rounded-full border px-3 py-1 text-sm ${
              g === group
                ? "border-plum-600 bg-plum-50 text-plum-800 dark:bg-plum-950 dark:text-plum-200"
                : "border-slate-300 text-slate-700 hover:border-plum-400 dark:border-slate-700 dark:text-slate-300"
            }`}
          >
            {`${BREAKDOWN_LABELS[g]} (${breakdown.groups[g].length})`}
          </Link>
        ))}
      </nav>
      <section aria-labelledby="member-group-heading" className="space-y-2">
        <h3 id="member-group-heading" className="text-lg font-semibold text-slate-900 dark:text-slate-100">
          {`${BREAKDOWN_LABELS[group]}: ${rows.length}`}
        </h3>
        <p className="max-w-4xl text-sm text-slate-600 dark:text-slate-400" data-testid="member-group-meaning">
          {BREAKDOWN_MEANINGS[group]}
        </p>
        {group === "unexplained" && (
          <p className="max-w-4xl text-sm text-slate-600 dark:text-slate-400" data-testid="unexplained-billing-link">
            A paused membership with no hiatus recorded also shows on the{" "}
            <Link href="/admin/hygiene/reconciliation" className="underline text-plum-600 hover:text-plum-700 dark:text-plum-400">
              Billing tab
            </Link>
            , where it can be acted on.
          </p>
        )}
        <MemberGroupTable rows={rows} endsLabel={ENDS_LABELS[group]} />
      </section>
    </div>
  );
}
