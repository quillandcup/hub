import { createRepos } from "@/lib/data/repos";
import type { Db } from "@/lib/data/db";
import { MEMBERSHIP_PRODUCT_NAMES } from "@/lib/membership";
import { buildReverseAliasMap, getMemberEmails } from "@/lib/stripe-matching";
import { DIRECT_STRIPE_LABEL, isDirectStripeMembership, sponsoredLabel } from "@/lib/membership-coverage";
import { periodTouches } from "@/lib/sponsored-access";
import { orgYmd } from "@/lib/org-week";

/** Reading the membership products failed: the route answers 500 with only the message, as it always has. */
export class MembershipProductsError extends Error {}

/**
 * The Kajabi/Stripe subscription reconciliation: for each member with data in Stripe, Kajabi, sponsored access or a hiatus,
 * what their Stripe subscription says their Kajabi access should be against what it is. Read by
 * `GET /api/analyze/subscription-reconciliation` (the Subscriptions tab of /admin/hygiene/reconciliation) and by the
 * data health dashboard's card, so the two counts are the same. Callers check `data.pipeline.run` first.
 */
export async function analyzeSubscriptionReconciliation(db: Db) {
  // Query to get membership product IDs
  const billing = createRepos(db).billing;
  let membershipProducts;
  try {
    membershipProducts = await billing.kajabiOffersByName([...MEMBERSHIP_PRODUCT_NAMES]);
  } catch (productsError) {
    console.error("Error fetching membership products:", productsError);
    throw new MembershipProductsError((productsError as Error).message);
  }

  const membershipProductIds = membershipProducts.map(p => p.kajabi_offer_id);

  // Get latest import timestamp for each Bronze table
  const [latestKajabiImportAt, latestStripeImportAt] = await Promise.all([
    billing.lastKajabiPurchaseImportAt(),
    billing.lastStripeSubscriptionImportAt(),
  ]);

  // (A get_subscription_reconciliation RPC was once tried first; it was never created, in any
  // environment, so the reconciliation is built in memory here.)
  // Manual reconciliation query
  const members = (await createRepos(db).members.list()).map((m) => ({
    id: m.id,
    name: m.name,
    displayName: m.displayName,
    email: m.email,
    kajabi_id: m.kajabiId,
  }));

  // Get Kajabi customers for email matching
  const kajabiCustomers: any[] = await billing.kajabiCustomers();

  const kajabiPurchases: any[] = await billing.kajabiPurchaseRows({ offerIds: membershipProductIds });

  // Get Stripe customers for metadata matching
  const stripeCustomers: any[] = await billing.stripeCustomersWithData();

  // Get Stripe membership product IDs to filter out retreat payment plans
  const stripeMembershipProducts = await billing.stripeProductsByName([...MEMBERSHIP_PRODUCT_NAMES]);

  const membershipStripeProductIds = new Set(
    stripeMembershipProducts.map(p => p.stripe_product_id)
  );

  if (membershipStripeProductIds.size === 0) {
    console.warn("No Stripe membership products found — subscription filter disabled, using all subscriptions");
  }

  const allStripeSubscriptions: any[] = await billing.stripeSubscriptionRows();

  // Filter to only membership subscriptions (exclude retreat payment plans, etc.)
  const stripeSubscriptions = membershipStripeProductIds.size > 0
    ? allStripeSubscriptions?.filter(sub => {
        const items: any[] = sub.data?.items?.data || [];
        return items.some((item: any) =>
          membershipStripeProductIds.has(item.price?.product)
        );
      })
    : allStripeSubscriptions;

  // Sponsored access membership periods covering today (an Eastern day): someone else paid, so access is expected.
  const today = orgYmd(new Date());
  const sponsoredNow = new Map<string, string>();
  for (const row of await createRepos(db).sponsoredAccess.all()) {
    if (row.covers === "membership" && periodTouches(today, row) && !sponsoredNow.has(row.memberId)) sponsoredNow.set(row.memberId, sponsoredLabel(row));
  }

  // Hiatus is tracked separately (member_hiatus_history) — only active
  // windows matter here, purely for the "why is this member's expected
  // state inactive" display below (editing hiatus happens on the member
  // detail page, not this reconciliation view).
  const onHiatusMemberIds = await createRepos(db).memberStatus.memberIdsOnHiatus(today);

  // Load email aliases for cross-email member matching
  const emailAliases = await createRepos(db).aliases.emailAliases();

  // Build lookup maps for performance
  const kajabiCustomerMap = new Map(
    kajabiCustomers?.map(c => [c.kajabi_customer_id, c]) || []
  );

  const stripeCustomerMap = new Map(
    stripeCustomers?.map(c => [c.stripe_customer_id, c]) || []
  );

  const reverseAliasMap = buildReverseAliasMap(emailAliases);

  // Build reconciliation in memory
  // Only include members who have data in at least one system
  const reconciliationData = members?.map(member => {
    const allMemberEmails = getMemberEmails(member, reverseAliasMap);

    // Find Kajabi customer(s) by email (kajabi_id in members is stale).
    // A member can have more than one Kajabi customer record — their
    // canonical email's customer plus a separate one under an old,
    // now-aliased email (Kajabi customers, unlike contacts, aren't
    // merged) — so a single .find() can non-deterministically pick the
    // wrong one and miss a real active purchase sitting on the other.
    // Check purchases across every matching customer ID instead.
    const matchingCustomerIds = (kajabiCustomers ?? [])
      .filter(c => allMemberEmails.has(c.email?.toLowerCase()))
      .map(c => c.kajabi_customer_id);

    // Find Kajabi purchase for this member using the matched customer IDs
    // Prefer active purchases (deactivated_at IS NULL) over deactivated ones
    const kajabiPurchase = matchingCustomerIds.length > 0
      ? kajabiPurchases?.filter(p => matchingCustomerIds.includes(p.kajabi_customer_id))
          .sort((a, b) => {
            // Sort by: active first (null deactivated_at), then by created_at descending
            if (!a.deactivated_at && b.deactivated_at) return -1;
            if (a.deactivated_at && !b.deactivated_at) return 1;
            return 0;
          })[0]
      : undefined;

    // Find Stripe subscription for this member using kjb_member_id from metadata
    const stripeSubscription = stripeSubscriptions?.find(s => {
      const customer = stripeCustomerMap.get(s.stripe_customer_id);
      if (!customer) return false;

      // Match by kjb_member_id in metadata (most reliable)
      const kjbMemberId = customer.data?.metadata?.kjb_member_id;
      if (kjbMemberId === member.kajabi_id) return true;

      // Fallback: match by email, including any alias emails for this member
      return allMemberEmails.has(customer.email?.toLowerCase());
    });

    const customer = stripeSubscription
      ? stripeCustomerMap.get(stripeSubscription.stripe_customer_id)
      : null;

    // What explains access Kajabi has no purchase for: sponsored access today, or a membership made directly in Stripe.
    const sponsored = sponsoredNow.get(member.id) ?? null;
    const directStripe = !!stripeSubscription && isDirectStripeMembership(stripeSubscription, membershipStripeProductIds);
    const coveredBy: "sponsored" | "direct_stripe" | null = sponsored ? "sponsored" : directStripe ? "direct_stripe" : null;
    const coveredLabel = sponsored ?? (directStripe ? DIRECT_STRIPE_LABEL : null);

    // Determine expected state
    let expectedState = "inactive";
    if (stripeSubscription) {
      if (stripeSubscription.status === "active" && !stripeSubscription.pause_collection) {
        expectedState = "active";
      } else if (stripeSubscription.pause_collection) {
        // Paused in Stripe: active only when someone else pays (sponsored access); a regular pause (hiatus or voluntary) is inactive.
        expectedState = sponsored ? "active" : "inactive";
      } else if (stripeSubscription.status === "past_due") {
        expectedState = "active"; // Still active until cancelled
      }
    } else if (sponsored) {
      expectedState = "active"; // Sponsored members are active even without a Stripe subscription
    }

    // Determine actual Kajabi state
    const kajabiState = kajabiPurchase && !kajabiPurchase.deactivated_at
      ? "active"
      : "inactive";

    // Determine actual Stripe state
    let stripeState = "none";
    if (stripeSubscription) {
      if (stripeSubscription.status === "active" && !stripeSubscription.pause_collection) {
        stripeState = "paying";
      } else if (stripeSubscription.pause_collection) {
        stripeState = "paused";
      } else if (stripeSubscription.status === "past_due") {
        stripeState = "past_due";
      } else {
        stripeState = stripeSubscription.status;
      }
    }

    // Identify discrepancy
    const hasDiscrepancy = expectedState === "active" && kajabiState !== "active"
      || expectedState === "inactive" && kajabiState === "active";

    const isOnHiatus = onHiatusMemberIds.has(member.id);

    // Check if this member has data in at least one system
    const hasData = !!kajabiPurchase || !!stripeSubscription || !!sponsored || isOnHiatus;

    return {
      member_id: member.id,
      member_name: member.name,
      member_display_name: member.displayName,
      member_email: member.email,
      expected_kajabi_state: expectedState,
      actual_kajabi_state: kajabiState,
      stripe_state: stripeState,
      covered_by: coveredBy,
      covered_label: coveredLabel,
      is_on_hiatus: isOnHiatus,
      has_discrepancy: hasDiscrepancy,
      has_data: hasData,
    };
  }) || [];

  // Filter to only members with data in at least one system
  const filteredData = reconciliationData.filter(r => r.has_data);

  const summary = {
    total_members: filteredData.length,
    active_in_stripe: stripeSubscriptions?.filter(s =>
      s.status === "active" && !s.pause_collection
    ).length || 0,
    paused_in_stripe: stripeSubscriptions?.filter(s =>
      s.pause_collection
    ).length || 0,
    active_in_kajabi: kajabiPurchases?.filter(p =>
      !p.deactivated_at
    ).length || 0,
    sponsored_now: sponsoredNow.size,
    discrepancies: filteredData.filter(r => r.has_discrepancy).length,
  };

  return {
    summary,
    members: filteredData,
    metadata: {
      kajabi_import_timestamp: latestKajabiImportAt ?? undefined,
      stripe_import_timestamp: latestStripeImportAt ?? undefined,
    },
  };
}
