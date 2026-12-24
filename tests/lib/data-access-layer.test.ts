import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

/**
 * Tables with a repository in src/lib/data/ are queried only through it, so rules like "count distinct
 * prickles, not attendance records" and pagination live in one place and callers can be tested
 * with the in-memory twin. This fails on a direct `.from("<table>")` in app, lib or components
 * outside src/lib/data/.
 *
 * Allowlist: files not yet moved over. Move a file's queries into the repository and delete its
 * line; a stale entry (the file no longer queries the table directly) fails too, so the list only
 * shrinks. New files can't join it. Add a table here when its repository lands.
 */
const REPOSITORY_TABLES: Record<string, string[]> = {
  prickle_attendance: [],
  // Resend email events (ResendEventRepository): every query is in the repository.
  resend_events: [],
  // Kajabi email broadcasts and their events (KajabiEmailRepository): every query is in the repository.
  kajabi_email_broadcasts: [],
  kajabi_email_events: [],
  prickles: [
  ],
  // Prickle types (PrickleRepository): every query is moved.
  prickle_types: [],
  members: [
    "src/app/api/health/route.ts",
  ],
  in_app_notifications: [],
  notification_preferences: [],
  badge_types: [],
  badge_levels: [],
  member_badges: [],
  push_subscriptions: [],
  member_reminder_log: [],
  // The one log of what the app sent (NotificationLogRepository): every query is in the repository.
  notification_log: [],
  // Instagram prospects (ProspectRepository).
  outreach_prospects: [],
  // Writing (WritingRepository): the dashboard, onboarding, check-in, Slack quick log and CSV export are
  // moved, and so are project, goal and entry editing and the Trackbear import.
  writing_projects: [],
  writing_project_starting_balances: [],
  writing_goals: [],
  writing_progress_entries: [],
  // Events (EventRepository): every query on the three event tables is moved.
  community_events: [],
  event_attendees: [],
  // The Kajabi offers that sell an event (EventRepository).
  community_event_offers: [],
  // The Stripe-only products that sell an event (EventRepository).
  community_event_stripe_products: [],
  // Buyers marked as not attending (EventRepository).
  event_buyers_not_attending: [],
  // Billing reconciliation acknowledgements (BillingAcknowledgementRepository): every query is in the repository.
  billing_acknowledgements: [],
  // Hand-made invoices staff confirmed collect earlier unpaid ones (BillingSettlementRepository).
  billing_settlements: [],
  // What staff decided about Stripe customers no member matched (StripeCustomerDecisionRepository).
  stripe_customer_decisions: [],
  sponsored_access: [],
  event_photos: [],
  // The event schedule view and the Hub-made events' schedules (EventRepository, HubSessionRepository).
  community_event_details: [],
  hub_sessions: [],
  // Media library (MediaRepository): every query is in the repository.
  media_assets: [],
  // Member activity log (ActivityRepository): every query is moved.
  member_activities: [],
  // Member directory (MemberDirectoryRepository): every query is moved.
  member_directory: [],
  // User profiles (ProfileRepository): every query is moved.
  user_profiles: [],
  // The Bronze calendar (CalendarEventRepository): every query is moved.
  calendar_events: [],
  // The Bronze Slack users (SlackUserRepository): every query is moved.
  slack_users: [],
  // The Bronze Slack workspace and messages (SlackWorkspaceRepository, SlackMessageRepository): every query is moved.
  slack_channels: [],
  slack_messages: [],
  slack_messages_meta: [],
  slack_reactions: [],
  slack_files: [],
  slack_custom_emoji: [],
  slack_channel_members: [],
  slack_channel_member_events: [],
  ignored_slack_users: [],
  restricted_slack_channels: [],
  // The calendar review queue and admins' decisions (UnmatchedEventRepository): every query is moved.
  unmatched_calendar_events: [],
  // Bronze Zoom attendance and the ignored Zoom names (ZoomRepository): every query is moved.
  zoom_attendees: [],
  zoom_meetings: [],
  ignored_zoom_names: [],
  // The ambiguous-name queue, the per-prickle ignores and the live join/leave events (ZoomRepository): every query is moved.
  ambiguous_zoom_names: [],
  ignored_zoom_appearances: [],
  zoom_accounts: [],
  zoom_meeting_decisions: [],
  zoom_meeting_pins: [],
  zoom_participant_events: [],
  // The in-meeting chat the webhook saw (ZoomRepository): every query is moved.
  zoom_chat_messages: [],
  // How to join the prickle room (ZoomRepository): every query is moved.
  prickle_join_settings: [],
  // Hosts' vibe tags (PrickleRepository), the hosting schedule's month locks (PrickleScheduleRepository) and the
  // check-in and check-out DM claims (PrickleActivityRepository): every query is moved.
  prickle_host_vibes: [],
  prickle_schedule_locks: [],
  prickle_checkin_dm_log: [],
  // The Wheel of Wonder's matches (WheelOfWonderRepository, src/lib/data/wheel-of-wonder.ts) and the page-view log
  // (AccessEventRepository, src/lib/data/access-events.ts): every query is moved.
  wheel_of_wonder_matches: [],
  access_events: [],
  // The lesson video a chat message shares (ChatVideoRepository, src/lib/data/chat-videos.ts): every query is moved.
  chat_message_videos: [],
  // Course quizzes, their attempts and answers (QuizRepository, src/lib/data/quizzes.ts): every query is moved.
  quizzes: [],
  quiz_questions: [],
  quiz_options: [],
  quiz_attempts: [],
  quiz_attempt_answers: [],
  // Hedgie Care's engagements (CareRepository, src/lib/data/care.ts): every query is moved.
  care_engagements: [],
  // The DMs staff track for Hedgie Care (CareTrackedDmRepository, src/lib/data/care-dms.ts): every query is moved.
  care_tracked_dms: [],
  // Who interacted with whom in chat (MemberInteractionRepository, src/lib/data/member-interactions.ts): every query is moved.
  member_interactions: [],
  // The preview cards of links in Hub-written messages (ChatLinkPreviewRepository, src/lib/data/chat-link-previews.ts): every query is moved.
  chat_link_previews: [],
  chat_hidden_unfurls: [],
  // A member's blocked link previews (ChatLinkPreviewRepository too).
  chat_preview_blocks: [],
  // Derived per-member stats (MemberRepository.deleteDerivedStats): the merge route's cleanup was the only direct query.
  member_metrics: [],
  member_engagement: [],
  // Chat (ChatRepository, src/lib/data/chat.ts): only a channel's bridge settings and its Slack-id lookup are
  // moved so far; each slice removes its files from the lists below (see the chat plan in docs/TODO.md).
  chat_channels: [
  ],
  chat_channel_members: [],
  chat_messages: [],
  chat_message_contents: [],
  // Members' unsent chat text (ChatDraftRepository, src/lib/data/chat-drafts.ts): every query is in the repository.
  chat_drafts: [],
  chat_reactions: [],
  chat_slack_authors: [],
  chat_gap_fills: [],
  // Aliases: every name and email alias query is on AliasRepository.
  member_name_aliases: [],
  member_email_aliases: [],
  // Hosting schedules (PrickleScheduleRepository): every query is moved.
  prickle_schedules: [],
  // Programs, their cohorts and enrollments (ProgramRepository): every query is moved.
  programs: [],
  program_cohorts: [],
  member_program_enrollments: [],
  // Kajabi course Bronze (KajabiCourseRepository): every query is moved.
  kajabi_courses: [],
  kajabi_course_modules: [],
  kajabi_course_lessons: [],
  kajabi_lesson_files: [],
  kajabi_course_offers: [],
  kajabi_product_progress: [],
  kajabi_offer_holders: [],
  kajabi_lesson_progress: [],
  kajabi_lesson_comments: [],
  kajabi_quizzes: [],
  // The fingerprints a member removal keeps so the Kajabi capture can't bring the data back (KajabiCourseRepository.removedEmails).
  removal_tombstones: [],
  // Billing (BillingRepository, src/lib/data/billing.ts): the Bronze Kajabi and Stripe data, reads and the imports' writes. Every query is moved.
  kajabi_contacts: [],
  kajabi_customers: [],
  kajabi_purchases: [],
  kajabi_offers: [],
  kajabi_members: [],
  stripe_customers: [],
  stripe_products: [],
  stripe_subscriptions: [],
  stripe_invoices: [],
  stripe_charges: [],
  subscription_history: [],
  // Hiatus, join-date corrections and the member-edited profile fields (MemberStatusRepository): every query is moved.
  member_hiatus_history: [],
  member_join_date_overrides: [],
  member_profile_overrides: [],
  // Members' bookshelves (BookRepository, src/lib/data/books.ts): every query is moved (src/lib/data/media.ts reads it for the library's usage list, inside src/lib/data/).
  member_books: [],
  // Commitments, check-ins and the dismissed check-in/check-out offers (PrickleActivityRepository, src/lib/data/prickle-activity.ts): every query is moved.
  // CalendarFeedRepository and CalendarSyncStateRepository: every query is moved.
  calendar_feed_tokens: [],
  calendar_feed_items: [],
  calendar_sync_state: [],
  prickle_commitments: [],
  prickle_commitment_slots: [],
  prickle_checkins: [],
  prickle_checkin_dismissals: [],
  prickle_checkout_dismissals: [],
  // Courses (CourseRepository, src/lib/data/courses.ts: the Silver curriculum and the Mux videos; CourseProgressRepository,
  // src/lib/data/course-progress.ts: lesson progress, access, staff grants and watch segments): every query is moved.
  courses: [],
  course_modules: [],
  course_lessons: [],
  course_address_redirects: [],
  course_lesson_files: [],
  videos: [],
  video_text_tracks: [],
  lesson_progress: [],
  // Lesson comments (CourseCommentRepository): every query is in the repository.
  lesson_comments: [],
  lesson_comment_reports: [],
  lesson_comment_follows: [],
  lesson_comment_reads: [],
  // Who teaches a course (CourseInstructorRepository).
  course_instructors: [],
  course_access: [],
  course_access_grants: [],
  video_watch_segments: [],
  // The people and profile long tail (StaffRepository, MentorshipRepository, MemberProfileRepository, AwardRepository,
  // OutreachRepository, AdminWorkQueueRepository): every query is moved.
  admin_work_queue_completions: [],
  big_sister_volunteers: [],
  dismissed_duplicate_groups: [],
  feedback: [],
  member_ask_me_about: [],
  member_admin_notes: [],
  member_awards: [],
  member_notes: [],
  member_onboarding: [],
  member_roster_opt_outs: [],
  member_slack_connections: [],
  mentorships: [],
  outreach_leads: [],
  outreach_touches: [],
  staff: [],
  // Segments (SegmentRepository), feature flags and user previews (FeatureFlagRepository), Slack sign-in
  // bindings and credentials (SlackSignInRepository), usage events (AnalyticsEventRepository) and the
  // Google Calendar push channels (CalendarSyncStateRepository): every query is moved.
  segments: [],
  segment_members: [],
  feature_flags: [],
  feature_flag_segments: [],
  user_feature_previews: [],
  slack_identities: [],
  slack_sign_in_tokens: [],
  analytics_events: [],
  calendar_watch_channels: [],
  // Landing pages (templates are pages of kind template) from the page builder (LandingPageRepository): every query is in the repository.
  landing_pages: [],
  // The Mux asset made for each Wistia media by the Kajabi page import (LandingVideoImportRepository): every query is in the repository.
  landing_video_imports: [],
  landing_page_versions: [],
  // The site template shared by website pages (LandingSiteTemplateRepository): every query is in the repository.
  landing_site_template: [],
  landing_site_template_versions: [],
  // Writer profiles and their handle history (WriterProfileRepository): every query is in the repository.
  writer_profiles: [],
  writer_profile_handles: [],
  // The Finisher record (MilestoneRepository): every query is in the repository.
  member_milestones: [],
};

