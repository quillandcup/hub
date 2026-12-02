/**
 * What the `billing_acknowledgements.reason` column holds, and how it is read. Staff now only DISMISS a billing
 * reconciliation row with a note ("I looked, nothing fits, here is why"): who paid (comped, gifted, scholarship) is
 * recorded as Sponsored access, and hiatus, program and forfeit are facts of their own. So there is one reason to
 * write, and the older five are history: they read as a plain dismissal, with the old reason kept as text beside it.
 * The column keeps its original check (`gift`, `comp`, `forfeited`, `paid_elsewhere`, `other`) until the contract step
 * (docs/TODO.md, "Sponsored access: the rest of the series"), so a new dismissal is stored as `other`, which the table
 * already requires a note for. No imports, so anything may read it (the Activity Log's sentences do). The rest of the
 * rules are in `src/lib/billing-acknowledgements.ts`.
 */

export const ACK_REASONS = ["gift", "comp", "forfeited", "paid_elsewhere", "other"] as const;
export type AckReason = (typeof ACK_REASONS)[number];

/** The reason every new dismissal is stored with (the column's own "something else", which needs a note). */
export const DISMISS_REASON: AckReason = "other";

/** The reasons of marks made before dismissing replaced them. They count as plain dismissals, nothing more. */
export const LEGACY_ACK_REASONS: readonly AckReason[] = ["gift", "comp", "forfeited", "paid_elsewhere"];

/** What the old reasons were called, kept as history beside the note. */
export const ACK_REASON_LABELS: Record<AckReason, string> = {
  gift: "Gift",
  comp: "Complimentary",
  forfeited: "Forfeited",
  paid_elsewhere: "Paid elsewhere",
  other: "Other",
};

/** The phrase the Activity Log uses for an old reason: "dismissed ... billing row (marked as complimentary at the time)". */
export const ACK_REASON_PHRASES: Record<AckReason, string> = {
  gift: "a gift",
  comp: "complimentary",
  forfeited: "forfeited",
  paid_elsewhere: "paid outside Stripe",
  other: "something else",
};

export const ACK_NOTE_MAX = 500;

export const isAckReason = (value: unknown): value is AckReason => typeof value === "string" && (ACK_REASONS as readonly string[]).includes(value);

/** Whether a stored reason is one of the old ones that a dismissal replaced. */
export const isLegacyAckReason = (reason: AckReason): boolean => LEGACY_ACK_REASONS.includes(reason);
