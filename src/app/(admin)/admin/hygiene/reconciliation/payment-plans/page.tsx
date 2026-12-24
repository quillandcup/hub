import type { Metadata } from "next";
import { requirePermission } from "@/lib/admin-auth";
import { tabTitle } from "@/lib/tab-routes";
import ReconciliationPage from "../ReconciliationPage";
import { RECONCILIATION_TAB_LABELS, RECONCILIATION_TITLE } from "../tabs";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: tabTitle({ section: RECONCILIATION_TITLE }, RECONCILIATION_TAB_LABELS["payment-plans"], false) };

/** Reconciliation, Payment plans tab: each running retreat, course and program payment plan, whose it is and how far it is paid. */
export default async function ReconciliationPaymentPlansPage() {
  const viewer = await requirePermission("billing.reconciliation.read");
  return <ReconciliationPage tab="payment-plans" viewer={viewer} />;
}
