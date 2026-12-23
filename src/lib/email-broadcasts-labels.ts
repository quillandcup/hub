// Client-safe: the audience panel imports this, so nothing server-only may come in.

export const EXCLUSION_REASONS = ["no_valid_email", "kajabi_unsubscribed", "kajabi_unknown", "marketing_off", "bounced_or_complained", "already_sent"] as const;
export type ExclusionReason = (typeof EXCLUSION_REASONS)[number];

/** What each reason means, in the words staff read next to its count. */
export const EXCLUSION_LABELS: Record<ExclusionReason, string> = {
  no_valid_email: "No usable email address",
  kajabi_unsubscribed: "Unsubscribed in Kajabi",
  kajabi_unknown: "Kajabi consent not known yet",
  marketing_off: "Turned off news and offers in the Hub",
  bounced_or_complained: "Address bounced or marked an email as spam",
  already_sent: "Already sent this email",
};
