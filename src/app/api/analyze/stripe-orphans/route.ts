import { createRepos } from "@/lib/data/repos";
import { requireApiPermission } from "@/lib/supabase/api-auth";
import { MEMBERSHIP_PRODUCT_NAMES } from "@/lib/membership";
import { buildReverseAliasMap, matchStripeCustomerToMember } from "@/lib/stripe-matching";
import { NextRequest, NextResponse } from "next/server";

/**
 * GET /api/analyze/stripe-orphans
 * Active Stripe membership subscribers with no matching member record in Hub.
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
    // A customer staff decided about on the Unmatched Stripe Customers page (linked to a member, or not a member) is not an orphan.
    const decidedCustomerIds = new Set(decisions.map((d) => d.stripeCustomerId));

    const membershipProductIds = new Set(
      (stripeProducts ?? []).map((p) => p.stripe_product_id)
    );

    if (membershipProductIds.size === 0) {
      console.warn("stripe-orphans: no membership Stripe products found");
    }

    // Load all customers and subscriptions (paginated)
    const stripeCustomers: any[] = await billing.stripeCustomersWithData();
    const allSubscriptions: any[] = await billing.stripeSubscriptionsWithStatus("active");

    const customerMap = new Map(
      stripeCustomers.map((c) => [c.stripe_customer_id, c])
    );

    // Filter to membership subscriptions only
    const membershipSubscriptions = membershipProductIds.size > 0
      ? allSubscriptions.filter((sub) => {
          const items: any[] = sub.data?.items?.data ?? [];
          return items.some((item: any) => membershipProductIds.has(item.price?.product));
        })
      : allSubscriptions;

    const reverseAliasMap = buildReverseAliasMap(emailAliases);

    const orphans: Array<{
      stripe_customer_id: string;
      email: string | null;
      name: string | null;
      created_at: string | null;
    }> = [];

    for (const sub of membershipSubscriptions) {
      const customer = customerMap.get(sub.stripe_customer_id);
      if (!customer) continue;

      const match = matchStripeCustomerToMember(customer, members ?? [], reverseAliasMap);
      if (!match && !decidedCustomerIds.has(sub.stripe_customer_id)) {
        orphans.push({
          stripe_customer_id: sub.stripe_customer_id,
          email: customer.email ?? null,
          name: customer.data?.name ?? null,
          created_at: sub.created_at_stripe ?? null,
        });
      }
    }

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
