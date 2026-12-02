"use server";

import { after } from "next/server";
import { revalidatePath } from "next/cache";
import { requireActionPermission, type ActionAuth } from "@/lib/admin-auth";
import { withAction } from "@/lib/analytics/server";
import { clock } from "@/lib/clock";
import { createRepos } from "@/lib/data/repos";
import { getServiceRepos } from "@/lib/data/server";
import { StripeCustomerDecisionConflict } from "@/lib/data/stripe-customer-decisions";
import { findEmailOwner, normalizeEmail } from "@/lib/member-email";
import { triggerReprocessing } from "@/lib/processing/trigger";
import { cleanDecisionNote, notMemberProblem, type NotMemberReason } from "@/lib/stripe-customer-decisions";
import { STRIPE_CUSTOMER_MAPPED } from "@/lib/stripe-customer-mapping-events";
import { ownersOfStripeCustomers } from "@/lib/stripe-customer-owners";

type Result = { error: string } | { success: true };
type Auth = Extract<ActionAuth, { ok: true }>;

const MAX_ID = 200;

/** The pages these decisions change what they show. */
function revalidateAll() {
  revalidatePath("/admin/hygiene/unmatched-stripe");
  revalidatePath("/admin/hygiene");
  revalidatePath("/admin/insights/revenue");
}

/**
 * What we know of a Stripe customer from the imported data: whether it is there, and its email. A customer deleted in
 * Stripe may have no customer row at all, only charges or a subscription that name its id, so any of the three counts.
 * Bronze is service role only; the permission check in each action is what allows this read.
 */
async function lookUpCustomer(stripeCustomerId: string): Promise<{ known: boolean; email: string | null }> {
  const service = getServiceRepos();
  const [customer] = await service.billing.stripeCustomers({ ids: [stripeCustomerId] });
  const email = customer?.email ? normalizeEmail(customer.email) : null;
  if (customer) return { known: true, email };
  const [charges, subscriptions] = await Promise.all([
    service.billing.stripeCharges({ customerIds: [stripeCustomerId] }),
    service.billing.stripeSubscriptionsByCustomers([stripeCustomerId]),
  ]);
  return { known: charges.length > 0 || subscriptions.length > 0, email: null };
}

const UNKNOWN_CUSTOMER = "That Stripe customer isn't in the imported data.";

/** Why this customer can't be decided about now, or null: it already has a decision, or a member already owns it. */
async function alreadySettled(stripeCustomerId: string, checkOwner: boolean): Promise<string | null> {
  const service = getServiceRepos();
  if ((await service.stripeCustomerDecisions.all()).some((d) => d.stripeCustomerId === stripeCustomerId)) {
    return "This customer already has a decision. Undo it under Handled customers first.";
  }
  if (checkOwner && (await ownersOfStripeCustomers(service, [stripeCustomerId])).has(stripeCustomerId)) return "This customer already matches a member.";
  return null;
}

/**
 * Maps an unmatched Stripe customer to a member. A customer with an email: the email (as Stripe has it) is added as an
 * email alias of the member, and the matcher Revenue & Churn uses (`matchStripeCustomersToMembers`) gives the customer's
 * payments to that member at once. A customer with no email (deleted in Stripe, so an alias is impossible): a decision on
 * the Stripe customer id (`stripe_customer_decisions`), which the same matcher reads first. Never `members.stripe_customer_id`:
 * that column is rebuilt from Kajabi and Stripe on every members run, and a member can pay under several Stripe customers while it holds one.
 */
export async function mapStripeCustomerToMember(stripeCustomerId: string, memberId: string): Promise<Result> {
  const auth = await requireActionPermission("data.hygiene.manage");
  if (!auth.ok) return { error: auth.error };
  // Usage analytics: each action records whether it worked (src/lib/analytics/server.ts).
  return withAction("stripe_customer_mapped", () => mapImpl(auth, stripeCustomerId, memberId));
}

