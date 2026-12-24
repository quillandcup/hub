import { requireApiPermission } from "@/lib/supabase/api-auth";
import { analyzeSubscriptionReconciliation, MembershipProductsError } from "@/lib/subscription-reconciliation";
import { NextRequest, NextResponse } from "next/server";

/**
 * GET /api/analyze/subscription-reconciliation
 * Compare Stripe, Kajabi, and local overrides to identify discrepancies (src/lib/subscription-reconciliation.ts)
 */
export async function GET(request: NextRequest) {
  const auth = await requireApiPermission(request, "data.pipeline.run");
  if (!auth.user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (auth.forbidden) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  try {
    return NextResponse.json(await analyzeSubscriptionReconciliation(auth.supabase));
  } catch (error: any) {
    if (error instanceof MembershipProductsError) return NextResponse.json({ error: error.message }, { status: 500 });
    console.error("Error analyzing subscription reconciliation:", error);
    return NextResponse.json(
      {
        error: error.message || "Failed to analyze subscription reconciliation",
        details: error.stack,
      },
      { status: 500 }
    );
  }
}
