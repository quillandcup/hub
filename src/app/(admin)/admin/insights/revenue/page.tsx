import type { Metadata } from "next";
import Link from "next/link";
import { requirePermission } from "@/lib/admin-auth";
import { ORG_TIMEZONE } from "@/lib/config";
import { getServiceRepos } from "@/lib/data/server";
import { formatDateInZone } from "@/lib/formatters";
import { formatCents } from "@/lib/member-transactions";
import { PLAN_SWITCH_DAYS, type BillingState, type RevenueMonth } from "@/lib/revenue-metrics";
import { loadRevenueInsight, type RevenuePerson } from "@/lib/revenue-metrics-loader";

export const maxDuration = 60;

export const metadata: Metadata = {
  title: "Revenue & Churn",
};

const money = (cents: number) => formatCents(cents, "usd");
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** "November 2026" for `2026-11`. */
const monthLabel = (month: string) =>
  new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${month}-15T12:00:00Z`));

const FROM_LABEL: Record<BillingState, string> = {
  paying: "while paying",
  hiatus: "from hiatus",
  free: "from a trial or free period",
};

function churnCell(month: RevenueMonth) {
  if (month.churnRate === null) return "—";
  return `${(month.churnRate * 100).toFixed(1)}% (${month.leftPaying} of ${month.payingAtStart})`;
}

/**
 * Membership revenue and churn from the Stripe data we import, counted so that members on hiatus (collection paused)
 * and plan switches don't inflate the numbers the way Stripe's Billing analytics does. Payment data is service role
 * only, read after the permission check. How it counts: src/lib/revenue-metrics.ts.
 */
export default async function RevenuePage() {
  await requirePermission("analytics.revenue.read");
  const data = await loadRevenueInsight(getServiceRepos());
  const { now, months, people } = data;
  const departed = months.filter((m) => m.departures.length > 0);

  return (
    <div className="min-h-screen bg-canvas dark:bg-slate-950">
      <header className="border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
        <div className="container mx-auto px-6 py-4">
          <Link href="/admin" className="text-plum-600 hover:text-plum-700 dark:text-plum-400 text-sm mb-2 inline-block">
            ← Back to Dashboard
          </Link>
          <h1 className="text-2xl font-bold text-slate-800 dark:text-slate-100">Revenue &amp; Churn</h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
            Who is paying for the membership, what it brings in each month, and who left. These are Stripe subscription
            figures, before fees and expenses; profit and loss belong in the bookkeeping.
          </p>
        </div>
      </header>

      <main className="container mx-auto px-6 py-8 space-y-8">
        <section aria-labelledby="now-heading" className="space-y-4">
          <h2 id="now-heading" className="text-base font-semibold text-slate-800 dark:text-slate-100">
            Now
          </h2>
          <div className="@container">
            <div className="grid grid-cols-1 @pair:grid-cols-2 @columns:grid-cols-4 gap-4">
              <StatCard value={String(now.payingMembers)} label="Paying members" sub="membership charged each period" />
              <StatCard value={money(now.payingMrrCents)} label="Paying membership revenue" sub="per month" />
              <StatCard value={String(now.hiatusMembers)} label="On hiatus" sub={`payments paused; ${money(now.hiatusMrrCents)} a month listed, not collected`} />
              <StatCard value={money(now.stripeMrrCents)} label="What Stripe shows as MRR" sub={plural(now.stripeSubscriptions, "active subscription")} />
            </div>
          </div>
          <p className="text-sm text-slate-600 dark:text-slate-400" data-testid="stripe-difference">
            Stripe counts every active subscription, so its figure also includes the {plural(now.hiatusMembers, "member")} on hiatus (
            {money(now.hiatusMrrCents)}), whose payments are paused
            {now.otherSubscriptions > 0 ? (
              <>
                , and {plural(now.otherSubscriptions, "event or program payment plan")} ({money(now.otherMrrCents)}), which end on their own
              </>
            ) : null}
            .
          </p>
        </section>

        <section aria-labelledby="months-heading" className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800">
            <h2 id="months-heading" className="text-base font-semibold text-slate-800 dark:text-slate-100">
              Churn by month
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Eastern calendar months. A member leaves when her last membership subscription ends. Churn is the members who
              left while paying, out of those paying on the first; with this few members one or two departures move it a lot,
              so the counts are next to it.
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 dark:bg-slate-800/50 text-left text-xs text-slate-500 dark:text-slate-400">
                <tr>
                  <th scope="col" className="px-4 py-2 font-medium">Month</th>
                  <th scope="col" className="px-4 py-2 font-medium text-right">Paying on the 1st</th>
                  <th scope="col" className="px-4 py-2 font-medium text-right">Joined</th>
                  <th scope="col" className="px-4 py-2 font-medium text-right">Left while paying</th>
                  <th scope="col" className="px-4 py-2 font-medium text-right">Left from hiatus</th>
                  <th scope="col" className="px-4 py-2 font-medium text-right">Left from a trial</th>
                  <th scope="col" className="px-4 py-2 font-medium text-right">Plan switches</th>
                  <th scope="col" className="px-4 py-2 font-medium text-right">Churn</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 tabular-nums">
                {months.map((m) => (
                  <tr key={m.month}>
                    <th scope="row" className="px-4 py-2 text-left font-medium text-slate-700 dark:text-slate-200">
                      {monthLabel(m.month)}
                      {m.partial ? <span className="text-xs font-normal text-slate-500 dark:text-slate-400">{" "}(to date)</span> : null}
                    </th>
                    <td className="px-4 py-2 text-right">{m.payingAtStart}</td>
                    <td className="px-4 py-2 text-right">{m.joined}</td>
                    <td className="px-4 py-2 text-right">{m.leftPaying}</td>
                    <td className="px-4 py-2 text-right">{m.leftHiatus}</td>
                    <td className="px-4 py-2 text-right">{m.leftFree}</td>
                    <td className="px-4 py-2 text-right">{m.planSwitches}</td>
                    <td className="px-4 py-2 text-right">{churnCell(m)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section aria-labelledby="left-heading" className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-6 space-y-3">
          <h2 id="left-heading" className="text-base font-semibold text-slate-800 dark:text-slate-100">
            Who left
          </h2>
          {departed.length === 0 ? (
            <p className="text-sm text-slate-500 dark:text-slate-400">Nobody left in these months.</p>
          ) : (
            departed.map((m) => (
              <details key={m.month} className="rounded-lg border border-slate-200 dark:border-slate-800">
                <summary className="cursor-pointer px-4 py-2 text-sm font-medium text-slate-700 dark:text-slate-200">
                  {monthLabel(m.month)}: {plural(m.departures.length, "member")} left
                </summary>
                <ul className="px-4 pb-3 space-y-1 text-sm">
                  {m.departures.map((d) => (
                    <li key={`${d.customerId}-${d.endedAt}`}>
                      <PersonName person={people[d.customerId]} /> left {FROM_LABEL[d.from]} on {formatDateInZone(d.endedAt, ORG_TIMEZONE)}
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
            <li>Only the membership counts. Event and program payment plans are left out of the paying figures.</li>
            <li>
              Revenue is each subscription&apos;s current price per month (a yearly plan counts a twelfth), after a lasting
              discount. Past months show counts, not revenue: Stripe keeps only today&apos;s price on a subscription.
            </li>
            <li>
              Whether someone was paying or on hiatus in a past month comes from her invoices then: paid (or still being
              collected) is paying; held as a draft, voided or marked uncollectible is a hiatus; paid with nothing is a trial
              or a free period. Stripe keeps only today&apos;s pause.
            </li>
            <li>
              A cancellation followed by a new subscription for the same Stripe customer within {PLAN_SWITCH_DAYS} days is a
              plan switch, not a member leaving and a new one joining. A member who pays under two Stripe customers is
              counted twice.
            </li>
          </ul>
        </section>
      </main>
    </div>
  );
}

function PersonName({ person }: { person: RevenuePerson | undefined }) {
  if (!person) return <span>Unknown Stripe customer</span>;
  if (!person.memberId) return <span>{person.name} <span className="text-xs text-slate-500 dark:text-slate-400">(not linked to a member)</span></span>;
  return (
    <Link href={`/admin/members/${person.memberId}`} className="text-plum-600 hover:text-plum-700 dark:text-plum-400 hover:underline">
      {person.name}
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