async function mapImpl(auth: Auth, stripeCustomerId: string, memberId: string): Promise<Result> {
  if (typeof stripeCustomerId !== "string" || !stripeCustomerId.trim() || stripeCustomerId.length > MAX_ID) return { error: UNKNOWN_CUSTOMER };
  const { supabase, user } = auth;
  const repos = createRepos(supabase);

  const { known, email } = await lookUpCustomer(stripeCustomerId);
  if (!known) return { error: UNKNOWN_CUSTOMER };

  const member = await repos.members.byId(memberId);
  if (!member) return { error: "Member not found." };
  const settled = await alreadySettled(stripeCustomerId, !email);
  if (settled) return { error: settled };

  if (!email) return mapByDecision(auth, stripeCustomerId, member.id);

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

  revalidateAll();
  return { success: true };
}

/**
 * The no-email path of the mapping: the decision row, written through the signed-in person's own client so the audit
 * log names them (that entry, with the member, is the Activity Log line: one entry for the intent).
 */
async function mapByDecision(auth: Auth, stripeCustomerId: string, memberId: string): Promise<Result> {
  try {
    await createRepos(auth.supabase).stripeCustomerDecisions.add({ stripeCustomerId, kind: "member", memberId, note: null, decidedBy: auth.user.id });
  } catch (error) {
    if (error instanceof StripeCustomerDecisionConflict) return { error: "Someone just decided about this customer. Reload the page." };
    return { error: error instanceof Error ? error.message : String(error) };
  }
  revalidateAll();
  return { success: true };
}

/**
 * Sets an unmatched Stripe customer aside as not a member (a test purchase, a customer deleted with no activity, a one-off
 * buyer, something else with a note). It leaves the unmatched list and the Data Health card, and shows under Handled
 * customers with who decided and why; undoing it brings it back. Written through the signed-in person's own client so the
 * audit log names them; the note stays out of the log.
 */
export async function markStripeCustomerNotMember(input: { stripeCustomerId: string; reason: NotMemberReason; note?: string | null }): Promise<Result> {
  const auth = await requireActionPermission("data.hygiene.manage");
  if (!auth.ok) return { error: auth.error };
  return withAction("stripe_customer_marked_not_member", () => notMemberImpl(auth, input));
}

async function notMemberImpl(auth: Auth, input: { stripeCustomerId: string; reason: NotMemberReason; note?: string | null }): Promise<Result> {
  const stripeCustomerId = input?.stripeCustomerId;
  if (typeof stripeCustomerId !== "string" || !stripeCustomerId.trim() || stripeCustomerId.length > MAX_ID) return { error: UNKNOWN_CUSTOMER };
  const problem = notMemberProblem(input.reason, input.note);
  if (problem) return { error: problem };
  if (!(await lookUpCustomer(stripeCustomerId)).known) return { error: UNKNOWN_CUSTOMER };
  const settled = await alreadySettled(stripeCustomerId, true);
  if (settled) return { error: settled };

  try {
    await createRepos(auth.supabase).stripeCustomerDecisions.add({
      stripeCustomerId,
      kind: "not_member",
      reason: input.reason,
      note: cleanDecisionNote(input.note),
      decidedBy: auth.user.id,
    });
  } catch (error) {
    if (error instanceof StripeCustomerDecisionConflict) return { error: "Someone just decided about this customer. Reload the page." };
    return { error: error instanceof Error ? error.message : String(error) };
  }
  revalidateAll();
  return { success: true };
}

/**
 * Undoes a decision (a customer mapped by id, or set aside as not a member): the customer is matched by the link and the
 * email again, so one nobody matches comes back to the list. An email alias added by a mapping is not a decision and is
 * turned off on the member's page, as before.
 */
export async function undoStripeCustomerDecision(stripeCustomerId: string): Promise<Result> {
  const auth = await requireActionPermission("data.hygiene.manage");
  if (!auth.ok) return { error: auth.error };
  return withAction("stripe_customer_decision_undone", () => undoImpl(auth, stripeCustomerId));
}

async function undoImpl(auth: Auth, stripeCustomerId: string): Promise<Result> {
  if (typeof stripeCustomerId !== "string" || !stripeCustomerId.trim() || stripeCustomerId.length > MAX_ID) return { error: "That customer has no decision to undo." };
  try {
    if (!(await createRepos(auth.supabase).stripeCustomerDecisions.remove(stripeCustomerId))) return { error: "That customer has no decision to undo." };
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
  revalidateAll();
  return { success: true };
}
