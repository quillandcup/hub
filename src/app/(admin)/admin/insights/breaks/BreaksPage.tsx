import Link from "next/link";
import { Tabs } from "@/components/Tabs";
import { requirePermission } from "@/lib/admin-auth";
import { getServiceRepos } from "@/lib/data/server";
import { clock } from "@/lib/clock";
import { fetchBreaksData, type BreakKindData } from "@/lib/membership-breaks-data";
import { formatAway, type BreakKind, type BreakStats } from "@/lib/membership-breaks";
import { BREAKS_BASE_PATH, BREAKS_TAB_IDS, BREAKS_TAB_LABELS, BREAKS_TITLE, type BreaksTab } from "./tabs";
import BreaksChart from "./BreaksChart";
import BreakMembersTable from "./BreakMembersTable";

function pct(num: number, denom: number): string {
  if (denom === 0) return "—";
  return `${((num / denom) * 100).toFixed(1)}%`;
}

const KIND_FOR_TAB: Record<BreaksTab, BreakKind> = { cancellations: "cancellation", hiatuses: "hiatus" };

const KIND_COPY: Record<BreakKind, { took: string; chartTitle: string; started: string; returned: string; empty: string }> = {
  cancellation: {
    took: "cancelled at least once",
    chartTitle: "Cancellations and returns by month",
    started: "Cancelled",
    returned: "Came back",
    empty: "No cancellations yet.",
  },
  hiatus: {
    took: "went on hiatus at least once",
    chartTitle: "Hiatuses and returns by month",
    started: "Went on hiatus",
    returned: "Came back",
    empty: "No hiatuses yet.",
  },
};

export default async function BreaksPage({ tab }: { tab: BreaksTab }) {
  await requirePermission("analytics.resubscriptions.read");
  // Service role: Stripe invoices and charges, which decide whether a trial converted, are service
  // role only. The caller was checked above.
  const data = await fetchBreaksData(getServiceRepos(), new Date(clock.now()));

  return (
    <div className="min-h-screen bg-canvas dark:bg-slate-950">
      <header className="border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
        <div className="container mx-auto px-6 py-4">
          <Link href="/admin" className="text-plum-600 hover:text-plum-700 dark:text-plum-400 text-sm mb-2 inline-block">
            ← Back to Dashboard
          </Link>
          <h1 className="text-2xl font-bold text-slate-800 dark:text-slate-100">{BREAKS_TITLE}</h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
            Members who stepped away, by cancelling or going on hiatus, and how many came back. A hiatus during which the
            subscription was also cancelled counts once, as a hiatus.
          </p>
        </div>
      </header>

      <main className="container mx-auto px-6 py-8 space-y-8">
        <section aria-labelledby="breaks-overall" className="space-y-3">
          <h2 id="breaks-overall" className="text-base font-semibold text-slate-800 dark:text-slate-100">
            All breaks
          </h2>
          <OverallCards stats={data.overall} />
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Shares of everyone who was ever a member are the fair rates. Shares of current members only count the people
            who stayed, so they run higher.
          </p>
        </section>

        <Tabs
          key={tab}
          basePath={BREAKS_BASE_PATH}
          initialTab={tab}
          pageTitle={{ section: BREAKS_TITLE }}
          tabs={BREAKS_TAB_IDS.map((id) => ({
            id,
            label: BREAKS_TAB_LABELS[id],
            content: <KindPanel kind={KIND_FOR_TAB[id]} data={data[KIND_FOR_TAB[id]]} />,
          }))}
        />
      </main>
    </div>
  );
}

function OverallCards({ stats }: { stats: BreakStats }) {
  return (
    <div className="@container">
      <div className="grid grid-cols-1 @pair:grid-cols-2 @cards:grid-cols-4 gap-4">
        <StatCard value={String(stats.everMembers)} label="Members ever" sub={`${stats.currentMembers} today`} />
        <StatCard
          value={pct(stats.membersWithBreak, stats.everMembers)}
          label="Took a break"
          sub={`${stats.membersWithBreak} of ${stats.everMembers} members ever`}
        />
        <StatCard
          value={pct(stats.currentMembersWithBreak, stats.currentMembers)}
          label="Of current members"
          sub={`${stats.currentMembersWithBreak} of ${stats.currentMembers} have had a break`}
        />
        <StatCard
          value={pct(stats.membersWhoReturned, stats.membersWithSettledBreak)}
          label="Came back"
          sub={`${stats.membersWhoReturned} of ${stats.membersWithSettledBreak} whose break is over`}
        />
      </div>
    </div>
  );
}

function KindPanel({ kind, data }: { kind: BreakKind; data: BreakKindData }) {
  const { stats } = data;
  const copy = KIND_COPY[kind];
  return (
    <div className="space-y-8">
      <div className="@container">
        <div className="grid grid-cols-1 @pair:grid-cols-2 @cards:grid-cols-3 gap-4">
          <StatCard
            value={pct(stats.membersWithBreak, stats.everMembers)}
            label="Of all members ever"
            sub={`${stats.membersWithBreak} of ${stats.everMembers} ${copy.took}`}
          />
          <StatCard
            value={pct(stats.currentMembersWithBreak, stats.currentMembers)}
            label="Of current members"
            sub={`${stats.currentMembersWithBreak} of ${stats.currentMembers} ${copy.took}`}
          />
          <StatCard
            value={pct(stats.membersWhoReturned, stats.membersWithSettledBreak)}
            label="Came back"
            sub={`${stats.membersWhoReturned} of ${stats.membersWithSettledBreak} whose ${kind === "hiatus" ? "hiatus" : "cancellation"} is over`}
          />
          <StatCard
            value={pct(stats.returnedThenGone, stats.membersWhoReturned)}
            label="Came back, then left"
            sub={`${stats.returnedThenGone} of the ${stats.membersWhoReturned} who came back`}
          />
          <StatCard
            value={stats.medianDaysAway === null ? "—" : formatAway(stats.medianDaysAway)}
            label="Typical time away"
            sub="median, for those who came back"
          />
          {kind === "hiatus" ? (
            <StatCard value={String(stats.onHiatusNow)} label="On hiatus now" sub={`${stats.membersWithRepeatBreaks} have gone more than once`} />
          ) : (
            <StatCard value={String(stats.membersWithRepeatBreaks)} label="More than once" sub="members who cancelled twice or more" />
          )}
        </div>
      </div>

      <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-6">
        <h2 className="text-base font-semibold text-slate-800 dark:text-slate-100 mb-4">{copy.chartTitle}</h2>
        <BreaksChart data={data.byMonth} startedLabel={copy.started} returnedLabel={copy.returned} />
      </div>

      <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800">
          <h2 className="text-base font-semibold text-slate-800 dark:text-slate-100">Members</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            {data.members.length} member{data.members.length !== 1 ? "s" : ""} who {copy.took}
          </p>
        </div>
        {data.members.length === 0 ? (
          <div className="p-12 text-center text-slate-500 dark:text-slate-400 text-sm">{copy.empty}</div>
        ) : (
          <BreakMembersTable kind={kind} members={data.members} />
        )}
      </div>
    </div>
  );
}

function StatCard({ value, label, sub }: { value: string; label: string; sub?: string }) {
  return (
    <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-6 text-center">
      <div className="text-4xl font-bold text-plum-600 dark:text-plum-400 tabular-nums">{value}</div>
      <div className="text-sm font-medium text-slate-700 dark:text-slate-300 mt-1">{label}</div>
      {sub && <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">{sub}</div>}
    </div>
  );
}
