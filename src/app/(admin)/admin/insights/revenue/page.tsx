import type { Metadata } from "next";
import Link from "next/link";
import { requirePermission } from "@/lib/admin-auth";
import { ORG_TIMEZONE } from "@/lib/config";
import { getServiceRepos } from "@/lib/data/server";
import { formatDateInZone } from "@/lib/formatters";
import { formatCents } from "@/lib/member-transactions";
import { GAP_GRACE_DAYS, type MovementMonth } from "@/lib/membership-movement";
import { loadRevenueInsight } from "@/lib/revenue-metrics-loader";

export const maxDuration = 60;

export const metadata: Metadata = {
  title: "Revenue & Churn",
};

const money = (cents: number) => formatCents(cents, "usd");
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const percent = (rate: number | null) => (rate === null ? "—" : `${(rate * 100).toFixed(1)}%`);

/** "November 2026" for `2026-11`. */
const monthLabel = (month: string) =>
  new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${month}-15T12:00:00Z`));

const MONTH_COLUMNS: { key: keyof MovementMonth; label: string }[] = [
  { key: "activeAtStart", label: "Active on the 1st" },
  { key: "hiatusAtStart", label: "On hiatus on the 1st" },
  { key: "joined", label: "Joined" },
  { key: "churned", label: "Left" },
  { key: "cameBack", label: "Came back" },
  { key: "wentOnHiatus", label: "Went on hiatus" },
  { key: "backFromHiatus", label: "Back from hiatus" },
];

/**
 * Membership revenue now (from Stripe, with paused subscriptions split into hiatus and program coverage) and membership
 * movement per month (from the Hub's membership timeline, on people). Payment data is service role only, read after the
 * permission check. How it counts: docs/architecture/REVENUE_INSIGHT.md.
 */
export default async function RevenuePage() {
  await requirePermission("analytics.revenue.read");
  const { now, inProgramNow, movement, names } = await loadRevenueInsight(getServiceRepos());
  const { months, trailing } = movement;
  const withPeople = months.filter((m) => m.departures.length > 0 || m.returns.length > 0);
  const name = (id: string) => names[id] ?? "A removed member";

  return (
    <div className="min-h-screen bg-canvas dark:bg-slate-950">
      <header className="border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
        <div className="container mx-auto px-6 py-4">
          <Link href="/admin" className="text-plum-600 hover:text-plum-700 dark:text-plum-400 text-sm mb-2 inline-block">
            ← Back to Dashboard
          </Link>
          <h1 className="text-2xl font-bold text-slate-800 dark:text-slate-100">Revenue &amp; Churn</h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
            Who pays for the membership, what it brings in each month, and who joined, left and came back. Money figures
            are Stripe subscription prices, before fees and expenses; profit and loss belong in the bookkeeping.
          </p>
        </div>
      </header>

      <main className="container mx-auto px-6 py-8 space-y-8">
        <section aria-labelledby="now-heading" className="space-y-4">
          <h2 id="now-heading" className="text-base font-semibold text-slate-800 dark:text-slate-100">
            Now
          </h2>
          <div className="@container">
            <div className="grid grid-cols-1 @pair:grid-cols-2 @columns:grid-cols-3 gap-4">
              <StatCard value={String(now.payingMembers)} label="Paying for the membership" sub={`${money(now.payingMrrCents)} a month`} />
              <StatCard value={String(now.hiatusMembers)} label="Membership paused for a hiatus" sub={`${money(now.hiatusMrrCents)} a month listed, not collected`} />
              <StatCard value={String(inProgramNow)} label="Membership included in a program" sub={`${plural(now.programPausedMembers, "Stripe membership")} paused meanwhile`} />
              <StatCard value={String(now.paymentPlans)} label="Payment plans running" sub={`${money(now.paymentPlanMrrCents)} a month in instalments that end`} />
              <StatCard value={money(now.stripeMrrCents)} label="What Stripe shows as MRR" sub={plural(now.stripeSubscriptions, "active subscription")} />
            </div>
          </div>
          <p className="text-sm text-slate-600 dark:text-slate-400" data-testid="stripe-difference">
            {`Stripe counts every active subscription as recurring revenue, so its figure also includes the paused memberships (${money(now.hiatusMrrCents + now.programPausedMrrCents + now.unexplainedPausedMrrCents)}), which are not charged, and the retreat, course and program payment plans (${money(now.paymentPlanMrrCents)}), which end on their own.`}
          </p>
          {now.unexplainedPausedMembers > 0 ? (
            <p className="text-sm text-amber-700 dark:text-amber-400" data-testid="unexplained-pauses">
              {`${plural(now.unexplainedPausedMembers, "Stripe membership is", "Stripe memberships are")} paused with neither a hiatus nor a program recorded in the Hub (${money(now.unexplainedPausedMrrCents)} a month listed). Worth a look.`}
            </p>
          ) : null}
        </section>

        <section aria-labelledby="churn-heading" className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-6 space-y-1">
          <h2 id="churn-heading" className="text-base font-semibold text-slate-800 dark:text-slate-100">
            Churn over the last 12 months
          </h2>
          <p className="text-3xl font-bold text-plum-600 dark:text-plum-400 tabular-nums" data-testid="trailing-churn">
            {percent(trailing.rate)}
          </p>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            {`${plural(trailing.churned, "member")} left from ${monthLabel(trailing.from)} to ${monthLabel(trailing.to)}, out of ${trailing.averageActive.toFixed(1)} active on an average month.`}
          </p>
        </section>

        <section aria-labelledby="months-heading" className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800">
            <h2 id="months-heading" className="text-base font-semibold text-slate-800 dark:text-slate-100">
              Month by month
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Eastern calendar months, from each member&apos;s membership timeline. Staff are left out.
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 dark:bg-slate-800/50 text-left text-xs text-slate-500 dark:text-slate-400">
                <tr>
                  <th scope="col" className="px-4 py-2 font-medium">Month</th>
                  {MONTH_COLUMNS.map((c) => (
                    <th key={c.key} scope="col" className="px-4 py-2 font-medium text-right">
                      {c.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 tabular-nums">
                {months.map((m) => (
                  <tr key={m.month}>
                    <th scope="row" className="px-4 py-2 text-left font-medium text-slate-700 dark:text-slate-200">
                      {m.partial ? `${monthLabel(m.month)} (to date)` : monthLabel(m.month)}
                    </th>
                    {MONTH_COLUMNS.map((c) => (
                      <td key={c.key} className="px-4 py-2 text-right">
                        {String(m[c.key])}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section aria-labelledby="people-heading" className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-6 space-y-3">
          <h2 id="people-heading" className="text-base font-semibold text-slate-800 dark:text-slate-100">
            Who left and who came back
          </h2>
          {withPeople.length === 0 ? (
            <p className="text-sm text-slate-500 dark:text-slate-400">Nobody left or came back in these months.</p>
          ) : (
            withPeople.map((m) => (
              <details key={m.month} className="rounded-lg border border-slate-200 dark:border-slate-800">
                <summary className="cursor-pointer px-4 py-2 text-sm font-medium text-slate-700 dark:text-slate-200">
                  {`${monthLabel(m.month)}: ${m.departures.length} left, ${m.returns.length} came back`}
                </summary>
                <ul className="px-4 pb-3 space-y-1 text-sm">
                  {m.departures.map((d) => (
                    <li key={`left-${d.memberId}-${d.at}`}>
                      <MemberLink id={d.memberId} name={name(d.memberId)} />
                      {` left${d.from === "hiatus" ? " at the end of a hiatus" : ""} on ${formatDateInZone(d.at, ORG_TIMEZONE)}`}
                    </li>
                  ))}
                  {m.returns.map((r) => (
                    <li key={`back-${r.memberId}-${r.at}`}>
                      <MemberLink id={r.memberId} name={name(r.memberId)} />
                      {` came back on ${formatDateInZone(r.at, ORG_TIMEZONE)} after ${plural(r.daysAway, "day")} away`}
                    </li>
                  ))}
                </ul>
              </details>
            ))
          )}
        </section>

        <section aria-labelledby="how-heading" className="text-sm text-slate-600 dark:text-slate-400 space-y-2">
          <h2 id="how-heading" className="text-base font-semibold text-slate-800 dark:text-slate-100">
            How these are counted
          </h2>
          <ul className="list-disc pl-5 space-y-1">
            <li>
              A member is active while she has the membership, a gift, or a program that includes membership (The Ready
              Writer, the Self-Editing Academy). Moving from the membership into such a program, and back, is not leaving.
            </li>
            <li>
              A hiatus is not leaving: it is counted when it starts and ends. A member who leaves from a hiatus is counted
              as leaving the day the hiatus ends. A break shorter than {GAP_GRACE_DAYS} days is not leaving either.
            </li>
            <li>Retreat, course and program payment plans are not the membership: one ending is not churn.</li>
            <li>
              The yearly churn is the members who left over the 12 complete months, divided by the average number active on
              the 1st of those months.
            </li>
            <li>
              A paused Stripe membership is either a hiatus or a program that includes membership; which one comes from the
              Hub&apos;s program enrollments. Revenue is each subscription&apos;s current price per month (a yearly plan
              counts a twelfth), after a lasting discount.
            </li>
          </ul>
        </section>
      </main>
    </div>
  );
}

function MemberLink({ id, name }: { id: string; name: string }) {
  return (
    <Link href={`/admin/members/${id}`} className="text-plum-600 hover:text-plum-700 dark:text-plum-400 hover:underline">
      {name}
    </Link>
  );
}

function StatCard({ value, label, sub }: { value: string; label: string; sub?: string }) {
  return (
    <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-6 text-center">
      <div className="text-3xl font-bold text-plum-600 dark:text-plum-400 tabular-nums">{value}</div>
      <div className="text-sm font-medium text-slate-700 dark:text-slate-300 mt-1">{label}</div>
      {sub && <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">{sub}</div>}
    </div>
  );
}
