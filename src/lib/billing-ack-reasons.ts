/**
 * What the `billing_acknowledgements.reason` column holds. Staff only DISMISS a billing reconciliation row with a
 * note ("I looked, nothing fits, here is why"): who paid (comped, gifted, scholarship) is recorded as Sponsored
 * access, and hiatus, program and forfeit are facts of their own. So there is one reason, `dismissed`, and the table's
 * check allows nothing else. No imports, so anything may read it. The rest of the rules are in
 * `src/lib/billing-acknowledgements.ts`.
 */

export type AckReason = "dismissed";

/** The reason every dismissal is stored with. */
export const DISMISS_REASON: AckReason = "dismissed";

export const ACK_NOTE_MAX = 500;
