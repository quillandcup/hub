import Link from "next/link";
import type { Metadata } from "next";
import { requirePermission } from "@/lib/admin-auth";
import { getServiceRepos } from "@/lib/data/server";
import { formatCents } from "@/lib/member-transactions";
import { loadUnmatchedStripePage, summarizeUnmatchedStripeCustomers } from "@/lib/unmatched-stripe-customers";
import UnmatchedStripeTable from "./UnmatchedStripeTable";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Unmatched Stripe Customers",
};

/**
 * Stripe customers who paid us (or hold a subscription) but match no member, so Revenue & Churn leaves their money
 * out. Staff map each to a member, which adds the customer's email as the member's alias. Payment data is service
 * role only: read after the permission check.
 */
export default async function UnmatchedStripeCustomersPage() {
  await requirePermission("data.hygiene.manage");
  const repos = getServiceRepos();
  const [{ rows, handled }, members] = await Promise.all([loadUnmatchedStripePage(repos), repos.members.identities()]);
  const summary = summarizeUnmatchedStripeCustomers(rows);

  return (
    <div className="p-6">
      <div className="max-w-7xl mx-auto">
        <div className="mb-6">
          <Link href="/admin/hygiene" className="text-sm text-plum-600 hover:text-plum-700 dark:text-plum-400 dark:hover:text-plum-300">
            ← Data Hygiene Dashboard
          </Link>
        </div>

        <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100 mb-2">Unmatched Stripe Customers</h1>
        <p className="text-sm text-slate-600 dark:text-slate-400 mb-2">
          People who paid in Stripe (or have a subscription there) whom no member matches, neither by the member&apos;s linked Stripe customer nor by
          email. Their money is left out of{" "}
          <Link href="/admin/insights/revenue" className="text-plum-600 hover:underline dark:text-plum-400">
            Revenue &amp; Churn
          </Link>
          .
        </p>
        <p className="text-sm text-slate-600 dark:text-slate-400 mb-8">
          Mapping one to a member adds the customer&apos;s email as an email alias of that member, so their payments count for that member at once (you can turn
          the alias off on the member&apos;s page). A customer with no email in Stripe (deleted there) is linked to the member by its Stripe customer id instead. A customer who is no member (a test, a one-off buyer) can be set aside with a reason: it leaves this list and stays under Handled customers, where you can undo it.
        </p>

        <section className="bg-white dark:bg-slate-900 rounded-lg shadow border border-slate-200 dark:border-slate-800">
          <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">Customers with no member</h2>
            <span className={`text-2xl font-bold ${summary.customers > 0 ? "text-orange-500" : "text-green-500"}`} data-testid="unmatched-stripe-total">
              {summary.customers} · {formatCents(summary.paidCents, "usd")}
            </span>
          </div>
          <UnmatchedStripeTable rows={rows} members={members} handled={handled} />
        </section>
      </div>
    </div>
  );
}
