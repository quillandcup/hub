import type { Metadata } from "next";
import { requirePermission } from "@/lib/admin-auth";
import { tabTitle } from "@/lib/tab-routes";
import ReconciliationPage from "../ReconciliationPage";
import { RECONCILIATION_TAB_LABELS, RECONCILIATION_TITLE } from "../tabs";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export const metadata: Metadata = { title: tabTitle({ section: RECONCILIATION_TITLE }, RECONCILIATION_TAB_LABELS.members, false) };

/** Reconciliation, Members tab: every current member accounted for, with the Unexplained group listed (the one to act on). */
export default async function ReconciliationMembersPage() {
  const viewer = await requirePermission("billing.reconciliation.read");
  return <ReconciliationPage tab="members" viewer={viewer} />;
}
