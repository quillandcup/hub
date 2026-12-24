import { createRepos } from "@/lib/data/repos";
import { requireApiPermission } from "@/lib/supabase/api-auth";
import { MEMBERSHIP_PRODUCT_NAMES } from "@/lib/membership";
import { findStripeOrphans } from "@/lib/stripe-orphans";
import { NextRequest, NextResponse } from "next/server";

/**
 * GET /api/analyze/stripe-orphans
 * Active Stripe membership subscribers with no matching member record in Hub.
 * Matching is the shared `matchStripeCustomersToMembers` (see `findStripeOrphans`).
 * These are people who are paying but were never onboarded (e.g. signed up via
 * a different email than their Kajabi contact, or bypassed Kajabi entirely).
 */
export async function GET(request: NextRequest) {
  const auth = await requireApiPermission(request, "data.pipeline.run");
  if (!auth.user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (auth.forbidden) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const { supabase } = auth;

  try {
    const billing = createRepos(supabase).billing;
    const [
      stripeProducts,
      members,
      emailAliases,
      decisions,
    ] = await Promise.all([
      billing.stripeProductsByName([...MEMBERSHIP_PRODUCT_NAMES]),
      createRepos(supabase).members.list(),
      createRepos(supabase).aliases.emailAliases(),
      createRepos(supabase).stripeCustomerDecisions.all(),
    ]);
    const membershipProductIds = new Set(
      (stripeProducts ?? []).map((p) => p.stripe_product_id)
    );

    if (membershipProductIds.size === 0) {
      console.warn("stripe-orphans: no membership Stripe products found");
    }

    // Load all customers and subscriptions (paginated)
    const stripeCustomers: any[] = await billing.stripeCustomersWithData();
    const allSubscriptions: any[] = await billing.stripeSubscriptionsWithStatus("active");

    // Filter to membership subscriptions only
    const membershipSubscriptions = membershipProductIds.size > 0
      ? allSubscriptions.filter((sub) => {
          const items: any[] = sub.data?.items?.data ?? [];
          return items.some((item: any) => membershipProductIds.has(item.price?.product));
        })
      : allSubscriptions;

    const orphans = findStripeOrphans({
      members: members ?? [],
      emailAliases: emailAliases ?? [],
      stripeCustomers,
      subscriptions: membershipSubscriptions,
      decisions,
    });

    return NextResponse.json({
      total_active_subscriptions: membershipSubscriptions.length,
      orphans,
    });
  } catch (error: any) {
    console.error("Error analyzing Stripe orphans:", error);
    return NextResponse.json(
      { error: error.message || "Failed to analyze Stripe orphans" },
      { status: 500 }
    );
  }
}
