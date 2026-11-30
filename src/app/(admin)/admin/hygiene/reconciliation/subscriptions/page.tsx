import type { Metadata } from "next";
import { requirePermission } from "@/lib/admin-auth";
import { tabTitle } from "@/lib/tab-routes";
import ReconciliationPage from "../ReconciliationPage";
import { RECONCILIATION_TAB_LABELS, RECONCILIATION_TITLE } from "../tabs";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: tabTitle({ section: RECONCILIATION_TITLE }, RECONCILIATION_TAB_LABELS.subscriptions, false) };

/** Reconciliation, Subscriptions tab: Kajabi access against the Stripe subscription, per member (read from the analyze routes). */
export default async function ReconciliationSubscriptionsPage() {
  const viewer = await requirePermission("data.pipeline.run");
  return <ReconciliationPage tab="subscriptions" viewer={viewer} />;
}
