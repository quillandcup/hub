import { loadAcknowledgements } from "@/lib/billing-acknowledgements-loader";
import type { AckRecord } from "@/lib/billing-acknowledgements";
import { buildIssues, issueTotals, splitByAcknowledgement } from "@/lib/billing-issues";
import { loadBillingOverview, type BillingOverview } from "@/lib/billing-reconciliation-loader";
import type { Repos } from "@/lib/data/repos";
import { formatCents } from "@/lib/member-transactions";

/** Money at stake, one figure per currency joined with " + " ("$47.00 + €20.00"); "$0.00" when there is none. */
export function moneyAtStake(byCurrency: readonly { currency: string; cents: number }[]): string {
  return byCurrency.map((m) => formatCents(m.cents, m.currency)).join(" + ") || formatCents(0, "usd");
}

export type OpenBillingIssueTotals = {
  /** Stripe invoices imported; none means there is nothing to line up yet. */
  invoices: number;
  /** Open (not acknowledged) issue rows, the members they belong to, and the money at stake. */
  rows: number;
  members: number;
  money: string;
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
  const totals = issueTotals(splitByAcknowledgement(buildIssues(overview, acks, staff)).open);
  return { invoices: overview.counts.invoices, rows: totals.rows, members: totals.members, money: moneyAtStake(totals.byCurrency) };
}

/** Loads the overview and the acknowledgements (service repositories: callers check `billing.reconciliation.read` first). */
export async function loadOpenBillingIssueTotals(repos: Repos): Promise<OpenBillingIssueTotals> {
  const [overview, { acks, staff }] = await Promise.all([loadBillingOverview(repos), loadAcknowledgements(repos)]);
  return openBillingIssueTotals(overview, acks, staff);
}
