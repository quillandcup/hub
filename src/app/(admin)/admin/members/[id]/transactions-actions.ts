"use server";

import { requireActionPermission } from "@/lib/admin-auth";
import { getRepos, getServiceRepos } from "@/lib/data/server";
import { isId } from "@/lib/ids";
import type { AckView } from "@/lib/billing-acknowledgements";
import { loadAcknowledgements } from "@/lib/billing-acknowledgements-loader";
import { acknowledgementsForSchedules } from "@/lib/billing-issues";
import { easternDay, type PurchaseSchedule } from "@/lib/billing-reconciliation";
import { clock } from "@/lib/clock";
import { can } from "@/lib/permissions";
import { loadMemberSchedules } from "@/lib/billing-reconciliation-loader";
import { buildTransactions, stripeLookupEmails, type TransactionRow } from "@/lib/member-transactions";
import { getMemberDisplayName } from "@/lib/member-display-name";
import { sponsorablePurchases, withEventChoices, type SponsorablePurchase, type SponsoredAccessView } from "@/lib/sponsored-access";
import type { Repos } from "@/lib/data/repos";

export type TransactionsResult =
  | { error: string }
  | {
      rows: TransactionRow[];
      customerCount: number;
      schedules: PurchaseSchedule[];
      /** What staff decided about a schedule row, by row key; only for staff who may read the billing reconciliation page. */
      acknowledgements?: Record<string, AckView>;
      /** The person may mark rows and undo it (`billing.reconciliation.acknowledge`). */
      canAcknowledge?: boolean;
      /** Who paid for the member's access when they did not; only for staff who may read it (`members.sponsored_access.read`). */
      sponsored?: SponsoredAccessView[];
      /** The member's event, course and program purchases a sponsored access row can cover. */
      sponsorablePurchases?: SponsorablePurchase[];
      /** The person may add, change, end and delete sponsored access (`members.sponsored_access.write`). */
      canEditSponsored?: boolean;
      /** The member's display name, for the forms. */
      memberName?: string;
      /** Today as an Eastern day. */
      today?: string;
    };

/** The member's sponsored access as the tab shows it: givers by display name, purchases by their label in the schedules. */
async function sponsoredViews(repos: Repos, memberId: string, purchases: SponsorablePurchase[]): Promise<SponsoredAccessView[]> {
  const rows = await repos.sponsoredAccess.ofMember(memberId);
  const giverIds = [...new Set(rows.map((r) => r.giverMemberId).filter((id): id is string => !!id))];
  const givers = giverIds.length > 0 ? await repos.members.byIds(giverIds) : [];
  const names = new Map(givers.map((m) => [m.id, getMemberDisplayName({ name: m.name, display_name: m.displayName })]));
  return rows.map((row) => ({
    ...row,
    giverName: row.giverMemberId ? (names.get(row.giverMemberId) ?? null) : null,
    purchaseLabel:
      row.covers === "membership"
        ? null
        : (purchases.find((p) => (row.kajabiPurchaseId && p.kajabiPurchaseId === row.kajabiPurchaseId) || (!row.kajabiPurchaseId && row.eventId && p.eventId === row.eventId))?.label ?? null),
  }));
}

/** What the tab adds about sponsored access, for whoever may read it. */
async function sponsoredPart(auth: Parameters<typeof can>[0], memberId: string, schedules: PurchaseSchedule[]) {
  if (!can(auth, "members.sponsored_access.read")) return {};
  const purchases = withEventChoices(sponsorablePurchases(schedules), await getServiceRepos().events.choices());
  return {
    today: easternDay(new Date(clock.now()).toISOString()),
    sponsored: await sponsoredViews(getServiceRepos(), memberId, purchases),
    sponsorablePurchases: purchases,
    canEditSponsored: can(auth, "members.sponsored_access.write"),
  };
}

/**
 * A member's Stripe invoices and payments, read when their Transactions tab opens (every other tab's data is
 * loaded with the page, but this one is only wanted by staff who ask for it). Bronze billing is service-role only,
 * so the permission is checked here first. Customers are found by the linked id plus every email the member has
 * (primary and aliases), because a checkout can create a second customer under an old address.
 * TODO(docs/TODO.md: "Support several Stripe customers per member"): read the link table once it exists.
 */
export async function loadMemberTransactions(memberId: string): Promise<TransactionsResult> {
  const auth = await requireActionPermission("member.transactions_tab");
  if (!auth.ok) return { error: auth.error };
  if (!isId(memberId, "mbr")) return { error: "Member not found." };
  try {
    const repos = await getRepos();
    const [member, aliases] = await Promise.all([repos.members.adminView(memberId), repos.aliases.emailsOf(memberId)]);
    if (!member) return { error: "Member not found." };

    const billing = getServiceRepos().billing;
    const byEmail = await billing.stripeCustomers({ emails: stripeLookupEmails([member.email, ...aliases.map((a) => a.alias_email)]) });
    const customerIds = [...new Set([member.stripeCustomerId, ...byEmail.map((c) => c.stripe_customer_id)].filter((c): c is string => !!c))];
    const memberName = getMemberDisplayName({ name: member.name, display_name: member.displayName });
    if (customerIds.length === 0) return { rows: [], customerCount: 0, schedules: [], memberName, ...(await sponsoredPart(auth, member.id, [])) };

    const [invoices, charges] = await Promise.all([billing.stripeInvoices({ customerIds }), billing.stripeCharges({ customerIds })]);
    const productIds = [...new Set(invoices.map((i) => i.stripe_product_id).filter((p): p is string => !!p))];
    const products = await billing.stripeProductsByIds(productIds);
    const names = new Map(products.map((p) => [p.stripe_product_id, p.name]));
    const schedules = await loadMemberSchedules(getServiceRepos(), { id: member.id, status: member.status }, customerIds, invoices, charges);
    // Acknowledgements are read by whoever may read the reconciliation page, so a tab opened by anyone else shows none.
    const acknowledgements = can(auth, "billing.reconciliation.read")
      ? await loadAcknowledgements(getServiceRepos()).then(({ acks, staff }) => acknowledgementsForSchedules(schedules, acks, staff))
      : {};
    return {
      rows: buildTransactions(invoices, charges, names),
      customerCount: customerIds.length,
      schedules,
      acknowledgements,
      canAcknowledge: can(auth, "billing.reconciliation.acknowledge"),
      memberName,
      ...(await sponsoredPart(auth, member.id, schedules)),
    };
  } catch (error) {
    console.error("[member-transactions] load failed:", error instanceof Error ? error.message : error);
    return { error: "Couldn't load the transactions." };
  }
}
