// Plain module (not "use client") so the server pages and the dashboard cards can import the ids.
import type { Permission } from "@/lib/permissions";

export const RECONCILIATION_TABS = ["billing", "payment-plans", "members", "subscriptions"] as const;
export type ReconciliationTab = (typeof RECONCILIATION_TABS)[number];

export const RECONCILIATION_BASE_PATH = "/admin/hygiene/reconciliation";
export const RECONCILIATION_TITLE = "Reconciliation";

export const RECONCILIATION_TAB_LABELS: Record<ReconciliationTab, string> = {
  billing: "Billing",
  "payment-plans": "Payment plans",
  members: "Members",
  subscriptions: "Subscriptions",
};

/** What each tab needs: its route checks it, and the tab strip shows only the tabs the viewer holds (src/lib/admin-paths.ts agrees). */
export const RECONCILIATION_TAB_PERMISSIONS: Record<ReconciliationTab, Permission> = {
  billing: "billing.reconciliation.read",
  "payment-plans": "billing.reconciliation.read",
  members: "billing.reconciliation.read",
  subscriptions: "data.pipeline.run",
};
