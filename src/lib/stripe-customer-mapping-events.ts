/**
 * The Activity Log event staff leave when they map an unmatched Stripe customer to a member
 * (`/admin/hygiene/unmatched-stripe`): a `member_activities` row on that member, actor staff.
 */
export const STRIPE_CUSTOMER_MAPPED = "stripe_customer_mapped";

/** The feed's sentence for it: what happened, never the address or anything typed. */
export function stripeCustomerMappedSentence(): string {
  return "linked a Stripe customer's payments to this member, through the customer's email as an alias";
}
