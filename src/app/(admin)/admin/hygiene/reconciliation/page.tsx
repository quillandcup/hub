import type { Metadata } from "next";
import { requirePermission } from "@/lib/admin-auth";
import { tabTitle } from "@/lib/tab-routes";
import ReconciliationPage from "./ReconciliationPage";
import { RECONCILIATION_TAB_LABELS, RECONCILIATION_TITLE } from "./tabs";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: tabTitle({ section: RECONCILIATION_TITLE }, RECONCILIATION_TAB_LABELS.billing, true) };

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

/**
 * Reconciliation, Billing tab (the hiatus and billing reconciliation). `?filter=`, `?hub=` and `?ack=` are the tab's
 * state (src/app/(admin)/admin/hygiene/reconciliation/BillingOverview.tsx). The old /admin/hygiene/billing-reconciliation
 * redirects here with its query.
 */
export default async function ReconciliationBillingPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const viewer = await requirePermission("billing.reconciliation.read");
  const params = await searchParams;
  return <ReconciliationPage tab="billing" viewer={viewer} billing={{ filter: first(params.filter), hub: first(params.hub), ack: first(params.ack) }} />;
}
