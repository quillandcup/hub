import { redirect } from "next/navigation";
import { requirePermission } from "@/lib/admin-auth";

/** Moved to Breaks & Returns; old links and bookmarks land on its Cancellations tab. */
export default async function ResubscriptionsRedirect() {
  await requirePermission("analytics.resubscriptions.read");
  return redirect("/admin/insights/breaks");
}
