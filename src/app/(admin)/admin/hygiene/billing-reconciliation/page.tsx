import { redirect } from "next/navigation";
import { requirePermission } from "@/lib/admin-auth";
import { RECONCILIATION_BASE_PATH } from "../reconciliation/tabs";

/**
 * The hiatus and billing reconciliation moved to the Billing tab of /admin/hygiene/reconciliation. Old links (bookmarks,
 * docs, the member Transactions tab before the move) land there, with their query (`?filter=`, `?hub=`, `?ack=`) kept.
 */
export default async function OldBillingReconciliationPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requirePermission("data.hygiene.manage");
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(await searchParams)) {
    for (const v of Array.isArray(value) ? value : value === undefined ? [] : [value]) query.append(key, v);
  }
  const text = query.toString();
  return redirect(text ? `${RECONCILIATION_BASE_PATH}?${text}` : RECONCILIATION_BASE_PATH);
}
