import Link from "next/link";
import { ORG_TIMEZONE } from "@/lib/config";
import { formatDateInZone } from "@/lib/formatters";
import { formatCents } from "@/lib/member-transactions";
import { paidLabel } from "@/lib/revenue-metrics";
import type { PaymentPlanRow } from "@/lib/revenue-metrics-loader";

/** A running plan that has had no payment at all since it started: worth a look (an emailed invoice nobody paid, a card never set up). */
const noPaymentYet = (plan: Pick<PaymentPlanRow, "paid">) => plan.paid === 0;

/**
 * Each running retreat, course and program payment plan: whose it is, what it charges a month, how many instalments are
 * paid and when it is expected to end. A plan with no payment since it started is flagged and listed first. The
 * totals are on Revenue & Churn (docs/architecture/REVENUE_INSIGHT.md).
 */
export default function PaymentPlansTable({ plans }: { plans: PaymentPlanRow[] }) {
  const flagged = plans.filter(noPaymentYet).length;
  const rows = [...plans].sort((a, b) => Number(noPaymentYet(b)) - Number(noPaymentYet(a)));
  return (
    <div className="space-y-3">
      <h2 className="text-xl font-semibold text-slate-900 dark:text-slate-100">Payment plans</h2>
      <p className="max-w-4xl text-sm text-slate-600 dark:text-slate-400">
        Retreat, course and program payment plans running in Stripe, one row per plan, with the member it belongs to (by the linked Stripe
        customer, else by email). Instalments paid are the plan&apos;s invoices that were paid; the total comes from the Kajabi offer, or from
        when Stripe is set to end the plan. The totals are on{" "}
        <Link href="/admin/insights/revenue" className="underline text-plum-600 hover:text-plum-700 dark:text-plum-400">
          Revenue &amp; Churn
        </Link>
        .
      </p>
      {flagged > 0 ? (
        <p className="text-sm text-amber-700 dark:text-amber-400" data-testid="plans-no-payment">
          {`${flagged} ${flagged === 1 ? "plan has" : "plans have"} had no payment since ${flagged === 1 ? "it" : "they"} started.`}
        </p>
      ) : null}
      {rows.length === 0 ? (
        <p className="text-sm text-slate-500 dark:text-slate-400">No payment plans are running.</p>
      ) : (
        <div className="overflow-x-auto bg-white dark:bg-slate-900 rounded-lg border border-slate-200 dark:border-slate-800">
          <table className="w-full text-sm" data-testid="payment-plan-rows">
            <thead className="bg-slate-50 dark:bg-slate-800/50 text-left text-xs text-slate-500 dark:text-slate-400">
              <tr>
                <th scope="col" className="px-4 py-2 font-medium">Member</th>
                <th scope="col" className="px-4 py-2 font-medium">Plan</th>
                <th scope="col" className="px-4 py-2 font-medium text-right">A month</th>
                <th scope="col" className="px-4 py-2 font-medium text-right">Instalments paid</th>
                <th scope="col" className="px-4 py-2 font-medium text-right">Started</th>
                <th scope="col" className="px-4 py-2 font-medium text-right">Expected to end</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 tabular-nums">
              {rows.map((p) => (
                <tr key={p.subscriptionId} className={noPaymentYet(p) ? "bg-amber-50 dark:bg-amber-950/30" : undefined}>
                  <th scope="row" className="px-4 py-2 text-left font-medium text-slate-700 dark:text-slate-200">
                    {p.memberId && p.memberName ? (
                      <Link href={`/admin/members/${p.memberId}`} className="text-plum-600 hover:text-plum-700 dark:text-plum-400 hover:underline">
                        {p.memberName}
                      </Link>
                    ) : (
                      <span className="text-slate-500 dark:text-slate-400">No member matched</span>
                    )}
                  </th>
                  <td className="px-4 py-2">{p.name ?? "A plan with no product name"}</td>
                  <td className="px-4 py-2 text-right">{formatCents(p.monthlyCents, "usd")}</td>
                  <td className="px-4 py-2 text-right">
                    {paidLabel(p)}
                    {noPaymentYet(p) ? (
                      <span className="ml-2 inline-block rounded bg-amber-100 dark:bg-amber-900/50 px-1.5 py-0.5 text-xs font-medium text-amber-800 dark:text-amber-300">No payment since it started</span>
                    ) : null}
                  </td>
                  <td className="px-4 py-2 text-right">{p.startedAt ? formatDateInZone(p.startedAt, ORG_TIMEZONE) : "—"}</td>
                  <td className="px-4 py-2 text-right">{p.endsAt ? formatDateInZone(p.endsAt, ORG_TIMEZONE) : "Not set in Stripe or Kajabi"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
