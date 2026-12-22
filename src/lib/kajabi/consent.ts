/**
 * Marketing-email consent from Kajabi. Kajabi is the only record of who unsubscribed, so the contact's `subscribed`
 * flag (kept raw in `bronze.kajabi_contacts.data`) is projected onto `members.kajabi_subscribed` on every members
 * processing run. Only `true` is consent: a missing or non-boolean value is unknown (null), never true.
 */

export type KajabiConsent = { kajabi_subscribed: boolean | null };

/** The consent a Bronze contact row carries: its `subscribed` flag. */
export function kajabiConsentOf(contact: { data?: unknown }): KajabiConsent {
  const subscribed = (contact.data as { attributes?: { subscribed?: unknown } } | null | undefined)?.attributes?.subscribed;
  return { kajabi_subscribed: typeof subscribed === "boolean" ? subscribed : null };
}

/** Two Kajabi contacts that are one member: false if either is false, null if either is unknown, true only when both are true. */
export function mergeKajabiConsent(a: KajabiConsent, b: KajabiConsent): KajabiConsent {
  if (a.kajabi_subscribed === false || b.kajabi_subscribed === false) return { kajabi_subscribed: false };
  return { kajabi_subscribed: a.kajabi_subscribed === true && b.kajabi_subscribed === true ? true : null };
}
