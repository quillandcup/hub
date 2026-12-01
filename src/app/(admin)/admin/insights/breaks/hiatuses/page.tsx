import type { Metadata } from "next";
import { requirePermission } from "@/lib/admin-auth";
import { tabTitle } from "@/lib/tab-routes";
import BreaksPage from "../BreaksPage";
import { BREAKS_TAB_LABELS, BREAKS_TITLE } from "../tabs";

export const maxDuration = 60;

export const metadata: Metadata = { title: tabTitle({ section: BREAKS_TITLE }, BREAKS_TAB_LABELS.hiatuses, false) };

export default async function HiatusesTabPage() {
  await requirePermission("analytics.resubscriptions.read");
  return <BreaksPage tab="hiatuses" />;
}
