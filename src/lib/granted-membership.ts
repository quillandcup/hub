/**
 * Membership staff granted in the Kajabi admin. Kajabi's purchases list leaves out an offer staff grant, so such a
 * member has no purchase and no Kajabi stint; the offer holders import (`bronze.kajabi_offer_holders`,
 * `src/lib/courses/offer-holders.ts`) is the only place the grant shows. Without this rule they read as "lead".
 *
 * The rule: a live holder of an offer that is a membership (`isMembershipOffer`, and a subscription, the same test as a
 * Kajabi stint: `isRealMembershipStint`) with no purchase of their own for that offer is a member from the grant day on.
 * A holder who also has a purchase of that offer is a buyer: the purchase is their stint, so the grant is not counted a
 * second time. It becomes a `CoverageWindow` like sponsored access and a membership paid directly in Stripe
 * (`src/lib/membership-coverage.ts`), so the Membership Timeline, tenure, the batch counts and the members processing
 * all read it through the one "other coverage" input.
 *
 * - **Grant day**: `granted_on` (the day Kajabi's admin shows, captured by `src/lib/courses/granted-on.ts`) when it is
 *   stored, else the Eastern day the Hub first saw the holder (`first_seen_at`, never earlier than the real grant).
 * - **Revoked** (`deleted_at` set): the window ends on the Eastern day the Hub noticed, exclusive, so they are not a
 *   member from then on. A revoke that is not after the start covers nothing.
 * - Kajabi does not say who granted it: there is no "granted by".
 */
import { isMembershipOffer } from "@/lib/membership";
import { orgYmd } from "@/lib/org-week";
import type { CoverageWindow } from "@/lib/membership-coverage";

export const GRANTED_LABEL = "Granted in Kajabi";

/** What is read of a holder row. Keyed by Kajabi ids; the address is on the contact. */
export interface GrantHolder {
  offer_kajabi_id: string;
  contact_kajabi_id: string;
  first_seen_at: string;
  granted_on: string | null;
  deleted_at: string | null;
}

/** The ids of the offers that make a member: a subscription whose name says membership (the Kajabi stint rule). */
export function membershipOfferIds(offers: readonly { kajabi_offer_id: string; name: string | null; data: unknown }[]): Set<string> {
  const ids = new Set<string>();
  for (const o of offers) {
    const subscription = (o.data as { attributes?: { subscription?: boolean } } | null)?.attributes?.subscription === true;
    if (subscription && isMembershipOffer(o.name ?? "")) ids.add(o.kajabi_offer_id);
  }
  return ids;
}

/** The first Eastern day of a grant: the captured day, else the day the Hub first saw the holder. */
export function grantDay(holder: Pick<GrantHolder, "granted_on" | "first_seen_at">): string {
  return holder.granted_on ?? orgYmd(new Date(holder.first_seen_at));
}

/**
 * The window one holder row covers, or null when it is not a grant of membership (another offer, or the person bought
 * it: `boughtOfferIds`) or covers no whole day.
 */
export function grantedWindow(holder: GrantHolder, membershipIds: ReadonlySet<string>, boughtOfferIds: ReadonlySet<string>): CoverageWindow | null {
  if (!membershipIds.has(holder.offer_kajabi_id) || boughtOfferIds.has(holder.offer_kajabi_id)) return null;
  const start = grantDay(holder);
  const end = holder.deleted_at ? orgYmd(new Date(holder.deleted_at)) : null;
  if (end !== null && end <= start) return null;
  return { start, end, label: GRANTED_LABEL, source: "granted" };
}

/**
 * Every grant window by canonical email. `emailOfContact` turns a Kajabi contact id into the member's canonical email
 * (null for a contact the Hub does not have, whose holder rows are left for a later run); `boughtByEmail` is the offers
 * each person has a purchase of, of any status.
 */
export function grantedWindowsByEmail(
  holders: readonly GrantHolder[],
  membershipIds: ReadonlySet<string>,
  emailOfContact: (contactKajabiId: string) => string | null,
  boughtByEmail: ReadonlyMap<string, ReadonlySet<string>>
): Map<string, CoverageWindow[]> {
  const byEmail = new Map<string, CoverageWindow[]>();
  for (const holder of holders) {
    const email = emailOfContact(holder.contact_kajabi_id);
    if (!email) continue;
    const window = grantedWindow(holder, membershipIds, boughtByEmail.get(email) ?? new Set());
    if (window) byEmail.set(email, [...(byEmail.get(email) ?? []), window]);
  }
  return byEmail;
}

/** Whether a window is a grant that is still on (live holder): the member is active today. */
export const isLiveGrant = (w: Pick<CoverageWindow, "source" | "end">) => w.source === "granted" && w.end === null;
