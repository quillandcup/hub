import Link from "next/link";
import type { BillingOverview as Overview } from "@/lib/billing-reconciliation-loader";
import { HUB_STATUS_FILTERS, ISSUE_GROUPS, buildIssues, issueTotals, issuesIn, parseHubStatusFilter, parseIssueFilter, parseShowAcknowledged, selectIssues, splitByAcknowledgement, type HubStatusFilterId, type IssueFilter } from "@/lib/billing-issues";
import type { AckRecord } from "@/lib/billing-acknowledgements";
import { moneyAtStake } from "@/lib/billing-issue-totals";
import Tooltip from "@/components/Tooltip";
import BillingIssuesTable from "./BillingIssuesTable";
import HubStatusSelect from "./HubStatusSelect";

const BASE = "/admin/hygiene/reconciliation";

/** The page for a group (or an old narrower filter id, kept as it was typed), a Hub status, and whether acknowledged rows are shown. */
function hrefFor(filter: string | null, hub: HubStatusFilterId, showAcknowledged: boolean): string {
  const query = new URLSearchParams();
  if (filter) query.set("filter", filter);
  if (hub !== "all") query.set("hub", hub);
  if (showAcknowledged) query.set("ack", "1");
  const text = query.toString();
  return text ? `${BASE}?${text}` : BASE;
}

/**
 * The summary, a handful of "what do I do" groups plus a Hub status, and every schedule row that needs a look as one
 * table row (`BillingIssuesTable`): what is at stake, how long it has waited, and the Stripe transactions behind it.
 * The filter and the Hub status live in the URL; counts are rows, not members.
 */
export default function BillingOverview({
  overview,
  filter,
  hub,
  ack,
  acknowledgements = new Map(),
  staff = new Map(),
  canAcknowledge = false,
  canSponsor = false,
}: {
  overview: Overview;
  filter?: string;
  hub?: string;
  /** `?ack=1`: show the rows staff acknowledged too (hidden by default). */
  ack?: string;
  /** The active acknowledgements by row key, and who made them (sign-in emails by user id). */
  acknowledgements?: ReadonlyMap<string, AckRecord>;
  staff?: ReadonlyMap<string, string>;
  /** The person may mark rows and undo it (`billing.reconciliation.acknowledge`). */
  canAcknowledge?: boolean;
  /** The person may record sponsored access (`members.sponsored_access.write`). */
  canSponsor?: boolean;
}) {
  if (overview.counts.invoices === 0) {
    return <p className="text-sm text-slate-600 dark:text-slate-400">No Stripe invoices are imported yet, so there is nothing to line up.</p>;
  }

  const everything = buildIssues(overview, acknowledgements, staff);
  const showAcknowledged = parseShowAcknowledged(ack);
  const chosen: IssueFilter = parseIssueFilter(filter);
  const hubId = parseHubStatusFilter(hub);
  // The rows an acknowledgement settles are off the to-do list: out of the counts and the dollars at stake, shown only when asked.
  const issues = showAcknowledged ? everything : splitByAcknowledgement(everything).open;
  const shown = selectIssues(issues, { filter: chosen, hub: hubId });
  const totals = issueTotals(splitByAcknowledgement(shown).open);
  const settled = issueTotals(splitByAcknowledgement(selectIssues(everything, { filter: chosen, hub: hubId })).acknowledged);
  const settledMoney = settled.byCurrency.length > 0 ? moneyAtStake(settled.byCurrency) : "";
  const groupLabel = chosen.legacy?.label ?? ISSUE_GROUPS.find((g) => g.id === chosen.group)?.label ?? "All";
  const money = moneyAtStake(totals.byCurrency);
  const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

  const chips = [{ id: null, label: "All", hint: undefined, count: issuesIn(issues, null, hubId).length }, ...ISSUE_GROUPS.map((g) => ({ id: g.id as string, label: g.label, hint: g.hint as string | undefined, count: issuesIn(issues, g.id, hubId).length }))];
  const activeChip = chosen.legacy ? undefined : (chosen.group ?? null);
  const filterId = chosen.legacy?.id ?? chosen.group;

  return (
    <div className="space-y-6">
      <p className="text-sm text-slate-600 dark:text-slate-400">
        {overview.counts.linkedMembers} members with a Stripe customer, {overview.counts.invoices} invoices and {overview.counts.purchases} event, program and course purchases, as of {overview.today}.
      </p>

      {overview.counts.unrecognisedKajabiCharges > 0 && (
        <p role="status" className="rounded border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-200">
          {plural(overview.counts.unrecognisedKajabiCharges, "Stripe charge has", "Stripe charges have")} Kajabi metadata in a shape this page does not recognise, so their purchases may show as missing a payment.
        </p>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <nav aria-label="Filter" className="flex flex-wrap gap-2 text-sm">
          {chips.map((c) => (
            <Tooltip key={c.id ?? "all"} content={c.hint}>
              <Link
                href={hrefFor(c.id, hubId, showAcknowledged)}
                aria-current={c.id === activeChip ? "page" : undefined}
                className={`rounded-full border px-3 py-1 ${c.id === activeChip ? "bg-plum-600 text-white border-plum-600" : "border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-300"}`}
              >
                {c.label} ({c.count})
              </Link>
            </Tooltip>
          ))}
        </nav>
        <HubStatusSelect
          value={hubId}
          options={HUB_STATUS_FILTERS.map((f) => ({
            id: f.id,
            label: `${f.label} (${selectIssues(issues, { filter: chosen, hub: f.id }).length})`,
            href: hrefFor(filterId, f.id, showAcknowledged),
          }))}
        />
      </div>

      {chosen.legacy && (
        <p className="text-sm text-slate-600 dark:text-slate-400">
          Narrowed to &ldquo;{chosen.legacy.label}&rdquo;.{" "}
          <Link href={hrefFor(null, hubId, showAcknowledged)} className="text-plum-600 hover:underline dark:text-plum-400">
            Show all
          </Link>
        </p>
      )}

      <section className="bg-white dark:bg-slate-900 rounded-lg shadow border border-slate-200 dark:border-slate-800">
        <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 border-b border-slate-200 px-6 py-4 dark:border-slate-800">
          <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">Needs a look: {groupLabel}</h2>
          <p className="text-sm text-slate-600 dark:text-slate-400" data-testid="issue-totals">
            <strong className={totals.rows > 0 ? "text-orange-600 dark:text-orange-400" : "text-green-600 dark:text-green-400"}>{plural(totals.rows, "issue", "issues")}</strong> for {plural(totals.members, "member", "members")}, {money} at stake
          </p>
        </div>
        {(settled.rows > 0 || showAcknowledged) && (
          <p className="border-b border-slate-200 px-6 py-2 text-sm text-slate-600 dark:border-slate-800 dark:text-slate-400" data-testid="acknowledged-totals">
            {settled.rows} acknowledged{settledMoney ? `, ${settledMoney}` : ""}, left out of the count above.{" "}
            <Link href={hrefFor(filterId, hubId, !showAcknowledged)} className="text-plum-600 hover:underline dark:text-plum-400">
              {showAcknowledged ? "Hide acknowledged" : "Show acknowledged"}
            </Link>
          </p>
        )}
        <BillingIssuesTable
          issues={shown}
          canAcknowledge={canAcknowledge}
          canSponsor={canSponsor}
          resetKey={`${filterId ?? ""}|${hubId}`}
          emptyText={settled.rows > 0 && !showAcknowledged ? "Nothing is left to look at." : chosen.group === null && !chosen.legacy && hubId === "all" ? "Every billing day lines up." : "Nothing here."}
        />
      </section>
    </div>
  );
}
