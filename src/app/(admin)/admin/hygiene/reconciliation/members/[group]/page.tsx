import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requirePermission } from "@/lib/admin-auth";
import { BREAKDOWN_LABELS } from "@/lib/active-member-breakdown";
import { tabTitle } from "@/lib/tab-routes";
import ReconciliationPage from "../../ReconciliationPage";
import { isBreakdownGroup } from "../../MembersPanel";
import { RECONCILIATION_TAB_LABELS, RECONCILIATION_TITLE } from "../../tabs";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function generateMetadata({ params }: { params: Promise<{ group: string }> }): Promise<Metadata> {
  const { group } = await params;
  const label = isBreakdownGroup(group) ? BREAKDOWN_LABELS[group] : RECONCILIATION_TAB_LABELS.members;
  return { title: tabTitle({ record: label, section: RECONCILIATION_TITLE }, RECONCILIATION_TAB_LABELS.members, false) };
}

/** Reconciliation, Members tab, one group's people: /members/paying, program, sponsored, staff, unexplained or hiatus. */
export default async function ReconciliationMemberGroupPage({ params }: { params: Promise<{ group: string }> }) {
  const viewer = await requirePermission("billing.reconciliation.read");
  const { group } = await params;
  if (!isBreakdownGroup(group)) notFound();
  return <ReconciliationPage tab="members" viewer={viewer} group={group} />;
}
