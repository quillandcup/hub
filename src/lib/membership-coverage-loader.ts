/**
 * Reads the membership coverage no Kajabi stint backs (`src/lib/membership-coverage.ts`) for one member, or for everyone
 * at once. Sponsored access and the Stripe tables are admin (or service role) only: pass repositories that can read
 * them, after the caller has checked permission.
 */
import type { Repos } from "@/lib/data/repos";
import { MEMBERSHIP_PRODUCT_NAMES } from "@/lib/membership";
import { directStripeWindowsByCustomer, sponsoredMembershipWindows, type CoverageWindow } from "@/lib/membership-coverage";
import { grantedWindowsByEmail, membershipOfferIds } from "@/lib/granted-membership";
import { orgYmd } from "@/lib/org-week";
import { clock } from "@/lib/clock";

type CoverageRepos = Pick<Repos, "billing" | "kajabiCourses" | "sponsoredAccess">;

/** The Stripe product ids of the membership (the same products the billing reconciliation reads). */
export async function membershipProductIds(repos: Pick<Repos, "billing">): Promise<Set<string>> {
  const products = await repos.billing.stripeProductsByName([...MEMBERSHIP_PRODUCT_NAMES]);
  return new Set(products.map((p) => p.stripe_product_id));
}

/** The Eastern day today. */
export const coverageToday = () => orgYmd(new Date(clock.now()));

/**
 * One member's coverage: their sponsored membership periods, and the direct Stripe membership subscriptions of the
 * Stripe customers under any of their emails (the canonical one and its aliases), never another member's, and a membership
 * offer staff granted in Kajabi (a live or revoked holder of it with no purchase of their own: `src/lib/granted-membership.ts`).
 */
export async function loadMemberCoverage(repos: CoverageRepos, memberId: string, emails: string[], today = coverageToday()): Promise<CoverageWindow[]> {
  const wanted = [...new Set(emails.filter(Boolean).map((e) => e.toLowerCase()))];
  const [sponsored, customers, productIds] = await Promise.all([
    repos.sponsoredAccess.ofMember(memberId),
    wanted.length > 0 ? repos.billing.stripeCustomers({ emails: wanted }) : Promise.resolve([]),
    membershipProductIds(repos),
  ]);
  const customerIds = customers.map((c) => c.stripe_customer_id);
  const subscriptions = customerIds.length > 0 && productIds.size > 0 ? await repos.billing.stripeSubscriptionsByCustomers(customerIds) : [];
  const direct = directStripeWindowsByCustomer(subscriptions, productIds, today);
  const granted = await loadGrantedWindows(repos, wanted);
  return [...sponsoredMembershipWindows(sponsored), ...customerIds.flatMap((id) => direct.get(id) ?? []), ...granted];
}

/** One member's grant windows: the holder rows of their Kajabi contacts for a membership offer they have no purchase of. */
async function loadGrantedWindows(repos: CoverageRepos, emails: string[]): Promise<CoverageWindow[]> {
  const contacts = (await Promise.all(emails.map((e) => repos.billing.kajabiContactsByEmail(e)))).flat();
  if (contacts.length === 0) return [];
  const membershipIds = membershipOfferIds(await repos.billing.kajabiOfferRows());
  if (membershipIds.size === 0) return [];
  const contactIds = new Set(contacts.map((c) => c.kajabi_contact_id));
  const holders = (await repos.kajabiCourses.offerHolders([...membershipIds])).filter((h) => contactIds.has(h.contact_kajabi_id));
  if (holders.length === 0) return [];
  const customers = await repos.billing.kajabiCustomers({ emails });
  const purchases = customers.length > 0 ? await repos.billing.kajabiPurchasesByCustomers(customers.map((c) => c.kajabi_customer_id)) : [];
  const bought = new Set(purchases.flatMap((p) => (p.kajabi_offer_id ? [p.kajabi_offer_id] : [])));
  // One person: every address is the same email key.
  return [...grantedWindowsByEmail(holders, membershipIds, () => "member", new Map([["member", bought]])).values()].flat();
}
