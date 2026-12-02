import type { Metadata } from "next";
import Link from "next/link";
import MemberBreakdownSentence from "@/components/MemberBreakdownSentence";
import { loadMemberBreakdown } from "@/lib/active-member-breakdown-loader";
import { requirePermission } from "@/lib/admin-auth";
import { ORG_TIMEZONE } from "@/lib/config";
import { getServiceRepos } from "@/lib/data/server";
import { formatDateInZone } from "@/lib/formatters";
import { formatCents } from "@/lib/member-transactions";
import { GAP_GRACE_DAYS, type MovementMonth, type TrailingChurn } from "@/lib/membership-movement";
import type { DollarChurn, DollarMovement, MemberChurn, MemberChurnMonth } from "@/lib/recurring-revenue";
import { planStandingSummary, type PaymentPlanSummary, type RevenueNow } from "@/lib/revenue-metrics";
import { loadRevenueInsight } from "@/lib/revenue-metrics-loader";
import type { CashMonth, PaymentCoverage, RevenueRetention } from "@/lib/revenue-retention";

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

/** The label on every figure spread over the service period, so nobody compares it with the books (kept on cash) and thinks it wrong. */
const SPREAD_BASIS = "Spread over the time the service is delivered, not cash received: a program's full price is shared evenly over its cohort's months, paid yet or not. The books are kept on cash, so these won't match them.";

/** "May 1, 2025" for `2025-05`. */
const firstOf = (month: string) =>
  new Intl.DateTimeFormat("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" }).format(new Date(`${month}-01T12:00:00Z`));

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
  const repos = getServiceRepos();
  const [{ now, inProgramNow, movement, memberChurn, dollarChurn, unknownPlanTotals, cashByMonth, paymentPlans, retention, coverage, names }, breakdown] = await Promise.all([
    loadRevenueInsight(repos),
    loadMemberBreakdown(repos),
  ]);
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
            are before fees and expenses; profit and loss belong in the bookkeeping. Each section says whether its figures
            are cash received or spread over the time the service is delivered.
          </p>
        </div>
      </header>

      <main className="container mx-auto px-6 py-8 space-y-8">
        <section aria-labelledby="now-heading" className="space-y-4">
          <h2 id="now-heading" className="text-base font-semibold text-slate-800 dark:text-slate-100">
            Now
          </h2>
          <MemberBreakdownSentence breakdown={breakdown} />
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
            {`Stripe counts every active subscription as recurring revenue, so its figure also includes the paused memberships (${money(now.hiatusMrrCents + now.programPausedMrrCents + now.coveredPausedMrrCents + now.unexplainedPausedMrrCents)}: on hiatus, covered by a program, or comped), which are not charged, and the retreat, course and program payment plans (${money(now.paymentPlanMrrCents)}), which end on their own.`}
          </p>
          <UnexplainedPauses now={now} />
          <PaymentPlans summary={paymentPlans} />
        </section>

        <ChurnSection memberChurn={memberChurn} dollarChurn={dollarChurn} trailing={trailing} />

        <ChurnMonths memberChurn={memberChurn} dollarChurn={dollarChurn} />

        <PaymentsSection retention={retention} coverage={coverage} trailing={trailing} cashByMonth={cashByMonth} />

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
              A member is active while she has the membership (through Kajabi or paid directly in Stripe), sponsored access (comped or gifted), or a program that includes membership (The Ready
              Writer, the Self-Editing Academy). Moving from the membership into such a program, and back, is not leaving.
            </li>
            <li>
              A hiatus is not leaving: it is counted when it starts and ends. A member who leaves from a hiatus is counted
              as leaving the day the hiatus ends. A break shorter than {GAP_GRACE_DAYS} days is not leaving either.
            </li>
            <li>Retreat, course and program payment plans are not the membership: one ending is not churn.</li>
            <li>
              Gross member churn is the members who left over those active on the 1st of the period. Net member churn takes
              off the members who came back. New members are growth, shown apart, and not netted. The lifetime value estimate
              uses the yearly churn on the average number active on the 1st of each month.
            </li>
            <li>
              Dollar churn is on what each member is worth a month: the price of the membership she paid for that month,
              after a lasting discount; while a program that includes membership covers her, the program&apos;s full price
              spread evenly over the cohort&apos;s months, so an upgrade shows as expansion. On hiatus, comped, or paused
              with nothing paid, she is worth nothing. Retreat and course payment plans are not counted.
            </li>
            <li data-testid="spread-explained">
              A program&apos;s full price is what was charged for a payment in full, or the plan&apos;s price for each
              instalment times the number of instalments, less refunds. A missed instalment is money owed (the billing
              reconciliation&apos;s Payment plans tab follows it), not a member worth less. The cohort&apos;s length is
              rounded to whole months (six months and a few days is six), and each month gets an equal share, from the
              cohort&apos;s first day. This is spread over the time the service is delivered (accrual), not cash received;
              net revenue retention, lifetime value and cash collected are cash.
              {unknownPlanTotals > 0
                ? ` ${plural(unknownPlanTotals, "program payment plan has", "program payment plans have")} no known number of instalments, so only what has been paid on ${unknownPlanTotals === 1 ? "it" : "them"} is counted.`
                : ""}
            </li>
            <li>
              Gross dollar churn is what was lost (members who left) and contraction (going on hiatus, paying less), over
              what members were worth on the 1st. Net dollar churn also takes off expansion (paying more) and reactivation
              (back from a hiatus, or came back). Each member&apos;s change in a month is one of these, or new, so the value
              on the 1st, plus new, expansion and reactivation, less lost and contraction, is the value at the end.
            </li>
            <li>
              A membership payment counts from the day it was made until the period it paid for ends, plus {GAP_GRACE_DAYS}{" "}
              days for a card Stripe retries.
            </li>
            <li>
              A paused Stripe membership is either a hiatus or a program that includes membership; which one comes from the
              Hub&apos;s hiatuses and program enrollments. One with neither is explained by a membership comp (in the billing
              reconciliation) or sponsored access when the Hub records one; the rest are counted here and listed by
              person in the billing reconciliation. Revenue is each subscription&apos;s current price per month (a yearly plan
              counts a twelfth), after a lasting discount.
            </li>
          </ul>
        </section>
      </main>
    </div>
  );
}

