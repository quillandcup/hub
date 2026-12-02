import Link from "next/link";
import type { ReactNode } from "react";
import { loadOpenBillingIssueTotals } from "@/lib/billing-issue-totals";
import { getServiceRepos } from "@/lib/data/server";
import { can, type Actor } from "@/lib/permissions";
import { createClient } from "@/lib/supabase/server";
import { analyzeSubscriptionReconciliation } from "@/lib/subscription-reconciliation";
import { formatCents } from "@/lib/member-transactions";
import { loadUnmatchedStripeSummary } from "@/lib/unmatched-stripe-customers";
import { RECONCILIATION_BASE_PATH } from "./reconciliation/tabs";

const CARD = "block p-6 bg-white dark:bg-slate-900 rounded-lg shadow hover:shadow-lg transition-shadow border border-slate-200 dark:border-slate-800";
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** One dashboard card, in the markup the other data health cards use: title and emoji, then the figure and what to do. */
function Card({ href, title, emoji, children }: { href: string; title: string; emoji: string; children: ReactNode }) {
  return (
    <Link href={href} className={CARD}>
      <div className="flex items-center justify-between mb-2">
        <h3 className="text-sm font-medium text-slate-600 dark:text-slate-400">{title}</h3>
        <span className="text-2xl">{emoji}</span>
      </div>
      {children}
    </Link>
  );
}

function Figure({ value, description, todo, done }: { value: number; description: string; todo: string; done: string }) {
  return (
    <>
      <p className="text-3xl font-bold text-slate-900 dark:text-slate-100 mb-1">{value}</p>
      <p className="text-sm text-slate-600 dark:text-slate-400">{description}</p>
      {value > 0 ? (
        <p className="text-xs text-orange-600 dark:text-orange-400 mt-2">{todo}</p>
      ) : (
        <p className="text-xs text-green-700 dark:text-green-400 mt-2">{done}</p>
      )}
    </>
  );
}

const Note = ({ children }: { children: ReactNode }) => <p className="text-sm text-slate-600 dark:text-slate-400">{children}</p>;

const BILLING = { href: RECONCILIATION_BASE_PATH, title: "Hiatus & Billing", emoji: "🧾" };
const SUBSCRIPTIONS = { href: `${RECONCILIATION_BASE_PATH}/subscriptions`, title: "Subscription Reconciliation", emoji: "🔄" };
const UNMATCHED_STRIPE = { href: "/admin/hygiene/unmatched-stripe", title: "Unmatched Stripe Customers", emoji: "💳" };
const PLACEHOLDERS = { billing: BILLING, subscriptions: SUBSCRIPTIONS, "unmatched-stripe": UNMATCHED_STRIPE };

/** While a card's figure loads (its Suspense fallback), so the heavy reads don't hold up the rest of the page. */
export function ReconciliationCardPlaceholder({ which }: { which: keyof typeof PLACEHOLDERS }) {
  const card = PLACEHOLDERS[which];
  return (
    <Card {...card}>
      <p className="text-3xl font-bold text-slate-300 dark:text-slate-700 mb-1" aria-hidden>
        …
      </p>
      <Note>Counting…</Note>
    </Card>
  );
}

/**
 * Open billing issues, the figure the Billing tab shows under "All" (src/lib/billing-issue-totals.ts). Payment data is
 * read through the service repositories, so the figure is shown only to someone holding `billing.reconciliation.read`.
 */
export async function BillingIssuesCard({ viewer }: { viewer: Actor }) {
  if (!can(viewer, "billing.reconciliation.read")) {
    return (
      <Card {...BILLING}>
        <Note>Charged during a hiatus, not billed after one, Hub and Stripe disagreeing →</Note>
      </Card>
    );
  }
  let totals;
  try {
    totals = await loadOpenBillingIssueTotals(getServiceRepos());
  } catch (error) {
    console.error("[hygiene] billing issue count failed:", error instanceof Error ? error.message : error);
    return (
      <Card {...BILLING}>
        <Note>Couldn&apos;t count the billing issues right now. Open the page to see them →</Note>
      </Card>
    );
  }
  if (totals.invoices === 0) {
    return (
      <Card {...BILLING}>
        <Note>No Stripe invoices are imported yet, so there is nothing to line up.</Note>
      </Card>
    );
  }
  return (
    <Card {...BILLING}>
      <Figure
        value={totals.rows}
        description={`${totals.rows === 1 ? "issue" : "issues"} for ${plural(totals.members, "member", "members")}, ${totals.money} at stake`}
        todo="Review billing →"
        done="All lined up ✓"
      />
      {totals.pausePrograms > 0 && (
        <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">
          {plural(totals.pausePrograms, "program member's paused membership resumes", "program members' paused memberships resume")} at the wrong time
        </p>
      )}
    </Card>
  );
}

/**
 * Members whose Kajabi access doesn't match their Stripe subscription: the "Discrepancies" count the Subscriptions tab
 * shows (src/lib/subscription-reconciliation.ts, the same analysis its route serves). Needs `data.pipeline.run`, as the route does.
 */
export async function SubscriptionMismatchCard({ viewer }: { viewer: Actor }) {
  if (!can(viewer, "data.pipeline.run")) {
    return (
      <Card {...SUBSCRIPTIONS}>
        <Note>Kajabi access against the Stripe subscription, member by member →</Note>
      </Card>
    );
  }
  let discrepancies;
  try {
    discrepancies = (await analyzeSubscriptionReconciliation(await createClient())).summary.discrepancies;
  } catch (error) {
    console.error("[hygiene] subscription mismatch count failed:", error instanceof Error ? error.message : error);
    return (
      <Card {...SUBSCRIPTIONS}>
        <Note>Couldn&apos;t count the mismatches right now. Open the page to see them →</Note>
      </Card>
    );
  }
  return (
    <Card {...SUBSCRIPTIONS}>
      <Figure value={discrepancies} description="members whose Kajabi access doesn't match Stripe" todo="Review mismatches →" done="All matched ✓" />
    </Card>
  );
}

/**
 * Stripe customers who paid but match no member, and what they paid: the money Revenue & Churn leaves out
 * (src/lib/unmatched-stripe-customers.ts, the page's own figure). The dashboard itself needs `data.hygiene.manage`,
 * the page's permission.
 */
export async function UnmatchedStripeCard() {
  let summary;
  try {
    summary = await loadUnmatchedStripeSummary(getServiceRepos());
  } catch (error) {
    console.error("[hygiene] unmatched Stripe customer count failed:", error instanceof Error ? error.message : error);
    return (
      <Card {...UNMATCHED_STRIPE}>
        <Note>Couldn&apos;t count the unmatched Stripe customers right now. Open the page to see them →</Note>
      </Card>
    );
  }
  return (
    <Card {...UNMATCHED_STRIPE}>
      <Figure
        value={summary.customers}
        description={`${summary.customers === 1 ? "customer" : "customers"} matching no member, ${formatCents(summary.paidCents, "usd")} paid`}
        todo="Map them to members →"
        done="Every payer is a member ✓"
      />
    </Card>
  );
}