/**
 * Tables still queried directly outside src/lib/data/ (no repository yet). The census below fails on a direct
 * query of a table that is neither registered above nor listed here, so a new table can't slip in without
 * a repository, and fails on a stale entry here, so the list only shrinks. When a table gets a repository,
 * move it from here to REPOSITORY_TABLES.
 */
const UNMIGRATED_TABLES = new Set<string>([
]);

/**
 * Files that build a query on a table named by a variable (`.from(table)`), which no text search of table
 * names can see. Each needs a reason; the census fails on a new one and on a stale entry.
 */
const VARIABLE_TABLE_FILES: Record<string, string> = {
  "src/lib/supabase/bronze-pagination.ts": "the generic Bronze pager; callers are caught by the helper-call check below",
};

const root = path.resolve(__dirname, "../..");

function sourceFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    return /\.tsx?$/.test(entry.name) ? [full] : [];
  });
}

const files = ["src/app", "src/lib", "src/components"]
  .flatMap((dir) => sourceFiles(path.join(root, dir)))
  .map((file) => path.relative(root, file))
  .filter((file) => !file.startsWith("src/lib/data/"));

function filesQuerying(table: string): string[] {
  const direct = new RegExp(`\\.from\\(\\s*["'\`]${table}["'\`]\\s*\\)`);
  // The table name handed to a paginating helper that runs .from(table) inside it.
  const viaHelper = new RegExp(`\\b(?:fetchAllBronzeRows|fetchAllPublicRows|fetchAll|upsertInBatches)\\(\\s*[^,()]+,\\s*["'\`]${table}["'\`]`);
  return files
    .filter((file) => {
      const source = fs.readFileSync(path.join(root, file), "utf8");
      return direct.test(source) || viaHelper.test(source);
    })
    .sort();
}