/** What people actually paid: net revenue retention, lifetime value per join year, the estimate, and whether payments are all in Stripe. */
function PaymentsSection({ retention, coverage, trailing, cashByMonth }: { retention: RevenueRetention; coverage: PaymentCoverage; trailing: TrailingChurn; cashByMonth: CashMonth[] }) {
  const { nrr, cohorts, estimate } = retention;
  const kajabiMissing = coverage.kajabiOneTime - coverage.kajabiOneTimeInStripe;
  return (
    <section aria-labelledby="payments-heading" className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-6 space-y-5">
      <div>
        <h2 id="payments-heading" className="text-base font-semibold text-slate-800 dark:text-slate-100">
          From what members paid
        </h2>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5" data-testid="cash-basis">
          From payments received (cash): Stripe payments that went through, less refunds, for everything: membership, courses, programs and retreats. Staff are left out.
        </p>
      </div>

      <div className="@container">
        <div className="grid grid-cols-1 @pair:grid-cols-2 gap-4">
          <div data-testid="nrr">
            <div className="text-sm font-medium text-slate-700 dark:text-slate-300">Net revenue retention</div>
            <div className="text-3xl font-bold text-plum-600 dark:text-plum-400 tabular-nums">{percent(nrr.rate)}</div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {`The ${plural(nrr.cohort, "member")} on ${monthLabel(nrr.since)} 1 paid ${money(nrr.lastYearCents)} in the 12 months since, against ${money(nrr.priorYearCents)} in the 12 before. Above 100% means they spend more than they did, upgrades included.`}
            </p>
          </div>
          <div data-testid="ltv-estimate">
            <div className="text-sm font-medium text-slate-700 dark:text-slate-300">Lifetime value, estimated</div>
            <div className="text-3xl font-bold text-plum-600 dark:text-plum-400 tabular-nums">{estimate.estimateCents === null ? "—" : money(estimate.estimateCents)}</div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {estimate.monthlyRevenuePerActiveCents === null || estimate.monthlyChurn === null
                ? "Not enough history to estimate."
                : `An estimate: ${money(estimate.monthlyRevenuePerActiveCents)} a month per active member, over the ${percent(estimate.monthlyChurn)} who leave in a month (${plural(trailing.churned, "member")} in the last 12 months).`}
            </p>
          </div>
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <caption className="text-left text-sm font-medium text-slate-700 dark:text-slate-300 pb-2">Lifetime value so far, by the year members first joined</caption>
          <thead className="bg-slate-50 dark:bg-slate-800/50 text-left text-xs text-slate-500 dark:text-slate-400">
            <tr>
              <th scope="col" className="px-4 py-2 font-medium">Joined in</th>
              <th scope="col" className="px-4 py-2 font-medium text-right">Members</th>
              <th scope="col" className="px-4 py-2 font-medium text-right">Still members</th>
              <th scope="col" className="px-4 py-2 font-medium text-right">Paid on average</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800 tabular-nums">
            {cohorts.length === 0 ? (
              <tr>
                <td colSpan={4} className="px-4 py-3 text-slate-500 dark:text-slate-400">
                  No members yet.
                </td>
              </tr>
            ) : (
              cohorts.map((c) => (
                <tr key={c.year}>
                  <th scope="row" className="px-4 py-2 text-left font-medium text-slate-700 dark:text-slate-200">
                    {c.recent ? `${c.year} (still early)` : String(c.year)}
                  </th>
                  <td className="px-4 py-2 text-right">{c.people}</td>
                  <td className="px-4 py-2 text-right">{c.stillMembers}</td>
                  <td className="px-4 py-2 text-right">{money(c.averageCents)}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">Members who joined recently, and those still members, are still paying: their figures will grow.</p>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-sm" data-testid="cash-by-month">
          <caption className="text-left text-sm font-medium text-slate-700 dark:text-slate-300 pb-2">Cash collected by month, to compare with the books</caption>
          <thead className="bg-slate-50 dark:bg-slate-800/50 text-left text-xs text-slate-500 dark:text-slate-400">
            <tr>
              <th scope="col" className="px-4 py-2 font-medium">Month</th>
              <th scope="col" className="px-4 py-2 font-medium text-right">Collected</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800 tabular-nums">
            {cashByMonth.map((m) => (
              <tr key={m.month}>
                <th scope="row" className="px-4 py-2 text-left font-medium text-slate-700 dark:text-slate-200">
                  {m.partial ? `${monthLabel(m.month)} (to date)` : monthLabel(m.month)}
                </th>
                <td className="px-4 py-2 text-right">{money(m.cents)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
          Every Stripe payment that went through in the Eastern month, less refunds, for every product and customer (staff and payments matching no member included). Money taken outside Stripe is not here.
        </p>
      </div>

      <p className="text-xs text-slate-500 dark:text-slate-400" data-testid="payment-coverage">
        {`${money(coverage.matchedCents)} of payments are matched to a member${coverage.unmatchedCents !== 0 ? `; ${money(coverage.unmatchedCents)} from ${plural(coverage.unmatchedCustomers, "Stripe customer")} matches no member and is left out` : ""}${coverage.notMemberCustomers > 0 ? `; ${money(coverage.notMemberCents)} from ${plural(coverage.notMemberCustomers, "Stripe customer")} staff set aside as not members is left out too` : ""}. `}
        {kajabiMissing > 0
          ? `${kajabiMissing} of ${coverage.kajabiOneTime} priced Kajabi one-time purchases in the last two years have no Stripe payment: money paid outside Stripe is not counted here.`
          : `Every priced Kajabi one-time purchase in the last two years (${coverage.kajabiOneTime}) has its Stripe payment. Money paid outside both Kajabi and Stripe is not counted.`}
        {coverage.unmatchedCents !== 0 && <> <Link href="/admin/hygiene/unmatched-stripe" className="underline hover:text-plum-600">Map the unmatched customers to members →</Link></>}
      </p>
    </section>
  );
}

/** One line for the paused memberships nothing in the Hub explains: how many and what they list, and where the people are listed. */
function UnexplainedPauses({ now }: { now: RevenueNow }) {
  const n = now.unexplainedPausedMembers;
  if (n === 0) return null;
  return (
    <p className="text-sm text-slate-600 dark:text-slate-400" data-testid="unexplained-pauses">
      {`The membership figures above leave out ${plural(n, "paused membership")} (${money(now.unexplainedPausedMrrCents)} a month listed) with no hiatus, program or comp recorded. `}
      <Link href="/admin/hygiene/reconciliation" className="underline hover:text-plum-600">
        See who in the billing reconciliation →
      </Link>
    </p>
  );
}

/** The running payment plans in total and by the month they end; each plan, with whose it is, is on the billing reconciliation's Payment plans tab. */
function PaymentPlans({ summary }: { summary: PaymentPlanSummary }) {
  if (summary.running === 0) return null;
  const unknown = summary.unknownTotal > 0 ? ` (not counting ${plural(summary.unknownTotal, "plan")} with no known number of instalments)` : "";
  return (
    <div className="space-y-2" data-testid="payment-plans">
      <p className="text-sm text-slate-700 dark:text-slate-300">
        {`${plural(summary.running, "payment plan")} running, ${money(summary.monthlyCents)} a month, with ${money(summary.stillToComeCents)} still to come${unknown}. `}
        <span data-testid="payment-plans-standing" className={summary.behind > 0 ? "font-medium text-amber-700 dark:text-amber-400" : undefined}>
          {planStandingSummary(summary)}
        </span>{" "}
        <Link href="/admin/hygiene/reconciliation/payment-plans" className="underline text-plum-600 hover:text-plum-700 dark:text-plum-400">
          See each plan →
        </Link>
      </p>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <caption className="text-left text-sm font-medium text-slate-700 dark:text-slate-300 pb-2">When the payment plan money stops (not counted as recurring revenue)</caption>
          <thead className="bg-slate-50 dark:bg-slate-800/50 text-left text-xs text-slate-500 dark:text-slate-400">
            <tr>
              <th scope="col" className="px-4 py-2 font-medium">Last instalment</th>
              <th scope="col" className="px-4 py-2 font-medium text-right">Plans</th>
              <th scope="col" className="px-4 py-2 font-medium text-right">A month</th>
              <th scope="col" className="px-4 py-2 font-medium text-right">Still to come</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800 tabular-nums">
            {summary.byEndMonth.map((m) => (
              <tr key={m.month ?? "unknown"}>
                <th scope="row" className="px-4 py-2 text-left font-medium text-slate-700 dark:text-slate-200">{m.month ? monthLabel(m.month) : "Not set in Stripe or Kajabi"}</th>
                <td className="px-4 py-2 text-right">{m.plans}</td>
                <td className="px-4 py-2 text-right">{money(m.monthlyCents)}</td>
                <td className="px-4 py-2 text-right">{m.month ? money(m.stillToComeCents) : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** A rate that can be negative, with its sign: "−2.0%". */
const signedPercent = (rate: number | null) => (rate === null ? "—" : rate < 0 ? `−${percent(-rate)}` : percent(rate));

/** Gross and net churn, members and dollars, over the 12 complete months. */
function ChurnSection({ memberChurn, dollarChurn, trailing }: { memberChurn: { trailing: MemberChurn & { from: string; to: string } }; dollarChurn: DollarChurn; trailing: TrailingChurn }) {
  const m = memberChurn.trailing;
  const d = dollarChurn.trailing;
  const period = `${monthLabel(m.from)} to ${monthLabel(m.to)}`;
  return (
    <section aria-labelledby="churn-heading" className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-6 space-y-4">
      <div>
        <h2 id="churn-heading" className="text-base font-semibold text-slate-800 dark:text-slate-100">
          Churn over the last 12 months
        </h2>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">{`${period}. Staff are left out.`}</p>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5" data-testid="spread-basis">{`Dollar figures: ${SPREAD_BASIS}`}</p>
      </div>
      <div className="@container">
        <div className="grid grid-cols-1 @pair:grid-cols-2 @columns:grid-cols-4 gap-4">
          <ChurnFigure testId="member-gross" label="Members, gross" rate={signedPercent(m.grossRate)} sub={`${plural(m.left, "member")} left, of ${m.activeAtStart} active on ${firstOf(m.from)}`} />
          <ChurnFigure testId="member-net" label="Members, net" rate={signedPercent(m.netRate)} sub={`${m.left} left, less ${m.cameBack} who came back`} />
          <ChurnFigure
            testId="dollar-gross"
            label="Dollars, gross"
            rate={signedPercent(d.grossRate)}
            sub={`${money(d.lostCents)} lost and ${money(d.contractionCents)} contraction a month, of ${money(d.startCents)} a month on ${firstOf(d.from)}`}
          />
          <ChurnFigure
            testId="dollar-net"
            label="Dollars, net"
            rate={signedPercent(d.netRate)}
            sub={`Less ${money(d.expansionCents)} expansion and ${money(d.reactivationCents)} reactivation a month`}
          />
        </div>
      </div>
      <p className="text-sm text-slate-600 dark:text-slate-400" data-testid="churn-growth">
        {`New members are growth, not netted: ${plural(m.joined, "member")} joined, bringing ${money(d.newCents)} a month. Members were worth ${money(d.endCents)} a month on ${firstOf(shiftLabel(d.to))}.`}
      </p>
      {d.netRate !== null && d.netRate < 0 ? (
        <p className="text-sm text-emerald-700 dark:text-emerald-400" data-testid="dollar-net-negative">
          Net dollar churn is below zero: members who stayed, upgraded or came back added more than those who left or paused took away.
        </p>
      ) : null}
      {m.netRate !== null && m.netRate < 0 ? (
        <p className="text-sm text-emerald-700 dark:text-emerald-400" data-testid="member-net-negative">
          Net member churn is below zero: more members came back than left.
        </p>
      ) : null}
      <p className="text-xs text-slate-500 dark:text-slate-400">
        On the average month instead (what the lifetime value estimate uses):{" "}
        <span className="font-medium tabular-nums" data-testid="trailing-churn">
          {percent(trailing.rate)}
        </span>
        {`, ${plural(trailing.churned, "member")} who left out of ${trailing.averageActive.toFixed(1)} active on an average month.`}
      </p>
    </section>
  );
}

/** The month after `YYYY-MM`. */
const shiftLabel = (month: string) => {
  const [y, m] = month.split("-").map(Number);
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
};

function ChurnFigure({ testId, label, rate, sub }: { testId: string; label: string; rate: string; sub: string }) {
  return (
    <div data-testid={testId}>
      <div className="text-sm font-medium text-slate-700 dark:text-slate-300">{label}</div>
      <div className="text-3xl font-bold text-plum-600 dark:text-plum-400 tabular-nums">{rate}</div>
      <p className="text-xs text-slate-500 dark:text-slate-400">{sub}</p>
    </div>
  );
}

const DOLLAR_COLUMNS: { key: keyof DollarMovement; label: string }[] = [
  { key: "startCents", label: "Worth on the 1st" },
  { key: "newCents", label: "New" },
  { key: "expansionCents", label: "Expansion" },
  { key: "reactivationCents", label: "Reactivation" },
  { key: "lostCents", label: "Lost" },
  { key: "contractionCents", label: "Contraction" },
  { key: "endCents", label: "Worth at the end" },
];

/** Gross and net churn per month, members and dollars, with the trailing 12 months, so a swing can be read. */
function ChurnMonths({ memberChurn, dollarChurn }: { memberChurn: { months: MemberChurnMonth[]; trailing: MemberChurn & { from: string; to: string } }; dollarChurn: DollarChurn }) {
  const rows = memberChurn.months.map((m, i) => ({ label: m.partial ? `${monthLabel(m.month)} (to date)` : monthLabel(m.month), member: m as MemberChurn, dollars: dollarChurn.months[i] as DollarMovement | undefined }));
  rows.push({ label: "Last 12 months", member: memberChurn.trailing, dollars: dollarChurn.trailing });
  return (
    <section aria-labelledby="churn-months-heading" className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
      <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800">
        <h2 id="churn-months-heading" className="text-base font-semibold text-slate-800 dark:text-slate-100">
          Gross and net churn, month by month
        </h2>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
          Members, then what they are worth a month. Worth on the 1st, plus new, expansion and reactivation, less lost and contraction, is the worth at the end.
        </p>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5" data-testid="spread-basis-months">{`Dollar columns: ${SPREAD_BASIS}`}</p>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm" data-testid="churn-months">
          <thead className="bg-slate-50 dark:bg-slate-800/50 text-left text-xs text-slate-500 dark:text-slate-400">
            <tr>
              <th scope="col" className="px-3 py-2 font-medium">Month</th>
              <th scope="col" className="px-3 py-2 font-medium text-right">Active on the 1st</th>
              <th scope="col" className="px-3 py-2 font-medium text-right">Left</th>
              <th scope="col" className="px-3 py-2 font-medium text-right">Came back</th>
              <th scope="col" className="px-3 py-2 font-medium text-right">Gross</th>
              <th scope="col" className="px-3 py-2 font-medium text-right">Net</th>
              {DOLLAR_COLUMNS.map((c) => (
                <th key={c.key} scope="col" className="px-3 py-2 font-medium text-right">
                  {c.label}
                </th>
              ))}
              <th scope="col" className="px-3 py-2 font-medium text-right">Gross $</th>
              <th scope="col" className="px-3 py-2 font-medium text-right">Net $</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800 tabular-nums">
            {rows.map((r) => (
              <tr key={r.label}>
                <th scope="row" className="px-3 py-2 text-left font-medium text-slate-700 dark:text-slate-200 whitespace-nowrap">{r.label}</th>
                <td className="px-3 py-2 text-right">{r.member.activeAtStart}</td>
                <td className="px-3 py-2 text-right">{r.member.left}</td>
                <td className="px-3 py-2 text-right">{r.member.cameBack}</td>
                <td className="px-3 py-2 text-right">{signedPercent(r.member.grossRate)}</td>
                <td className="px-3 py-2 text-right">{signedPercent(r.member.netRate)}</td>
                {DOLLAR_COLUMNS.map((c) => (
                  <td key={c.key} className="px-3 py-2 text-right">
                    {r.dollars ? money(r.dollars[c.key] as number) : "—"}
                  </td>
                ))}
                <td className="px-3 py-2 text-right">{signedPercent(r.dollars?.grossRate ?? null)}</td>
                <td className="px-3 py-2 text-right">{signedPercent(r.dollars?.netRate ?? null)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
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
