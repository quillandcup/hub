"use server";

import { after } from "next/server";
import { revalidatePath } from "next/cache";
import { requireActionPermission, type ActionAuth } from "@/lib/admin-auth";
import { withAction } from "@/lib/analytics/server";
import { clock } from "@/lib/clock";
import { createRepos } from "@/lib/data/repos";
import { getServiceRepos } from "@/lib/data/server";
import { findEmailOwner, normalizeEmail } from "@/lib/member-email";
import { triggerReprocessing } from "@/lib/processing/trigger";
import { STRIPE_CUSTOMER_MAPPED } from "@/lib/stripe-customer-mapping-events";

/**
 * Maps an unmatched Stripe customer to a member by adding the customer's email (as Stripe has it) as an email alias
 * of the member: the matcher Revenue & Churn uses (`matchStripeCustomersToMembers`) then gives the customer's
 * payments to that member at once. An alias, not `members.stripe_customer_id`: that column is rebuilt from Kajabi and
 * Stripe on every members run, and a member can pay under several Stripe customers while it holds one.
 */
export async function mapStripeCustomerToMember(stripeCustomerId: string, memberId: string): Promise<Result> {
  const auth = await requireActionPermission("data.hygiene.manage");
  if (!auth.ok) return { error: auth.error };
  // Usage analytics: each action records whether it worked (src/lib/analytics/server.ts).
  return withAction("stripe_customer_mapped", () => mapImpl(auth, stripeCustomerId, memberId));
}

type Result = { error: string } | { success: true };

async function mapImpl(auth: Extract<ActionAuth, { ok: true }>, stripeCustomerId: string, memberId: string): Promise<Result> {
  const { supabase, user } = auth;
  const repos = createRepos(supabase);

  // Bronze is service role only; the permission check above is what allows this read.
  const [customer] = await getServiceRepos().billing.stripeCustomers({ ids: [stripeCustomerId] });
  if (!customer) return { error: "That Stripe customer isn't in the imported data." };
  const email = customer.email ? normalizeEmail(customer.email) : null;
  if (!email) return { error: "This Stripe customer has no usable email, so it can't be matched by an alias." };

  const member = await repos.members.byId(memberId);
  if (!member) return { error: "Member not found." };
  if (member.email.toLowerCase() === email) return { error: "That's already this member's email." };

  const owner = await findEmailOwner(repos, member.id, email);
  if (owner) {
    return {
      error:
        owner.as === "email"
          ? "Another member already has this email. If they're the same person, merge them instead."
          : "This email is already an alias of another member. If they're the same person, merge them instead.",
    };
  }

  try {
    const added = await repos.aliases.addEmail(member.id, email, "manual");
    if (!added) return { error: "This email is already an alias of this member." };
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }

  // The Activity Log entry, as the person who did it (best effort beside the alias, which is the record).
  await repos.activities
    .record({
      memberId: member.id,
      type: STRIPE_CUSTOMER_MAPPED,
      category: "admin",
      title: "Stripe customer linked",
      actorKind: "staff",
      actorUserId: user.id,
      engagementValue: 0,
      occurredAt: new Date(clock.now()).toISOString(),
      source: "data_hygiene",
      relatedId: stripeCustomerId,
    })
    .catch((error) => console.error("[unmatched-stripe] activity entry failed:", error instanceof Error ? error.message : error));

  // Rematch what the new address touches (attendance, Slack, the members pipeline), as an alias added on a member's page does.
  after(async () => {
    try {
      await triggerReprocessing("member_email_aliases", "local");
    } catch (error) {
      console.error("[unmatched-stripe] reprocessing after the alias failed:", error);
    }
  });

  revalidatePath("/admin/hygiene/unmatched-stripe");
  revalidatePath("/admin/hygiene");
  revalidatePath("/admin/insights/revenue");
  return { success: true };
}
