import type { Metadata } from "next";
import { requirePermission } from "@/lib/admin-auth";
import BreaksPage from "./BreaksPage";
import { BREAKS_TITLE } from "./tabs";

export const maxDuration = 60;

export const metadata: Metadata = { title: BREAKS_TITLE };

export default async function CancellationsTabPage() {
  await requirePermission("analytics.resubscriptions.read");
  return <BreaksPage tab="cancellations" />;
}
