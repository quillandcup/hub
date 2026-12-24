import type { Metadata } from "next";
import RecordHistoryButton from "@/components/RecordHistoryButton";
import { createClient } from "@/lib/supabase/server";
import { createRepos } from "@/lib/data/repos";
import type { ZoomAttendeeRef } from "@/lib/data/zoom";
import Link from "next/link";
import ProcessOrphanedButton from "./ProcessOrphanedButton";
import ProcessOrphanedMeetingsButton from "./ProcessOrphanedMeetingsButton";
import { matchAttendeeToMember } from "@/lib/member-matching";
import { matchSlackUsersToMembers } from "@/lib/slack-matching";
import { detectDuplicates, withDuplicateAliases } from "@/lib/member-duplicates";
import { findStalePrivateChannels } from "@/lib/private-channel-access";
import { loadIgnoredAppearances } from "@/lib/ignored-zoom-appearances";
import { computeUnmatchedZoomNames } from "@/lib/unmatched-zoom-names";
import { buildAliasMap } from "@/lib/email-aliases";
import { groupByCanonical } from "@/lib/external-conflicts";
import { findMembersWithDisposableEmail } from "@/lib/disposable-email-members";
import { Suspense } from "react";
import { BillingIssuesCard, ReconciliationCardPlaceholder, SubscriptionMismatchCard, UnmatchedStripeCard } from "./ReconciliationCards";
import { requirePermission } from "@/lib/admin-auth";
import { formatDateInZone } from "@/lib/formatters";
import { getViewerTimeZone } from "@/lib/timezone";

export const metadata: Metadata = {
  title: "Data Health Dashboard",
};

export const dynamic = "force-dynamic";

