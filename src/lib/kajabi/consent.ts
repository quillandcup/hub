/**
 * Marketing-email consent from Kajabi. Kajabi is the only record of who unsubscribed, so the contact's `subscribed`
 * flag (kept raw in `bronze.kajabi_contacts.data`) is projected onto `members.kajabi_subscribed` on every members
 * processing run. Only `true` is consent: a missing or non-boolean value is unknown (null), never true.
 */

export type KajabiConsent = { kajabi_subscribed: boolean | null; kajabi_subscribed_synced_at: string | null };

/** The consent a Bronze contact row carries: its `subscribed` flag and when the row was imported. */
export function kajabiConsentOf(contact: { imported_at?: string | null; data?: unknown }): KajabiConsent {
  const subscribed = (contact.data as { attributes?: { subscribed?: unknown } } | null | undefined)?.attributes?.subscribed;
  if (typeof subscribed !== "boolean") return { kajabi_subscribed: null, kajabi_subscribed_synced_at: null };
  return { kajabi_subscribed: subscribed, kajabi_subscribed_synced_at: contact.imported_at ?? null };
}

/**
 * Two Kajabi contacts that are one member: false if either is false, null if either is unknown, true only when both
 * are. The older sync time is kept, since the answer is only as fresh as its oldest part.
 */
export function mergeKajabiConsent(a: KajabiConsent, b: KajabiConsent): KajabiConsent {
  const subscribed =
    a.kajabi_subscribed === false || b.kajabi_subscribed === false ? false
    : a.kajabi_subscribed === true && b.kajabi_subscribed === true ? true
    : null;
  const times = [a.kajabi_subscribed_synced_at, b.kajabi_subscribed_synced_at];
  const synced = subscribed === null || times.includes(null) ? null : times.sort()[0];
  return { kajabi_subscribed: subscribed, kajabi_subscribed_synced_at: synced };
}
