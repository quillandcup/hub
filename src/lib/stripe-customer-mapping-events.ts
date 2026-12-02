import { NOT_MEMBER_REASONS, type NotMemberReason } from "@/lib/stripe-customer-decisions";

/**
 * The Activity Log event staff leave when they map an unmatched Stripe customer to a member by its email
 * (`/admin/hygiene/unmatched-stripe`): a `member_activities` row on that member, actor staff.
 */
export const STRIPE_CUSTOMER_MAPPED = "stripe_customer_mapped";

/** The feed's sentence for it: what happened, never the address or anything typed. */
export function stripeCustomerMappedSentence(): string {
  return "linked a Stripe customer's payments to this member, through the customer's email as an alias";
}

/** The reason a customer was set aside, as it reads after "as not a member". */
const NOT_MEMBER_REASON_PHRASES: Record<NotMemberReason, string> = {
  test: "a test purchase",
  deleted_no_activity: "deleted in Stripe with no activity",
  one_off_buyer: "a one-off buyer",
  other: "for another reason",
};

const isReason = (value: unknown): value is NotMemberReason => typeof value === "string" && (NOT_MEMBER_REASONS as readonly string[]).includes(value);

/**
 * The audit entry of `stripe_customer_decisions` (the table's trigger; the entity type is `stripe_customer_decision`):
 * a customer linked to a member by its Stripe id (a customer with no email), set aside as not a member, or either one
 * undone. The sentence names the member and, for not a member, the fixed reason; never the note and never the customer's id or email.
 */
export function stripeCustomerDecisionSentence(event: string, fields: Record<string, { old?: unknown; new?: unknown } | undefined>, memberName: string | null): string {
  const kind = event === "delete" ? fields.kind?.old : fields.kind?.new;
  const who = memberName ?? "a member";
  if (event === "insert") {
    if (kind === "not_member") {
      const reason = fields.reason?.new;
      return isReason(reason) ? `marked a Stripe customer as not a member (${NOT_MEMBER_REASON_PHRASES[reason]})` : "marked a Stripe customer as not a member";
    }
    return `linked a Stripe customer's payments to ${who}`;
  }
  if (event === "delete") return kind === "not_member" ? "undid marking a Stripe customer as not a member" : `undid the link of a Stripe customer's payments to ${who}`;
  return `moved a Stripe customer's link to ${who}`;
}
