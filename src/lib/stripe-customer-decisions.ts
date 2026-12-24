/**
 * What staff decide about a Stripe customer that no member matched (`stripe_customer_decisions`,
 * `/admin/hygiene/unmatched-stripe`): it belongs to a member, or it is not a member. The shared matcher
 * (`matchStripeCustomersToMembers`) reads these first. Pure: no database here.
 */

export const NOT_MEMBER_REASONS = ["test", "deleted_no_activity", "one_off_buyer", "other"] as const;
export type NotMemberReason = (typeof NOT_MEMBER_REASONS)[number];

export const NOT_MEMBER_REASON_LABELS: Record<NotMemberReason, string> = {
  test: "A test purchase",
  deleted_no_activity: "Deleted in Stripe, no activity",
  one_off_buyer: "A one-off buyer who never joined",
  other: "Something else (say what in the note)",
};

/** The longest note the database accepts. */
export const DECISION_NOTE_MAX = 500;

export function isNotMemberReason(value: unknown): value is NotMemberReason {
  return typeof value === "string" && (NOT_MEMBER_REASONS as readonly string[]).includes(value);
}

/** A decision as the app reads it: the owner (kind `member`) or the reason it is nobody's (kind `not_member`). */
export type StripeCustomerDecision = {
  id: string;
  stripeCustomerId: string;
  /** Set when kind is `member`. */
  memberId: string | null;
  /** What staff wrote; staff only, never in the Activity Log. */
  note: string | null;
  decidedBy: string | null;
  decidedAt: string;
} & ({ kind: "member"; reason: null } | { kind: "not_member"; reason: NotMemberReason });

/** What the matcher needs of a decision. */
export type MatcherDecision = Pick<StripeCustomerDecision, "stripeCustomerId" | "kind" | "memberId">;

/** The note, trimmed, or null when blank. */
export function cleanDecisionNote(note: string | null | undefined): string | null {
  const trimmed = (note ?? "").trim();
  return trimmed === "" ? null : trimmed;
}

/** Why a "not a member" decision with this reason and note can't be saved, or null when it can. */
export function notMemberProblem(reason: unknown, note: string | null | undefined): string | null {
  if (!isNotMemberReason(reason)) return "Choose why this customer is not a member.";
  const clean = cleanDecisionNote(note);
  if (reason === "other" && !clean) return "Say in the note why this customer is not a member.";
  if (clean && clean.length > DECISION_NOTE_MAX) return `Keep the note under ${DECISION_NOTE_MAX} characters.`;
  return null;
}
