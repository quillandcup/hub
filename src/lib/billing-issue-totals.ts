import { loadAcknowledgements } from "@/lib/billing-acknowledgements-loader";
import type { AckRecord } from "@/lib/billing-acknowledgements";
import { buildIssues, issueTotals, moneyAtStake, splitByAcknowledgement } from "@/lib/billing-issues";
import { isPauseProgramStatus } from "@/lib/billing-reconciliation";
import { loadBillingOverview, type BillingOverview } from "@/lib/billing-reconciliation-loader";
import type { Repos } from "@/lib/data/repos";

export { moneyAtStake };

export type OpenBillingIssueTotals = {
  /** Stripe invoices imported; none means there is nothing to line up yet. */
  invoices: number;
  /** Open (not acknowledged) issue rows, the members they belong to, and the money at stake. */
  rows: number;
  members: number;
  money: string;
  /** Of those rows, the paused memberships that resume at the wrong time for the member's program (the date is changed in Stripe). */
  pausePrograms: number;
};

/**
 * The billing reconciliation's unfiltered headline: every row that needs a look and nobody has acknowledged. The same
 * figure the Billing tab shows under "All" with acknowledged rows hidden, built the same way (`BillingOverview`).
 */
export function openBillingIssueTotals(
  overview: BillingOverview,
  acks: ReadonlyMap<string, AckRecord> = new Map(),
  staff: ReadonlyMap<string, string> = new Map()
): OpenBillingIssueTotals {
  const open = splitByAcknowledgement(buildIssues(overview, acks, staff)).open;
  const totals = issueTotals(open);
  return {
    invoices: overview.counts.invoices,
    rows: totals.rows,
    members: totals.members,
    money: moneyAtStake(totals.byCurrency),
    pausePrograms: open.filter((i) => isPauseProgramStatus(i.status)).length,
  };
}

/** Loads the overview and the acknowledgements (service repositories: callers check `billing.reconciliation.read` first). */
export async function loadOpenBillingIssueTotals(repos: Repos): Promise<OpenBillingIssueTotals> {
  const [overview, { acks, staff }] = await Promise.all([loadBillingOverview(repos), loadAcknowledgements(repos)]);
  return openBillingIssueTotals(overview, acks, staff);
}