export default async function DataHygienePage() {
  const timeZone = await getViewerTimeZone();
  const viewer = await requirePermission("data.hygiene.manage");
  const supabase = await createClient();

  // Fetch data quality metrics
  const [
    totalCalendarEvents,
    matchedCalendarEvents,
    unmatchedCalendarEvents,
    hostCoverage,
    totalZoomAttendees,
    totalMembers,
    totalAliases,
    ambiguousNameRows,
    slackUsersForMatching,
    ignoredSlackUserIds,
    oldUnmatchedEvents,
    lastSyncAt,
    lastProcessingAt,
    lastSlackSyncAt,
    lastSlackProcessing,
    lastKajabiSyncAt,
    lastKajabiProcessedAt,
    missingStripeCount,
    membersForDuplicates,
    slackChannelsForAccessCheck,
    undecidedZoomMeetings,
  ] = await Promise.all([
    createRepos(supabase).calendarEvents.count(),
    createRepos(supabase).prickles.countBySource("calendar"),
    createRepos(supabase).unmatchedEvents.countPending().catch(() => 0), // a failed count shows as none, as before
    // Prickles with and without hosts, split by whether their type takes a host
    createRepos(supabase).prickles.hostCoverage("calendar"),
    createRepos(supabase).zoom.attendeeCount().catch(() => 0), // a failed count shows as none, as before
    createRepos(supabase).members.count(),
    createRepos(supabase).aliases.nameAliasCount(),
    createRepos(supabase).zoom.unresolvedAmbiguousNames().catch(() => []), // a failed read shows none, as before
    // Slack users for unmatched-count (workspace member list stays well under 1000 rows)
    createRepos(supabase).slackUsers.list({ excludeSlackbot: true }),
    createRepos(supabase).slackWorkspace.ignoredUserIds().catch(() => new Set<string>()), // a failed read ignores nobody, as before
    // Find old unmatched events (queued before prickle_types migration)
    createRepos(supabase).unmatchedEvents.pendingQueuedBefore("2026-04-06 02:00:00", 10).catch(() => []), // Before prickle_types were added
    // Last calendar sync (use imported_at which updates on UPSERT)
    createRepos(supabase).calendarEvents.lastImportedAt(),
    // Last attendance processing (most recent PUP)
    createRepos(supabase).prickles.lastCreatedAt("zoom"),
    // Last Slack sync (bronze import — webhook or bulk import, both set imported_at).
    // Checked across both tables since a sync can land only reactions or only
    // messages depending on what happened in Slack during that window.
    createRepos(supabase).slackMessages.lastImportedAt().catch(() => null), // a failed read shows as never, as before
    // Last Slack processing (silver — member_activities uses DELETE+INSERT per date range,
    // so created_at reflects the most recent process/slack run)
    createRepos(supabase).activities.lastSlackWriteAt(),
    // Last Kajabi sync (bronze import via Kajabi API)
    createRepos(supabase).billing.lastKajabiContactImportAt().catch(() => null),
    // Last Kajabi processing (silver — reprocess_members_atomic unconditionally touches
    // updated_at for every kajabi-sourced member on each run)
    createRepos(supabase).members.lastKajabiProcessedAt(),
    // Active members missing Stripe customer ID
    createRepos(supabase).members.countWithoutStripeCustomer("active"),
    // Members for duplicate detection (limit 1000; members table stays small)
    createRepos(supabase).members.list({ orderBy: "name" }),
    // Slack channels Billie Bot can currently see (workspace channel count stays well under 1000)
    createRepos(supabase).slackWorkspace.channels().catch(() => []), // a failed read shows as none, as before
    // Meetings from a Zoom account that is excluded by default, waiting for someone to keep or ignore them
    createRepos(supabase).zoom.undecidedMeetingCount().catch(() => 0), // a failed count shows as none, as before
  ]);

  // Dedupe by zoom_name -- UNIQUE(zoom_name, zoom_email) doesn't dedupe when
  // zoom_email is NULL, so the same bare name can produce several rows.
  const ambiguousNamesCount = new Set(ambiguousNameRows.map((a) => a.zoom_name)).size;

  const duplicateGroups = detectDuplicates(await withDuplicateAliases(createRepos(supabase), membersForDuplicates));
  const duplicateCount = duplicateGroups.length;
  const stalePrivateChannels = findStalePrivateChannels(slackChannelsForAccessCheck);

  const calendarMatchRate = totalCalendarEvents && matchedCalendarEvents
    ? Math.round((matchedCalendarEvents / totalCalendarEvents) * 100)
    : 0;

  const hostedRequiring = hostCoverage.requiresHost.withHost;
  const unhostedRequiring = hostCoverage.requiresHost.withoutHost;

  // Host match rate: % of prickles requiring hosts that have hosts
  const totalRequiringHosts = (hostedRequiring || 0) + (unhostedRequiring || 0);
  const hostMatchRate = totalRequiringHosts > 0
    ? Math.round(((hostedRequiring || 0) / totalRequiringHosts) * 100)
    : 0;

  // Calculate orphaned events (imported but never processed)
  const orphanedEvents = (totalCalendarEvents || 0) - (matchedCalendarEvents || 0) - (unmatchedCalendarEvents || 0);

  // Calculate zoom match rate by counting zoom_attendees in processed meetings
  // Processed meetings = those with PUPs or calendar overlap (calculated below)
  const processedMeetingUuidsSet = new Set<string>();

  // Will be populated by orphaned meetings calculation below
  // (meeting is processed if it's NOT orphaned)

  // Get date range of orphaned events if any exist
  // We use the full calendar_events range as an approximation
  // The processing uses DELETE + INSERT so it's safe to reprocess the full range
  let orphanedDateRange = null;
  if (orphanedEvents > 0) {
    const span = await createRepos(supabase).calendarEvents.span();

    if (span) {
      orphanedDateRange = { fromDate: span.start, toDate: span.end };
    }
  }

  // Calculate orphaned Zoom meetings (meetings where attendees weren't processed)
  // Note: Meetings can be processed in two ways:
  // 1. Create new PUPs (prickles with source='zoom' and zoom_meeting_uuid)
  // 2. Match to existing calendar prickles (no new prickle, but attendance created)

  // CRITICAL: Must use same matching logic as processing to calculate meeting windows
  // Otherwise orphaned count will include unmatched attendee time ranges that never get processed

  // Load members and aliases for matching (same as processing does)
  const [membersForMatching, aliasesForMatching] = await Promise.all([
    createRepos(supabase).members.identities(),
    createRepos(supabase).aliases.nameAliases(),
  ]);

  // Unmatched Slack users (not matched, not ignored, not bots) — mirrors
  // /api/reports/unmatched-slack-users and the unmatched-slack hygiene page
  const slackMatchedUserIds = await matchSlackUsersToMembers(
    slackUsersForMatching || [],
    membersForMatching,
    aliasesForMatching || []
  );
  const unmatchedSlackUsersCount = (slackUsersForMatching || []).filter(
    u => !slackMatchedUserIds.has(u.user_id) && !ignoredSlackUserIds.has(u.user_id) && !u.is_bot
  ).length;

  // Reverse direction: active members with no matched Slack user at all —
  // catches members who never joined Slack (no slack_users row to be
  // "unmatched" in the first place), which the check above can't see.
  const slackMatchedMemberIds = new Set(slackMatchedUserIds.values());
  const membersWithoutSlackCount = membersForDuplicates.filter(
    m => m.status === "active" && !slackMatchedMemberIds.has(m.id)
  ).length;

  // Get all zoom_attendees with name/email for matching (the repository pages through them — the table exceeds 1000 rows)
  const allAttendeesForMatching = (await createRepos(supabase).zoom.attendeesForMatching({ withMeetingOnly: true })) as Array<
    ZoomAttendeeRef & { meeting_uuid: string } // withMeetingOnly leaves out the rows without one
  >;

  // Group by meeting_uuid, but ONLY use MATCHED attendees to calculate time windows
  // This matches what the processing does (see route.ts line 358)
  const meetingTimeWindows = new Map<string, { start: Date; end: Date }>();
  allAttendeesForMatching?.forEach(m => {
    // Skip unmatched attendees (use centralized matching logic)
    if (!matchAttendeeToMember(m.name, m.email, membersForMatching, aliasesForMatching || [])) return;

    const existing = meetingTimeWindows.get(m.meeting_uuid);
    const joinTime = new Date(m.join_time);
    const leaveTime = new Date(m.leave_time);

    if (existing) {
      existing.start = new Date(Math.min(existing.start.getTime(), joinTime.getTime()));
      existing.end = new Date(Math.max(existing.end.getTime(), leaveTime.getTime()));
    } else {
      meetingTimeWindows.set(m.meeting_uuid, { start: joinTime, end: leaveTime });
    }
  });

  // Every prickle (calendar and zoom) with its time window, paginated by the repository
  const allPricklesForOverlap = await createRepos(supabase).prickles.timeWindows();

  // Pop-Up Prickles nobody attended (the first ten, for the warning below)
  const zoomWindowIds = allPricklesForOverlap.filter((p) => p.source === "zoom").map((p) => p.id);
  const withAttendance = await createRepos(supabase).attendance.prickleIdsWithAttendance(zoomWindowIds);
  const pupsWith0Attendees = zoomWindowIds.filter((id) => !withAttendance.has(id)).slice(0, 10);

  // Check each meeting to see if it has been processed
  const orphanedMeetingUuids: string[] = [];

  for (const [meetingUuid, timeWindow] of meetingTimeWindows) {
    // Check if this meeting has a PUP
    const hasPUP = allPricklesForOverlap?.some(
      p => p.source === 'zoom' && p.zoomMeetingUuid === meetingUuid
    );

    if (hasPUP) {
      processedMeetingUuidsSet.add(meetingUuid);
      continue; // Not orphaned - has a PUP
    }

    // Check if meeting overlaps with any calendar prickle
    const overlapsCalendar = allPricklesForOverlap?.some(p => {
      if (p.source !== 'calendar') return false;
      const prickleStart = new Date(p.startTime);
      const prickleEnd = new Date(p.endTime);
      // Check for time overlap
      return prickleStart < timeWindow.end && prickleEnd > timeWindow.start;
    });

    if (overlapsCalendar) {
      processedMeetingUuidsSet.add(meetingUuid);
    } else {
      // No PUP and no calendar overlap = truly orphaned
      orphanedMeetingUuids.push(meetingUuid);
    }
  }

  const orphanedMeetings = orphanedMeetingUuids.length;

  // Count zoom_attendees in processed meetings — reuse allAttendeesForMatching (already paginated)
  const matchedZoomAttendees = allAttendeesForMatching.filter(
    za => processedMeetingUuidsSet.has(za.meeting_uuid)
  ).length;

  const unmatchedZoomAttendees = (totalZoomAttendees || 0) - matchedZoomAttendees;

  // Get date range of orphaned meetings if any exist
  // Use the time windows we already calculated (from matched attendees)
  let orphanedMeetingsDateRange = null;
  if (orphanedMeetings > 0) {
    const orphanedWindows = orphanedMeetingUuids
      .map(uuid => meetingTimeWindows.get(uuid))
      .filter((w): w is { start: Date; end: Date } => w !== undefined);

    if (orphanedWindows.length > 0) {
      const minStart = new Date(Math.min(...orphanedWindows.map(w => w.start.getTime())));
      const maxEnd = new Date(Math.max(...orphanedWindows.map(w => w.end.getTime())));
      orphanedMeetingsDateRange = {
        fromDate: minStart.toISOString(),
        toDate: maxEnd.toISOString()
      };
    }
  }

  // Unmatched Zoom Names count — reuses allAttendeesForMatching (already paginated
  // above), just also needs ignored names and staff to mirror
  // /admin/hygiene/unmatched-zoom exactly.
  const [ignoredZoomNamesForCount, staffForZoomCount] = await Promise.all([
    createRepos(supabase).zoom.ignoredNames(),
    createRepos(supabase).staff.all(),
  ]);
  const unmatchedZoomNamesCount = computeUnmatchedZoomNames(
    allAttendeesForMatching,
    membersForMatching,
    aliasesForMatching || [],
    ignoredZoomNamesForCount,
    staffForZoomCount,
    await loadIgnoredAppearances(supabase)
  ).length;

  // External Conflicts count — same multi-account-per-canonical-email check as
  // /admin/hygiene/external-conflicts, computed here just for the tile count
  // (only the grouping inputs are needed, not the enrichment queries that
  // page uses to annotate each entry).
  const [
    emailAliasesForConflicts,
    kajabiContactsForConflicts,
    stripeCustomersForConflicts,
    slackUsersForConflicts,
    activeEmailAliases,
  ] = await Promise.all([
    createRepos(supabase).aliases.emailAliases(),
    createRepos(supabase).billing.kajabiContacts(),
    createRepos(supabase).billing.stripeCustomers(),
    createRepos(supabase).slackUsers.list({ excludeSlackbot: true, excludeBots: true }),
    createRepos(supabase).aliases.emailAliases({ activeOnly: true }),
  ]);

  // Temporary-mail addresses: same check as /admin/hygiene/temporary-emails (active members; primary email or alias)
  const temporaryEmailCount = findMembersWithDisposableEmail(membersForDuplicates, activeEmailAliases ?? []).length;

  const conflictsAliasMap = buildAliasMap(emailAliasesForConflicts ?? []);
  const totalConflicts =
    groupByCanonical(kajabiContactsForConflicts, conflictsAliasMap, c => c.kajabi_contact_id, c => c.name ?? null).length +
    groupByCanonical(stripeCustomersForConflicts, conflictsAliasMap, c => c.stripe_customer_id, c => c.name ?? null).length +
    groupByCanonical(slackUsersForConflicts, conflictsAliasMap, u => u.user_id, u => (u.real_name || u.display_name) ?? null).length;

  return (
    <div className="p-6">
      <div className="max-w-7xl mx-auto">
        <div className="mb-8 flex items-start justify-between">
          <h1 className="text-3xl font-bold text-slate-900 dark:text-slate-100">
            Data Health Dashboard
          </h1>
          <RecordHistoryButton
            entityType={[
              "dismissed_duplicate_group",
              "unmatched_calendar_event",
              "ignored_zoom_name",
              "ambiguous_zoom_name",
              "ignored_slack_user",
              "member_name_alias",
            ]}
            label="data health fixes"
          />
        </div>

        {/* Needs Attention: things actively wrong right now, worth acting on today */}
        <div className="space-y-4 mb-10">
          {orphanedEvents > 0 && (
            <div className="p-4 bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 rounded-lg">
              <div className="flex items-start gap-3">
                <span className="text-xl">🚨</span>
                <div className="flex-1">
                  <h3 className="font-semibold text-red-900 dark:text-red-100 mb-1">
                    {orphanedEvents} orphaned calendar events detected
                  </h3>
                  <p className="text-sm text-red-800 dark:text-red-200 mb-2">
                    These events were imported but never processed - they're not in prickles or the
                    unmatched queue. This usually means they fell outside the date range during processing.
                  </p>
                  <div className="mt-3">
                    <ProcessOrphanedButton
                      orphanedCount={orphanedEvents}
                      dateRange={orphanedDateRange}
                    />
                  </div>
                </div>
              </div>
            </div>
          )}

          {oldUnmatchedEvents && oldUnmatchedEvents.length > 0 && (
            <div className="p-4 bg-plum-50 dark:bg-plum-900/20 border border-plum-200 dark:border-plum-800 rounded-lg">
              <div className="flex items-start gap-3">
                <span className="text-xl">💡</span>
                <div className="flex-1">
                  <h3 className="font-semibold text-plum-900 dark:text-plum-100 mb-1">
                    {oldUnmatchedEvents.length}+ old unmatched events can be auto-resolved
                  </h3>
                  <p className="text-sm text-plum-800 dark:text-plum-200 mb-2">
                    These events were queued before prickle types were added and can now be
                    automatically categorized (e.g., &quot;Heads Down Prickle&quot;).
                  </p>
                  <p className="text-xs text-plum-700 dark:text-plum-300">
                    Recommendation: Reprocess calendar events from early March to auto-resolve
                    these events.
                  </p>
                </div>
              </div>
            </div>
          )}

          {hostMatchRate < 90 && totalRequiringHosts > 0 && (
            <div className="p-4 bg-plum-50 dark:bg-plum-900/20 border border-plum-200 dark:border-plum-800 rounded-lg">
              <div className="flex items-start gap-3">
                <span className="text-xl">💡</span>
                <div className="flex-1">
                  <h3 className="font-semibold text-plum-900 dark:text-plum-100 mb-1">
                    Host assignment opportunities
                  </h3>
                  <p className="text-sm text-plum-800 dark:text-plum-200 mb-2">
                    Some prickles requiring hosts are missing assignments. Update calendar events
                    with &quot;w/[Name]&quot; patterns or set default hosts for prickle types.
                  </p>
                  <p className="text-xs text-plum-700 dark:text-plum-300">
                    Current rate: {hostMatchRate}% ({hostedRequiring}/{totalRequiringHosts} with host).
                    Visit{" "}
                    <Link href="/admin/data-health/missing-hosts" className="underline hover:text-plum-500">
                      Missing Hosts
                    </Link>{" "}
                    to review and assign.
                  </p>
                </div>
              </div>
            </div>
          )}

          {orphanedMeetings > 0 && (
            <div className="p-4 bg-orange-50 dark:bg-orange-900/20 border border-orange-200 dark:border-orange-800 rounded-lg">
              <div className="flex items-start gap-3">
                <span className="text-xl">🚨</span>
                <div className="flex-1">
                  <h3 className="font-semibold text-orange-900 dark:text-orange-100 mb-1">
                    {orphanedMeetings} orphaned Zoom meetings detected
                  </h3>
                  <p className="text-sm text-orange-800 dark:text-orange-200 mb-2">
                    These Zoom meetings have attendee records but were never processed into Pop-Up Prickles.
                    This usually means they fell outside the date range during attendance processing.
                  </p>
                  <div className="mt-3">
                    <ProcessOrphanedMeetingsButton
                      orphanedCount={orphanedMeetings}
                      dateRange={orphanedMeetingsDateRange}
                    />
                  </div>
                </div>
              </div>
            </div>
          )}

          {stalePrivateChannels.length > 0 && (
            <div className="p-4 bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 rounded-lg">
              <div className="flex items-start gap-3">
                <span className="text-xl">🔒</span>
                <div className="flex-1">
                  <h3 className="font-semibold text-red-900 dark:text-red-100 mb-1">
                    Billie Bot lost access to {stalePrivateChannels.length} private Slack channel
                    {stalePrivateChannels.length !== 1 ? "s" : ""}
                  </h3>
                  <p className="text-sm text-red-800 dark:text-red-200 mb-2">
                    These channels stopped showing up in the nightly Slack sync — Billie Bot was likely
                    removed from them. Apps can&apos;t invite themselves back into a private channel, so
                    someone who&apos;s already a member needs to manually re-invite Billie Bot.
                  </p>
                  <ul className="text-xs text-red-700 dark:text-red-300 space-y-1">
                    {stalePrivateChannels.map((c) => (
                      <li key={c.channelId}>
                        #{c.channelName} — last seen {formatDateInZone(c.lastSeenAt, timeZone)}
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            </div>
          )}

          {pupsWith0Attendees.length > 0 && (
            <div className="p-4 bg-orange-50 dark:bg-orange-900/20 border border-orange-200 dark:border-orange-800 rounded-lg">
              <div className="flex items-start gap-3">
                <span className="text-xl">⚠️</span>
                <div className="flex-1">
                  <h3 className="font-semibold text-orange-900 dark:text-orange-100 mb-1">
                    {pupsWith0Attendees.length} PUPs with 0 attendees detected
                  </h3>
                  <p className="text-sm text-orange-800 dark:text-orange-200 mb-2">
                    These Pop-Up Prickles were created but have no attendance records.
                    This usually indicates unmatched Zoom attendees or data quality issues.
                  </p>
                  <p className="text-xs text-orange-700 dark:text-orange-300">
                    Recommendation: Review unmatched Zoom attendees and reprocess attendance data.
                  </p>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Billing & Subscriptions: where Stripe, Kajabi and the Hub disagree. The detail is the tabbed
            Reconciliation page; each card loads its own figure, so the heavy reads stream in after the page. */}
        <section id="billing-subscriptions" className="mb-10 scroll-mt-6">
          <h2 className="text-xl font-semibold text-slate-900 dark:text-slate-100 mb-1">
            Billing &amp; Subscriptions
          </h2>
          <p className="text-sm text-slate-600 dark:text-slate-400 mb-4">
            Do payments, hiatuses and Kajabi access line up with Stripe?
          </p>
          <div className="@container">
            <div className="grid grid-cols-1 @cards:grid-cols-2 gap-6">
              <Suspense fallback={<ReconciliationCardPlaceholder which="billing" />}>
                <BillingIssuesCard viewer={viewer} />
              </Suspense>
              <Suspense fallback={<ReconciliationCardPlaceholder which="subscriptions" />}>
                <SubscriptionMismatchCard viewer={viewer} />
              </Suspense>
              <Suspense fallback={<ReconciliationCardPlaceholder which="unmatched-stripe" />}>
                <UnmatchedStripeCard />
              </Suspense>
            </div>
          </div>
        </section>

        {/* Pipeline & Sync Health: is data flowing in and getting processed? */}
        <section className="mb-10">
          <h2 className="text-xl font-semibold text-slate-900 dark:text-slate-100 mb-1">
            Pipeline &amp; Sync Health
          </h2>
          <p className="text-sm text-slate-600 dark:text-slate-400 mb-4">
            Is data flowing in from Calendar/Zoom/Slack/Kajabi and getting processed on schedule?
          </p>
          <div className="@container">
            <div className="grid grid-cols-1 @cards:grid-cols-2 @columns:grid-cols-3 gap-6 mb-6">
            {/* Calendar Events */}
            <Link
              href="/admin/hygiene/unmatched-events"
              className="block p-6 bg-white dark:bg-slate-900 rounded-lg shadow hover:shadow-lg transition-shadow border border-slate-200 dark:border-slate-800"
            >
              <div className="flex items-center justify-between mb-2">
                <h3 className="text-sm font-medium text-slate-600 dark:text-slate-400">
                  Calendar Events
                </h3>
                <span className="text-2xl">📋</span>
              </div>
              <p className="text-3xl font-bold text-slate-900 dark:text-slate-100 mb-1">
                {calendarMatchRate}%
              </p>
              <p className="text-sm text-slate-600 dark:text-slate-400">
                {matchedCalendarEvents}/{totalCalendarEvents} matched
              </p>
              {unmatchedCalendarEvents && unmatchedCalendarEvents > 0 && (
                <p className="text-xs text-orange-600 dark:text-orange-400 mt-2">
                  {unmatchedCalendarEvents} unmatched events →
                </p>
              )}
            </Link>

            {/* Host Assignment */}
            <Link
              href="/admin/data-health/missing-hosts"
              className="block p-6 bg-white dark:bg-slate-900 rounded-lg shadow hover:shadow-lg transition-shadow border border-slate-200 dark:border-slate-800"
            >
              <div className="flex items-center justify-between mb-2">
                <h3 className="text-sm font-medium text-slate-600 dark:text-slate-400">
                  Host Assignment
                </h3>
                <span className="text-2xl">👤</span>
              </div>
              <p className="text-3xl font-bold text-slate-900 dark:text-slate-100 mb-1">
                {hostMatchRate}%
              </p>
              <p className="text-sm text-slate-600 dark:text-slate-400">
                {hostedRequiring}/{totalRequiringHosts} assigned
              </p>
              {unhostedRequiring && unhostedRequiring > 0 && (
                <p className="text-xs text-orange-600 dark:text-orange-400 mt-2">
                  {unhostedRequiring} missing hosts →
                </p>
              )}
            </Link>

            {/* Zoom Attendees */}
            <Link
              href="/admin/hygiene/unmatched-zoom"
              className="block p-6 bg-white dark:bg-slate-900 rounded-lg shadow hover:shadow-lg transition-shadow border border-slate-200 dark:border-slate-800"
            >
              <div className="flex items-center justify-between mb-2">
                <h3 className="text-sm font-medium text-slate-600 dark:text-slate-400">
                  Zoom Coverage
                </h3>
                <span className="text-2xl">🔍</span>
              </div>
              <p className="text-3xl font-bold text-slate-900 dark:text-slate-100 mb-1">
                {totalZoomAttendees && matchedZoomAttendees
                  ? Math.round((matchedZoomAttendees / totalZoomAttendees) * 100)
                  : 0}%
              </p>
              <p className="text-sm text-slate-600 dark:text-slate-400">
                {matchedZoomAttendees}/{totalZoomAttendees} in processed meetings
              </p>
              {unmatchedZoomAttendees > 0 && (
                <p className="text-xs text-orange-600 dark:text-orange-400 mt-2">
                  View unmatched names →
                </p>
              )}
            </Link>
          </div>
          </div>

          {/* Recent Activity */}
          <div className="bg-white dark:bg-slate-900 rounded-lg shadow border border-slate-200 dark:border-slate-800 p-6">
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100 mb-4">
              Recent Activity
            </h3>
            <div className="space-y-3 text-sm">
              <div className="flex justify-between items-center">
                <span className="text-slate-600 dark:text-slate-400">Last calendar sync:</span>
                <span className="font-medium text-slate-900 dark:text-slate-100">
                  {lastSyncAt
                    ? new Date(lastSyncAt).toLocaleString()
                    : "Never"}
                </span>
              </div>
              <div className="flex justify-between items-center">
                <span className="text-slate-600 dark:text-slate-400">Last attendance processing:</span>
                <span className="font-medium text-slate-900 dark:text-slate-100">
                  {lastProcessingAt
                    ? new Date(lastProcessingAt).toLocaleString()
                    : "Never"}
                </span>
              </div>
              <div className="flex justify-between items-center">
                <span className="text-slate-600 dark:text-slate-400">Last Slack sync:</span>
                <span className="font-medium text-slate-900 dark:text-slate-100">
                  {lastSlackSyncAt
                    ? new Date(lastSlackSyncAt).toLocaleString()
                    : "Never"}
                </span>
              </div>
              <div className="flex justify-between items-center">
                <span className="text-slate-600 dark:text-slate-400">Last Slack processing:</span>
                <span className="font-medium text-slate-900 dark:text-slate-100">
                  {lastSlackProcessing ? new Date(lastSlackProcessing).toLocaleString() : "Never"}
                </span>
              </div>
              <div className="flex justify-between items-center">
                <span className="text-slate-600 dark:text-slate-400">Last Kajabi sync:</span>
                <span className="font-medium text-slate-900 dark:text-slate-100">
                  {lastKajabiSyncAt
                    ? new Date(lastKajabiSyncAt).toLocaleString()
                    : "Never"}
                </span>
              </div>
              <div className="flex justify-between items-center">
                <span className="text-slate-600 dark:text-slate-400">Last Kajabi processing:</span>
                <span className="font-medium text-slate-900 dark:text-slate-100">
                  {lastKajabiProcessedAt
                    ? new Date(lastKajabiProcessedAt).toLocaleString()
                    : "Never"}
                </span>
              </div>
            </div>
          </div>
        </section>

        {/* Identity Matching: is a person who exists in an external system
            correctly linked to a member record? */}
        <section id="identity-matching" className="mb-10 scroll-mt-6">
          <h2 className="text-xl font-semibold text-slate-900 dark:text-slate-100 mb-1">
            Identity Matching
          </h2>
          <p className="text-sm text-slate-600 dark:text-slate-400 mb-4">
            Is a person who exists in Slack or Zoom correctly linked to a member record?{" "}
            Looking for subscription-status mismatches instead? See{" "}
            <a href="#billing-subscriptions" className="text-plum-600 dark:text-plum-400 hover:underline">
              Billing &amp; Subscriptions
            </a>{" "}
            above.
          </p>
          <div className="@container">
            <div className="grid grid-cols-1 @cards:grid-cols-2 @columns:grid-cols-4 gap-6">
            {/* Slack Users */}
            <Link
              href="/admin/hygiene/unmatched-slack"
              className="block p-6 bg-white dark:bg-slate-900 rounded-lg shadow hover:shadow-lg transition-shadow border border-slate-200 dark:border-slate-800"
            >
              <div className="flex items-center justify-between mb-2">
                <h3 className="text-sm font-medium text-slate-600 dark:text-slate-400">
                  Slack Users
                </h3>
                <span className="text-2xl">💬</span>
              </div>
              <p className="text-3xl font-bold text-slate-900 dark:text-slate-100 mb-1">
                {unmatchedSlackUsersCount}
              </p>
              <p className="text-sm text-slate-600 dark:text-slate-400">
                unmatched Slack user{unmatchedSlackUsersCount !== 1 ? "s" : ""}
              </p>
              {unmatchedSlackUsersCount > 0 && (
                <p className="text-xs text-orange-600 dark:text-orange-400 mt-2">
                  View unmatched users →
                </p>
              )}
              {unmatchedSlackUsersCount === 0 && (
                <p className="text-xs text-green-700 dark:text-green-400 mt-2">
                  All matched ✓
                </p>
              )}
            </Link>

            {/* Members Without Slack (reverse direction) */}
            <Link
              href="/admin/hygiene/members-without-slack"
              className="block p-6 bg-white dark:bg-slate-900 rounded-lg shadow hover:shadow-lg transition-shadow border border-slate-200 dark:border-slate-800"
            >
              <div className="flex items-center justify-between mb-2">
                <h3 className="text-sm font-medium text-slate-600 dark:text-slate-400">
                  Members Without Slack
                </h3>
                <span className="text-2xl">🔁</span>
              </div>
              <p className="text-3xl font-bold text-slate-900 dark:text-slate-100 mb-1">
                {membersWithoutSlackCount}
              </p>
              <p className="text-sm text-slate-600 dark:text-slate-400">
                active member{membersWithoutSlackCount !== 1 ? "s" : ""} with no Slack match
              </p>
              {membersWithoutSlackCount > 0 && (
                <p className="text-xs text-orange-600 dark:text-orange-400 mt-2">
                  View unmatched members →
                </p>
              )}
              {membersWithoutSlackCount === 0 && (
                <p className="text-xs text-green-700 dark:text-green-400 mt-2">
                  All linked ✓
                </p>
              )}
            </Link>

            {/* Unmatched Zoom Names */}
            <Link
              href="/admin/hygiene/unmatched-zoom"
              className="block p-6 bg-white dark:bg-slate-900 rounded-lg shadow hover:shadow-lg transition-shadow border border-slate-200 dark:border-slate-800"
            >
              <div className="flex items-center justify-between mb-2">
                <h3 className="text-sm font-medium text-slate-600 dark:text-slate-400">
                  Unmatched Zoom Names
                </h3>
                <span className="text-2xl">🎦</span>
              </div>
              <p className="text-3xl font-bold text-slate-900 dark:text-slate-100 mb-1">
                {unmatchedZoomNamesCount}
              </p>
              <p className="text-sm text-slate-600 dark:text-slate-400">
                Zoom name{unmatchedZoomNamesCount !== 1 ? "s" : ""} with no member match
              </p>
              {unmatchedZoomNamesCount > 0 && (
                <p className="text-xs text-orange-600 dark:text-orange-400 mt-2">
                  Resolve with suggestions →
                </p>
              )}
              {unmatchedZoomNamesCount === 0 && (
                <p className="text-xs text-green-700 dark:text-green-400 mt-2">
                  All matched ✓
                </p>
              )}
            </Link>

            {/* Ambiguous Zoom Names */}
            <Link
              href="/admin/hygiene/ambiguous-names"
              className="block p-6 bg-white dark:bg-slate-900 rounded-lg shadow hover:shadow-lg transition-shadow border border-slate-200 dark:border-slate-800"
            >
              <div className="flex items-center justify-between mb-2">
                <h3 className="text-sm font-medium text-slate-600 dark:text-slate-400">
                  Ambiguous Names
                </h3>
                <span className="text-2xl">❓</span>
              </div>
              <p className="text-3xl font-bold text-slate-900 dark:text-slate-100 mb-1">
                {ambiguousNamesCount}
              </p>
              <p className="text-sm text-slate-600 dark:text-slate-400">
                Zoom name{ambiguousNamesCount !== 1 ? "s" : ""} matching multiple members
              </p>
              {ambiguousNamesCount > 0 && (
                <p className="text-xs text-orange-600 dark:text-orange-400 mt-2">
                  Silently dropped from attendance — resolve →
                </p>
              )}
              {ambiguousNamesCount === 0 && (
                <p className="text-xs text-green-700 dark:text-green-400 mt-2">
                  None pending ✓
                </p>
              )}
            </Link>

            {/* Zoom meetings from accounts that are excluded by default */}
            <Link
              href="/admin/hygiene/zoom-meetings"
              className="block p-6 bg-white dark:bg-slate-900 rounded-lg shadow hover:shadow-lg transition-shadow border border-slate-200 dark:border-slate-800"
            >
              <div className="flex items-center justify-between mb-2">
                <h3 className="text-sm font-medium text-slate-600 dark:text-slate-400">
                  Zoom Meetings
                </h3>
                <span className="text-2xl">🎥</span>
              </div>
              <p className="text-3xl font-bold text-slate-900 dark:text-slate-100 mb-1">
                {undecidedZoomMeetings}
              </p>
              <p className="text-sm text-slate-600 dark:text-slate-400">
                undecided meeting{undecidedZoomMeetings !== 1 ? "s" : ""} on other Zoom accounts
              </p>
              {undecidedZoomMeetings > 0 && (
                <p className="text-xs text-orange-600 dark:text-orange-400 mt-2">
                  Left out of attendance until kept — review →
                </p>
              )}
              {undecidedZoomMeetings === 0 && (
                <p className="text-xs text-green-700 dark:text-green-400 mt-2">
                  Nothing waiting ✓
                </p>
              )}
            </Link>
          </div>
          </div>
        </section>

        {/* Duplicate & Conflict Detection: does the same person have more than
            one record, in this app or in an external system? */}
        <section className="mb-10">
          <h2 className="text-xl font-semibold text-slate-900 dark:text-slate-100 mb-1">
            Duplicate &amp; Conflict Detection
          </h2>
          <p className="text-sm text-slate-600 dark:text-slate-400 mb-4">
            Does the same person have more than one record — in this app, or in an external system?
          </p>
          <div className="@container">
            <div className="grid grid-cols-1 @cards:grid-cols-2 gap-6">
            {/* Merge & Fix */}
            <Link
              href="/admin/hygiene/merge-fix"
              className="block p-6 bg-white dark:bg-slate-900 rounded-lg shadow hover:shadow-lg transition-shadow border border-slate-200 dark:border-slate-800"
            >
              <div className="flex items-center justify-between mb-2">
                <h3 className="text-sm font-medium text-slate-600 dark:text-slate-400">
                  Merge & Fix
                </h3>
                <span className="text-2xl">🔀</span>
              </div>
              <p className="text-3xl font-bold text-slate-900 dark:text-slate-100 mb-1">
                {duplicateCount}
              </p>
              <p className="text-sm text-slate-600 dark:text-slate-400">
                potential duplicate{duplicateCount !== 1 ? "s" : ""} detected
              </p>
              {duplicateCount > 0 && (
                <p className="text-xs text-orange-600 dark:text-orange-400 mt-2">
                  {duplicateCount} group{duplicateCount !== 1 ? "s" : ""} to review →
                </p>
              )}
              {duplicateCount === 0 && (
                <p className="text-xs text-green-700 dark:text-green-400 mt-2">
                  No duplicates found ✓
                </p>
              )}
            </Link>

            {/* External Conflicts */}
            <Link
              href="/admin/hygiene/external-conflicts"
              className="block p-6 bg-white dark:bg-slate-900 rounded-lg shadow hover:shadow-lg transition-shadow border border-slate-200 dark:border-slate-800"
            >
              <div className="flex items-center justify-between mb-2">
                <h3 className="text-sm font-medium text-slate-600 dark:text-slate-400">
                  External Conflicts
                </h3>
                <span className="text-2xl">⚡</span>
              </div>
              <p className="text-3xl font-bold text-slate-900 dark:text-slate-100 mb-1">
                {totalConflicts}
              </p>
              <p className="text-sm text-slate-600 dark:text-slate-400">
                duplicate accounts in Kajabi, Stripe, Slack
              </p>
              {totalConflicts > 0 && (
                <p className="text-xs text-orange-600 dark:text-orange-400 mt-2">
                  {totalConflicts} conflict{totalConflicts !== 1 ? "s" : ""} to review →
                </p>
              )}
              {totalConflicts === 0 && (
                <p className="text-xs text-green-700 dark:text-green-400 mt-2">
                  All clear ✓
                </p>
              )}
            </Link>
          </div>
          </div>
        </section>

        {/* Data Completeness: is a real member missing a field this app needs? */}
        <section>
          <h2 className="text-xl font-semibold text-slate-900 dark:text-slate-100 mb-1">
            Data Completeness
          </h2>
          <p className="text-sm text-slate-600 dark:text-slate-400 mb-4">
            Is a real, matched member missing a field this app relies on?
          </p>
          <div className="@container">
            <div className="grid grid-cols-1 @cards:grid-cols-2 gap-6">
            {/* Missing Member Data */}
            <Link
              href="/admin/hygiene/missing-member-data"
              className="block p-6 bg-white dark:bg-slate-900 rounded-lg shadow hover:shadow-lg transition-shadow border border-slate-200 dark:border-slate-800"
            >
              <div className="flex items-center justify-between mb-2">
                <h3 className="text-sm font-medium text-slate-600 dark:text-slate-400">
                  Member Data
                </h3>
                <span className="text-2xl">🔗</span>
              </div>
              <p className="text-3xl font-bold text-slate-900 dark:text-slate-100 mb-1">
                {missingStripeCount ?? 0}
              </p>
              <p className="text-sm text-slate-600 dark:text-slate-400">
                active members missing Stripe ID
              </p>
              {(missingStripeCount ?? 0) > 0 && (
                <p className="text-xs text-orange-600 dark:text-orange-400 mt-2">
                  {missingStripeCount} missing Stripe ID →
                </p>
              )}
            </Link>

            {/* Name Aliases */}
            <Link
              href="/admin/data/aliases"
              className="block p-6 bg-white dark:bg-slate-900 rounded-lg shadow hover:shadow-lg transition-shadow border border-slate-200 dark:border-slate-800"
            >
              <div className="flex items-center justify-between mb-2">
                <h3 className="text-sm font-medium text-slate-600 dark:text-slate-400">
                  Name Aliases
                </h3>
                <span className="text-2xl">🧩</span>
              </div>
              <p className="text-3xl font-bold text-slate-900 dark:text-slate-100 mb-1">
                {totalAliases}
              </p>
              <p className="text-sm text-slate-600 dark:text-slate-400">
                active aliases for {totalMembers} members
              </p>
              <p className="text-xs text-plum-600 dark:text-plum-400 mt-2">
                View all aliases →
              </p>
            </Link>

            {/* Temporary Emails */}
            <Link
              href="/admin/hygiene/temporary-emails"
              className="block p-6 bg-white dark:bg-slate-900 rounded-lg shadow hover:shadow-lg transition-shadow border border-slate-200 dark:border-slate-800"
            >
              <div className="flex items-center justify-between mb-2">
                <h3 className="text-sm font-medium text-slate-600 dark:text-slate-400">
                  Temporary Emails
                </h3>
                <span className="text-2xl">📭</span>
              </div>
              <p className="text-3xl font-bold text-slate-900 dark:text-slate-100 mb-1">
                {temporaryEmailCount}
              </p>
              <p className="text-sm text-slate-600 dark:text-slate-400">
                active member{temporaryEmailCount !== 1 ? "s" : ""} with a temporary-mail address
              </p>
              {temporaryEmailCount > 0 && (
                <p className="text-xs text-orange-600 dark:text-orange-400 mt-2">
                  Review addresses →
                </p>
              )}
              {temporaryEmailCount === 0 && (
                <p className="text-xs text-green-700 dark:text-green-400 mt-2">
                  None found ✓
                </p>
              )}
            </Link>
          </div>
          </div>
        </section>
      </div>
    </div>
  );
}
