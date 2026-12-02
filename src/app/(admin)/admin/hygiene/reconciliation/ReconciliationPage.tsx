import type { ReactNode } from "react";
import Link from "next/link";
import { Tabs, type TabPanel } from "@/components/Tabs";
import { loadAcknowledgements } from "@/lib/billing-acknowledgements-loader";
import { loadBillingOverview } from "@/lib/billing-reconciliation-loader";
import { loadPaymentPlanRows } from "@/lib/revenue-metrics-loader";
import { getServiceRepos } from "@/lib/data/server";
import { can, type Actor } from "@/lib/permissions";
import { loadMemberBreakdown } from "@/lib/active-member-breakdown-loader";
import type { BreakdownGroup } from "@/lib/active-member-breakdown";
import BillingOverview from "./BillingOverview";
import MembersPanel from "./MembersPanel";
import PaymentPlansTable from "./PaymentPlansTable";
import ReconciliationClient from "./ReconciliationClient";
import {
  RECONCILIATION_BASE_PATH,
  RECONCILIATION_TAB_LABELS,
  RECONCILIATION_TAB_PERMISSIONS,
  RECONCILIATION_TABS,
  RECONCILIATION_TITLE,
  type ReconciliationTab,
} from "./tabs";

export type BillingParams = { filter?: string; hub?: string; ack?: string };

/**
 * Who has a billing row that needs a look: the Hub's expected billing days against what Stripe did, and where
 * the Hub's hiatus or cancelled status disagrees with the Stripe subscription. The detail for one member is on
 * their Transactions tab. Payment data is service role only: it is read only for someone holding
 * `billing.reconciliation.read`, through the service repositories.
 */
async function loadBillingTab(viewer: Actor, params: BillingParams) {
  const repos = getServiceRepos();
  const [overview, { acks, staff }] = await Promise.all([loadBillingOverview(repos), loadAcknowledgements(repos)]);
  return (
    <BillingOverview
      overview={overview}
      filter={params.filter}
      hub={params.hub}
      ack={params.ack}
      acknowledgements={acks}
      staff={staff}
      canAcknowledge={can(viewer, "billing.reconciliation.acknowledge")}
      canSponsor={can(viewer, "members.sponsored_access.write")}
    />
  );
}

function BillingPanel({ children }: { children: ReactNode }) {
  return (
    <div>
      <h2 className="text-xl font-semibold text-slate-900 dark:text-slate-100 mb-2">Hiatus &amp; Billing Reconciliation</h2>
      <p className="max-w-4xl text-sm text-slate-600 dark:text-slate-400 mb-8">
        Membership payments in Stripe against the days the Hub expects them (the subscription, minus hiatuses and programs that include
        membership), as of the last Stripe import. Stripe says who is paused or cancelled today (a paused subscription with a resume date is a
        hiatus ending that day); past hiatuses come from the Hub&apos;s hiatus history. Each row is one thing to look at, with the money at stake and how long it has waited; the most urgent (members who are behind, then the largest and oldest) come first.
        Sort or search the table, pick a group of rows to work through, or narrow by the member&apos;s Hub status. Open a row to see the invoices behind it with links to Stripe, or open the member to see
        every billing day with its status. A pause of about one billing period reads as a possible gifted month, not a hiatus; two or more, or none ending, as a hiatus. That is a guess from the pause length. The Hub's hiatus records are also checked against the invoices: a run of billing periods with no payment (and no failed payment, cancellation or program to explain it) is an inferred pause, compared with the recorded hiatus. Also a guess.
      </p>
      <p className="max-w-4xl text-sm text-slate-600 dark:text-slate-400 mb-8">
        Events, programs and courses are lined up from Kajabi&apos;s purchases: each one against the Stripe payments Kajabi collected for it (found by
        the offer, the day and the amount). An event also checks the attendee list: someone who bought a ticket should have paid; a gifted, comped or
        transferred ticket expects no payment here; a payment from someone who is not attending needs a dismissal with a note, or a gifted or
        transferred ticket. A retreat can be paid in parts, so payments are listed, never totalled against a guessed price. Open a member and
        choose &ldquo;Group by product&rdquo; for the detail.
      </p>
      <p className="max-w-4xl text-sm text-slate-600 dark:text-slate-400 mb-8">
        Not every row is a problem. If someone else paid (a comp, a gift, a scholarship), record it as Sponsored access on the member; a hiatus or a program is recorded the same way, as itself.
        A row nothing explains can be dismissed with a note saying why. It leaves the count and the dollars at stake, stays on the page when you choose &ldquo;Show dismissed&rdquo;, and comes back by itself if the row changes later.
      </p>
      {children}
    </div>
  );
}

function SubscriptionsPanel() {
  return (
    <div className="bg-white dark:bg-slate-900 rounded-lg shadow border border-slate-200 dark:border-slate-800 overflow-hidden">
      <ReconciliationClient />
    </div>
  );
}

/**
 * The Reconciliation page (src/lib/tab-routes.ts): Billing at the base path, Payment plans at /payment-plans,
 * Members at /members and /members/<group> (every current member in one group, src/lib/active-member-breakdown.ts), Subscriptions at /subscriptions. Shared by the routes, which have already run requirePermission for their own tab and pass the viewer it returned. Only the
 * tabs the viewer holds the permission for are offered (the route's own always is); with one, there is no tab strip.
 * Every visible panel is rendered, since a tab click switches on the client without a server round trip.
 */
export default async function ReconciliationPage({ tab, viewer, billing = {}, group = "unexplained" }: { tab: ReconciliationTab; viewer: Actor; billing?: BillingParams; group?: BreakdownGroup }) {
  const visible = RECONCILIATION_TABS.filter((id) => id === tab || can(viewer, RECONCILIATION_TAB_PERMISSIONS[id]));
  const content: Record<ReconciliationTab, ReactNode> = {
    billing: visible.includes("billing") ? <BillingPanel>{await loadBillingTab(viewer, billing)}</BillingPanel> : null,
    // Payment data is service role only, read after the route's permission check (the tab is offered only with it).
    "payment-plans": visible.includes("payment-plans") ? <PaymentPlansTable plans={await loadPaymentPlanRows(getServiceRepos())} /> : null,
    members: visible.includes("members") ? <MembersPanel breakdown={await loadMemberBreakdown(getServiceRepos())} group={group} /> : null,
    subscriptions: <SubscriptionsPanel />,
  };
  const tabs: TabPanel<ReconciliationTab>[] = visible.map((id) => ({
    id,
    label: RECONCILIATION_TAB_LABELS[id],
    content: content[id],
  }));

  return (
    <div className="p-6">
      <div className="max-w-7xl mx-auto">
        <div className="mb-6">
          <Link href="/admin/hygiene" className="text-sm text-plum-600 hover:text-plum-700 dark:text-plum-400 dark:hover:text-plum-300">
            ← Data Health Dashboard
          </Link>
        </div>
        <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100 mb-2">{RECONCILIATION_TITLE}</h1>
        <p className="max-w-4xl text-sm text-slate-600 dark:text-slate-400 mb-6">
          Where Stripe, Kajabi and the Hub disagree: payments against the billing days the Hub expects, and Kajabi access against the Stripe subscription.
        </p>
        {tabs.length > 1 ? (
          <Tabs basePath={RECONCILIATION_BASE_PATH} initialTab={tab} key={tab} pageTitle={{ section: RECONCILIATION_TITLE }} tabs={tabs} />
        ) : (
          content[tab]
        )}
      </div>
    </div>
  );
}
