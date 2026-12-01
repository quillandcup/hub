import Link from "next/link";
import { STATUS_CLASS } from "@/components/billing-status-class";
import type { RowStatus } from "@/lib/billing-reconciliation";
import { ORG_TIMEZONE } from "@/lib/config";
import { formatDateInZone } from "@/lib/formatters";
import { formatCents } from "@/lib/member-transactions";
import { byWhatIsOwed, owes, standingLabel, type PlanStandingKind } from "@/lib/payment-plan-standing";
import { planStandingSummary, summarizePaymentPlans } from "@/lib/revenue-metrics";
import type { PaymentPlanRow } from "@/lib/revenue-metrics-loader";

/** The Billing tab's colors for the same meaning: money owed is red, paid is green, nothing to do is grey. */
const KIND_STATUS: Record<PlanStandingKind, RowStatus> = {
  behind: "invoice_overdue",
  none_paid: "missed",
  paid_up: "paid",
  nothing_due: "not_expected",
  finished: "not_expected",
};

/**
 * Each running retreat, course and program payment plan: whose it is, whether it is paid up or behind and by how much
 * (`src/lib/payment-plan-standing.ts`), and its instalments paid, due so far and in all. Plans that owe come first,
 * the most owed first. The totals are on Revenue & Churn (docs/architecture/REVENUE_INSIGHT.md).
 */
export default function PaymentPlansTable({ plans }: { plans: PaymentPlanRow[] }) {
  const summary = summarizePaymentPlans(plans, ORG_TIMEZONE);
  const rows = byWhatIsOwed(plans);
  return (
    <div className="space-y-3">
      <h2 className="text-xl font-semibold text-slate-900 dark:text-slate-100">Payment plans</h2>
      <p className="max-w-4xl text-sm text-slate-600 dark:text-slate-400">
        Retreat, course and program payment plans running in Stripe, one row per plan, with the member it belongs to (by the linked Stripe
        customer, else by email). A payment is due once its invoice is past its due date (an emailed invoice gives the member a few days); one
        Stripe should have sent by the plan&apos;s schedule and hasn&apos;t counts too. The total comes from the Kajabi offer, or from when
        Stripe is set to end the plan. The totals are on{" "}
        <Link href="/admin/insights/revenue" className="underline text-plum-600 hover:text-plum-700 dark:text-plum-400">
          Revenue &amp; Churn
        </Link>
        .
      </p>
      {rows.length === 0 ? (
        <p className="text-sm text-slate-500 dark:text-slate-400">No payment plans are running.</p>
      ) : (
        <>
          <p className={`text-sm ${summary.behind > 0 ? "font-medium text-amber-700 dark:text-amber-400" : "text-slate-600 dark:text-slate-400"}`} data-testid="plans-standing">
            {planStandingSummary(summary)}
          </p>
          <div className="overflow-x-auto bg-white dark:bg-slate-900 rounded-lg border border-slate-200 dark:border-slate-800">
            <table className="w-full text-sm" data-testid="payment-plan-rows">
              <thead className="bg-slate-50 dark:bg-slate-800/50 text-left text-xs text-slate-500 dark:text-slate-400">
                <tr>
                  <th scope="col" className="px-4 py-2 font-medium">Member</th>
                  <th scope="col" className="px-4 py-2 font-medium">Status</th>
                  <th scope="col" className="px-4 py-2 font-medium">Plan</th>
                  <th scope="col" className="px-4 py-2 font-medium text-right">A month</th>
                  <th scope="col" className="px-4 py-2 font-medium text-right">Paid</th>
                  <th scope="col" className="px-4 py-2 font-medium text-right">Due so far</th>
                  <th scope="col" className="px-4 py-2 font-medium text-right">In all</th>
                  <th scope="col" className="px-4 py-2 font-medium text-right">Started</th>
                  <th scope="col" className="px-4 py-2 font-medium text-right">Expected to end</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 tabular-nums">
                {rows.map((p) => {
                  const label = standingLabel(p.standing);
                  return (
                    <tr key={p.subscriptionId} className={owes(p.standing) ? "bg-amber-50 dark:bg-amber-950/30" : undefined}>
                      <th scope="row" className="px-4 py-2 text-left font-medium text-slate-700 dark:text-slate-200">
                        {p.memberId && p.memberName ? (
                          <Link href={`/admin/members/${p.memberId}`} className="text-plum-600 hover:text-plum-700 dark:text-plum-400 hover:underline">
                            {p.memberName}
                          </Link>
                        ) : (
                          <span className="text-slate-500 dark:text-slate-400">No member matched</span>
                        )}
                      </th>
                      <td className="px-4 py-2">
                        <span className={`inline-block rounded px-2 py-0.5 text-xs font-medium ${STATUS_CLASS[KIND_STATUS[p.standing.kind]]}`}>{label.headline}</span>
                        {label.details.map((d) => (
                          <span key={d} className="mt-0.5 block text-xs text-slate-600 dark:text-slate-400">
                            {d}
                          </span>
                        ))}
                      </td>
                      <td className="px-4 py-2">{p.name ?? "A plan with no product name"}</td>
                      <td className="px-4 py-2 text-right">{formatCents(p.monthlyCents, "usd")}</td>
                      <td className="px-4 py-2 text-right">{p.paid}</td>
                      <td className="px-4 py-2 text-right">{p.due}</td>
                      <td className="px-4 py-2 text-right">{p.instalments ?? "Unknown"}</td>
                      <td className="px-4 py-2 text-right">{p.startedAt ? formatDateInZone(p.startedAt, ORG_TIMEZONE) : "—"}</td>
                      <td className="px-4 py-2 text-right">{p.endsAt ? formatDateInZone(p.endsAt, ORG_TIMEZONE) : "Not set in Stripe or Kajabi"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