describe("data access layer", () => {
  for (const [table, allowed] of Object.entries(REPOSITORY_TABLES)) {
    it(`${table} is queried through its repository (allowlist: ${allowed.length} files left to move)`, () => {
      const querying = filesQuerying(table);
      expect(querying.filter((file) => !allowed.includes(file)), "use the repository in src/lib/data/ instead of .from()").toEqual([]);
      expect(allowed.filter((file) => !querying.includes(file)), "no longer queries it directly: remove from the allowlist").toEqual([]);
    });
  }
});

/**
 * Every `.from(x)` call outside src/lib/data/, found by parsing the source (a text search misses a table named by a
 * variable). File storage (`.storage.from(bucket)`, a bucket constant or a hyphenated name) and `Array.from` /
 * `Buffer.from` are not queries.
 */
function directFromCalls() {
  const tables = new Map<string, Set<string>>();
  const variable = new Set<string>();
  const notQueries = new Set(["Array", "Buffer", "Uint8Array", "Int8Array", "Object", "Promise", "String", "Map", "Set"]);
  for (const file of files) {
    const sf = ts.createSourceFile(file, fs.readFileSync(path.join(root, file), "utf8"), ts.ScriptTarget.Latest, true);
    const visit = (node: ts.Node) => {
      if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === "from" && node.arguments.length === 1) {
        const receiver = node.expression.expression;
        const storage = ts.isPropertyAccessExpression(receiver) && receiver.name.text === "storage";
        const builtin = ts.isIdentifier(receiver) && notQueries.has(receiver.text);
        const arg = node.arguments[0];
        if (!storage && !builtin) {
          if (ts.isStringLiteral(arg) || ts.isNoSubstitutionTemplateLiteral(arg)) {
            if (/^[a-z][a-z0-9_]*$/.test(arg.text)) tables.set(arg.text, (tables.get(arg.text) ?? new Set()).add(file));
          } else if (!/BUCKET/.test(arg.getText())) {
            variable.add(file);
          }
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(sf);
  }
  return { tables, variable };
}

describe("data access layer census", () => {
  const { tables, variable } = directFromCalls();
  const registered = new Set(Object.keys(REPOSITORY_TABLES));

  it("no table is queried directly unless it is registered or listed as not yet migrated", () => {
    const unknown = [...tables.keys()].filter((t) => !registered.has(t) && !UNMIGRATED_TABLES.has(t)).sort();
    expect(unknown, "add a repository in src/lib/data/ for these tables (and register them in REPOSITORY_TABLES)").toEqual([]);
  });

  it("UNMIGRATED_TABLES lists only tables that are still queried directly", () => {
    const stale = [...UNMIGRATED_TABLES].filter((t) => !tables.has(t)).sort();
    expect(stale, "no longer queried directly: remove from UNMIGRATED_TABLES").toEqual([]);
    expect([...UNMIGRATED_TABLES].filter((t) => registered.has(t)), "registered tables don't belong in UNMIGRATED_TABLES").toEqual([]);
  });

  it("a query on a table named by a variable is only in a listed file", () => {
    expect([...variable].filter((f) => !(f in VARIABLE_TABLE_FILES)).sort(), "name the table with a literal inside a repository").toEqual([]);
    expect(Object.keys(VARIABLE_TABLE_FILES).filter((f) => !variable.has(f)), "no longer builds a variable-table query: remove from VARIABLE_TABLE_FILES").toEqual([]);
  });
});

/**
 * Supabase Auth's admin API (`<client>.auth.admin`: list, create, invite, ban, delete, sign-in links) is not a table, so the
 * `.from()` census cannot see it. Its accounts have a repository too (AuthUserRepository), which pages the listing past the
 * admin API's 1000 per page (a route that called listUsers itself silently dropped everyone after the first thousand) and has
 * an in-memory twin. Outside src/lib/data/, use `repos.authUsers`. `scripts/` is checked as well, since the launch scripts
 * used to talk to the admin API directly.
 */
describe("Supabase Auth admin API", () => {
  const authFiles = ["src/app", "src/lib", "src/components", "scripts"]
    .flatMap((dir) => sourceFiles(path.join(root, dir)))
    .map((file) => path.relative(root, file))
    .filter((file) => !file.startsWith("src/lib/data/"));

  it("is only used through AuthUserRepository", () => {
    const direct: string[] = [];
    for (const file of authFiles) {
      const source = fs.readFileSync(path.join(root, file), "utf8");
      // Parsing every file is slow under coverage; only a file that can contain `.auth.admin` (even split over lines) is parsed.
      if (!/\bauth\s*\.\s*admin\b/.test(source)) continue;
      const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
      const visit = (node: ts.Node) => {
        if (ts.isPropertyAccessExpression(node) && node.name.text === "admin" && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === "auth") {
          direct.push(file);
        }
        ts.forEachChild(node, visit);
      };
      visit(sf);
    }
    expect([...new Set(direct)].sort(), "use repos.authUsers (src/lib/data/auth-users.ts) instead of <client>.auth.admin").toEqual([]);
  });
});
