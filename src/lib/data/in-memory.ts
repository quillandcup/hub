import type { ActivityRow } from "./activities";
import type { AttendanceRow } from "./attendance";
import type { BadgeLevel, BadgeType, MemberBadge } from "./badges";
import type { EmailAliasRow, NameAliasRow } from "./aliases";
import type { PushSubscriptionRow } from "./push-subscriptions";
import type { ReminderLogRow } from "./reminder-log";
import type { NotificationLogRow } from "./notification-log";
import type { ProspectSeed } from "./prospects";
import type { InAppNotificationRow, NotificationPreference } from "./notifications";
import type { EventAttendeeRow, EventOfferRow, EventPhotoRow, EventRow, EventStripeProductRow } from "./events";
import type { MediaAsset } from "./media";
import type { BookSeed } from "./books";
import type { CheckinSeed, CommitmentSeed, DismissalSeed } from "./prickle-activity";
import type { HubSessionRow } from "./hub-sessions";
import type { CalendarSourceEvent } from "./calendar-events";
import type { FeedItemSeed, FeedTokenSeed } from "./calendar-feed";
import type { SlackUserSeed } from "./slack-users";
import type { IgnoredSlackUserSeed, RestrictedChannelSeed, SlackChannelMembershipSeed, SlackChannelSeed, SlackEmojiSeed, SlackMemberEventSeed } from "./slack-workspace";
import type { SlackFileSeed, SlackMessageSeed, SlackReactionSeed } from "./slack-messages";
import type { NewKajabiMember, NewSubscriptionHistory, KajabiContactSeed, KajabiCustomerSeed, KajabiOfferSeed, KajabiPurchaseSeed, StripeCustomerSeed, StripeProductSeed, StripeSubscriptionSeed, StripeInvoiceSeed, StripeChargeSeed } from "./billing";
import type { AmbiguousZoomNameRow, IgnoredZoomAppearanceRow, IgnoredZoomNameRow, PrickleJoinSettingRow, ZoomAccountRow, ZoomAttendeeRow, ZoomChatMessageRow, ZoomDecisionRow, ZoomMeetingPinRow, ZoomMeetingRow, ZoomParticipantEventRow, ZoomSeeds } from "./zoom";
import { PRIMARY_ZOOM_ACCOUNT_ID, primaryZoomAccountRow } from "../zoom-accounts";
import type { UnmatchedEvent } from "./unmatched-events";
import type { KajabiEmailBroadcastRow, KajabiEmailEventRow } from "./kajabi-emails";
import type { ResendEventRow } from "./resend";
import type { ChatChannelMemberSeed, ChatChannelSeed, ChatGapFillSeed, ChatMessageContentSeed, ChatMessageSeed, ChatReactionSeed, ChatSlackAuthorSeed } from "./chat";
import type { UserProfileSeed } from "./profiles";
import type { ScheduleRow } from "./prickle-schedules";
import type { Prickle, PrickleType } from "./prickles";
import type { Program, ProgramCohort, ProgramEnrollment } from "./programs";
import type { HiatusRow, JoinDateOverrideRow, ProfileOverrideStoredRow } from "./member-status-overrides";
import type { KajabiCourse, KajabiCourseOffer, KajabiLesson, KajabiLessonFile, KajabiModule } from "./kajabi-courses";
import type { Database } from "./database.types";
import type { Row } from "./db";
import type { WritingBalanceRow, WritingEntryRow, WritingGoalRow, WritingProjectRow } from "./writing";
import type { AuthUser } from "./auth-users";

/** The people and profile long-tail tables (staff, mentorships, awards, notes, outreach, work queue, feedback), one array of rows per table. */
export type PeopleTables = {
  staff: Row<"staff">[];
  mentorships: Row<"mentorships">[];
  bigSisterVolunteers: Row<"big_sister_volunteers">[];
  awards: Row<"member_awards">[];
  askMeAbout: Row<"member_ask_me_about">[];
  memberNotes: Row<"member_notes">[];
  rosterOptOuts: Row<"member_roster_opt_outs">[];
  onboarding: Row<"member_onboarding">[];
  slackConnections: Row<"member_slack_connections">[];
  outreachLeads: Row<"outreach_leads">[];
  outreachTouches: Row<"outreach_touches">[];
  workQueueCompletions: Row<"admin_work_queue_completions">[];
  dismissedDuplicateGroups: Row<"dismissed_duplicate_groups">[];
  feedback: Row<"feedback">[];
};

/** A member as the in-memory repositories need them: names for hosts and attendees, and the email only admins may see. */
export type MemberSeed = {
  id: string;
  name: string;
  displayName?: string | null;
  email?: string | null;
  /** "active" when not given. */
  status?: string;
  /** "kajabi" when not given. */
  source?: string;
  /** The Supabase Auth user this member signs in as. */
  userId?: string | null;
  staffRole?: string | null;
  kajabiId?: string | null;
  stripeCustomerId?: string | null;
  photoUrl?: string | null;
  bio?: string | null;
  instagramUrl?: string | null;
  facebookUrl?: string | null;
  twitterUrl?: string | null;
  birthdayMonth?: number | null;
  birthdayDay?: number | null;
  selfServiceNameChangedAt?: string | null;
  /** When the row was last written; the Kajabi processing run touches it for every Kajabi member. */
  updatedAt?: string | null;
  totalActiveMonths?: number;
  /** Dated cancel/resubscribe gaps (members.inactive_periods); null/absent = not computed yet. */
  inactivePeriods?: { start: string; end: string | null }[] | null;
  /** The Kajabi tags on the contact. */
  kajabiTags?: string[];
  /** Kajabi's marketing opt-in for the contact; null/absent = unknown. */
  kajabiSubscribed?: boolean | null;
  joinedAt?: string;
  firstJoinedAt?: string | null;
  mostRecentJoinedAt?: string | null;
};

/**
 * The typed tables behind the in-memory repositories. Joins (a prickle's type and host, an
 * attendee's name) read from here, so every in-memory repository over one dataset sees the same
 * world, the way the Supabase ones see one database. Build one in a test, or as a seed profile
 * for demos and docs, with typed rows instead of SQL.
 */
export class InMemoryDataset implements PeopleTables {
  // --- people and profile long tail (StaffRepository, MentorshipRepository, MemberProfileRepository, AwardRepository, OutreachRepository, AdminWorkQueueRepository) ---
  staff: Row<"staff">[];
  mentorships: Row<"mentorships">[];
  bigSisterVolunteers: Row<"big_sister_volunteers">[];
  awards: Row<"member_awards">[];
  askMeAbout: Row<"member_ask_me_about">[];
  memberNotes: Row<"member_notes">[];
  rosterOptOuts: Row<"member_roster_opt_outs">[];
  onboarding: Row<"member_onboarding">[];
  slackConnections: Row<"member_slack_connections">[];
  outreachLeads: Row<"outreach_leads">[];
  outreachTouches: Row<"outreach_touches">[];
  workQueueCompletions: Row<"admin_work_queue_completions">[];
  dismissedDuplicateGroups: Row<"dismissed_duplicate_groups">[];
  feedback: Row<"feedback">[];
  members: MemberSeed[];
  prickleTypes: PrickleType[];
  prickles: Prickle[];
  attendance: AttendanceRow[];
  notificationPreferences: NotificationPreference[];
  inAppNotifications: InAppNotificationRow[];
  nameAliases: NameAliasRow[];
  emailAliases: EmailAliasRow[];
  pushSubscriptions: PushSubscriptionRow[];
  reminderLog: ReminderLogRow[];
  /** What the app sent members and shared places (`notification_log`). */
  notificationLog: NotificationLogRow[];
  /** Instagram prospects found for outreach (`outreach_prospects`). */
  prospects: ProspectSeed[];
  badgeTypes: BadgeType[];
  badgeLevels: BadgeLevel[];
  memberBadges: MemberBadge[];
  /** Events: a slug and the prickle each stands on (its schedule is that prickle's); the other columns are optional. */
  events: EventRow[];
  /** The schedules of events made in the Hub (`hub_sessions`), projected into `prickles` with source "hub". */
  hubSessions: HubSessionRow[];
  /** Hosting schedules (a host's slot for a month). */
  prickleSchedules: ScheduleRow[];
  writingProjects: WritingProjectRow[];
  writingGoals: WritingGoalRow[];
  writingEntries: WritingEntryRow[];
  writingBalances: WritingBalanceRow[];
  /** The member activity log. */
  activities: ActivityRow[];
  /** Signed-in users' profiles (role, time zones), keyed by Supabase Auth user id. */
  userProfiles: UserProfileSeed[];
  /** The staff roles each user holds (`user_roles`); the old `userProfiles` role counts too, as in the database. */
  userRoles: { user_id: string; role: string }[];
  /** The Bronze copy of the Google Calendar (`bronze.calendar_events`). */
  calendarEvents: CalendarSourceEvent[];
  /** The Bronze copy of the workspace's Slack users (`bronze.slack_users`). */
  slackUsers: SlackUserSeed[];
  /** The Bronze copy of Slack conversations (`bronze.slack_channels`), the users admins skip (`ignored_slack_users`) and the private channels staff can't read (`restricted_slack_channels`). */
  slackChannels: SlackChannelSeed[];
  ignoredSlackUsers: IgnoredSlackUserSeed[];
  restrictedSlackChannels: RestrictedChannelSeed[];
  /** Who is in each Slack conversation (`bronze.slack_channel_members`), the append-only join/leave history (`slack_channel_member_events`) and the custom emoji (`slack_custom_emoji`). */
  slackChannelMembers: SlackChannelMembershipSeed[];
  slackMemberEvents: SlackMemberEventSeed[];
  slackCustomEmoji: SlackEmojiSeed[];
  /** The Bronze copy of Slack messages and reactions (`bronze.slack_messages`, `slack_reactions`). */
  slackMessages: SlackMessageSeed[];
  slackReactions: SlackReactionSeed[];
  /** Files on Slack messages and where our copy is (`bronze.slack_files`). */
  slackFiles: SlackFileSeed[];
  /** The Bronze copy of Zoom attendance (`bronze.zoom_attendees`, `bronze.zoom_meetings`) and the names ignored everywhere. */
  zoomAttendees: ZoomAttendeeRow[];
  zoomMeetings: ZoomMeetingRow[];
  /** The Zoom accounts the Hub imports from and the keep/ignore decisions about their meetings (ZoomRepository). The primary account is always there. */
  zoomAccounts: ZoomAccountRow[];
  zoomDecisions: ZoomDecisionRow[];
  /** Staff pins of a Zoom meeting link to a prickle (ZoomRepository). */
  zoomMeetingPins: ZoomMeetingPinRow[];
  /** Marketing emails staff wrote (`email_broadcasts`). */
  emailBroadcasts: Row<"email_broadcasts">[];
  /** Email layouts staff saved (`email_layouts`). */
  emailLayouts: Row<"email_layouts">[];
  /** The Mux assets the Kajabi page import made, one per Wistia media (`landing_video_imports`). */
  landingVideoImports: Row<"landing_video_imports">[];
  ignoredZoomNames: IgnoredZoomNameRow[];
  /** Zoom names ignored for one prickle, the live join/leave events and the ambiguous-name queue (ZoomRepository). */
  ignoredZoomAppearances: IgnoredZoomAppearanceRow[];
  zoomParticipantEvents: ZoomParticipantEventRow[];
  /** The in-meeting chat the Zoom webhook saw (ZoomRepository). */
  zoomChatMessages: ZoomChatMessageRow[];
  /** The email events Resend reported (`bronze.resend_events`, ResendEventRepository). */
  resendEvents: ResendEventRow[];
  /** Kajabi's sent email broadcasts and what recipients did with them (`bronze.kajabi_email_*`, KajabiEmailRepository). */
  kajabiEmailBroadcasts: KajabiEmailBroadcastRow[];
  kajabiEmailEvents: KajabiEmailEventRow[];
  ambiguousZoomNames: AmbiguousZoomNameRow[];
  /** How to join the prickle room (ZoomRepository). */
  joinSettings: PrickleJoinSettingRow[];
  /** Per-member stats recomputed from attendance (`member_metrics`, `member_engagement`); the repositories only drop a member's rows. */
  memberMetrics: { member_id: string }[];
  memberEngagement: { member_id: string }[];
  /** The calendar items queued for review and the decisions made on them (`unmatched_calendar_events`). */
  unmatchedEvents: UnmatchedEvent[];
  /** Programs, their cohorts and the members enrolled in them. */
  programs: Program[];
  programCohorts: ProgramCohort[];
  programEnrollments: ProgramEnrollment[];
  /** The Hub's mirror of bridged Slack conversations (chat), one array per table. */
  chatChannels: ChatChannelSeed[];
  chatChannelMembers: ChatChannelMemberSeed[];
  chatMessages: ChatMessageSeed[];
  chatMessageContents: ChatMessageContentSeed[];
  chatReactions: ChatReactionSeed[];
  chatSlackAuthors: ChatSlackAuthorSeed[];
  chatGapFills: ChatGapFillSeed[];
  /** The media library (`media_assets`). */
  mediaAssets: MediaAsset[];
  /** Courses, modules and lessons, by which library assets they show (what the media library's usage list needs). */
  courseImages: { id: string; kind: "course" | "module" | "lesson"; title: string; asset_ids: string[] }[];
  /** Members' bookshelves (`member_books`): the id, owner, title, publish date and cover asset are required, the other columns default. */
  memberBooks: BookSeed[];
  // --- Kajabi course Bronze (KajabiCourseRepository) ---
  kajabiCourses: KajabiCourse[];
  kajabiModules: KajabiModule[];
  kajabiLessons: KajabiLesson[];
  kajabiLessonFiles: KajabiLessonFile[];
  kajabiCourseOffers: KajabiCourseOffer[];
  kajabiProductProgress: Database["bronze"]["Tables"]["kajabi_product_progress"]["Row"][];
  /** Who holds each offer in Kajabi, bought or granted (`bronze.kajabi_offer_holders`). */
  kajabiOfferHolders: Database["bronze"]["Tables"]["kajabi_offer_holders"]["Row"][];
  kajabiLessonProgress: Database["bronze"]["Tables"]["kajabi_lesson_progress"]["Row"][];
  kajabiLessonComments: Database["bronze"]["Tables"]["kajabi_lesson_comments"]["Row"][];
  /** The quizzes the lesson capture read from Kajabi's quiz editor (`bronze.kajabi_quizzes`). */
  kajabiQuizzes: Database["bronze"]["Tables"]["kajabi_quizzes"]["Row"][];
  /** Members' past quiz submissions read from Kajabi's Results tab (`bronze.kajabi_quiz_responses`). */
  kajabiQuizResponses: Database["bronze"]["Tables"]["kajabi_quiz_responses"]["Row"][];
  /** What a member removal keeps so a capture can not bring the data back (`public.removal_tombstones`). */
  removalTombstones: Database["public"]["Tables"]["removal_tombstones"]["Row"][];
  /** The Bronze copy of Kajabi and Stripe billing (`bronze.kajabi_contacts`, `kajabi_customers`, `kajabi_purchases`, `kajabi_offers`, `stripe_customers`, `stripe_products`, `stripe_subscriptions`). */
  kajabiContacts: KajabiContactSeed[];
  kajabiCustomers: KajabiCustomerSeed[];
  kajabiPurchases: KajabiPurchaseSeed[];
  kajabiOffers: KajabiOfferSeed[];
  stripeCustomers: StripeCustomerSeed[];
  stripeProducts: StripeProductSeed[];
  stripeSubscriptions: StripeSubscriptionSeed[];
  /** Stripe invoices and charges (`bronze.stripe_invoices`, `stripe_charges`). */
  stripeInvoices: StripeInvoiceSeed[];
  stripeCharges: StripeChargeSeed[];
  /** The members export (`bronze.kajabi_members`, append only) and the subscription export (`bronze.subscription_history`), as the imports wrote them. */
  kajabiMembers: NewKajabiMember[];
  subscriptionHistory: NewSubscriptionHistory[];
  // --- member status and profile overrides (MemberStatusRepository) ---
  /** Hiatus windows (`member_hiatus_history`). */
  memberHiatuses: HiatusRow[];
  /** Legacy join-date corrections (`member_join_date_overrides`). */
  memberJoinDateOverrides: JoinDateOverrideRow[];
  /** What members edited in their profile (`member_profile_overrides`). */
  memberProfileOverrides: ProfileOverrideStoredRow[];
  // --- what members do around prickles (PrickleActivityRepository) ---
  /** Commitments to weekly slots (`prickle_commitments`, with their slots). */
  prickleCommitments: CommitmentSeed[];
  /** Saved check-ins (`prickle_checkins`), cleared ones kept with `deletedAt`. */
  prickleCheckins: CheckinSeed[];
  /** Dismissed check-in offers (`prickle_checkin_dismissals`) and check-out offers (`prickle_checkout_dismissals`). */
  checkinDismissals: DismissalSeed[];
  checkoutDismissals: DismissalSeed[];
  // --- calendar feed and sync (CalendarFeedRepository, CalendarSyncStateRepository) ---
  /** Members' calendar feed tokens (`calendar_feed_tokens`) and the items they added by hand (`calendar_feed_items`). */
  calendarFeedTokens: FeedTokenSeed[];
  calendarFeedItems: FeedItemSeed[];
  /** The Google calendar sync leases and watermarks (`calendar_sync_state`). */
  calendarSyncStates: Row<"calendar_sync_state">[];
  // --- the Hub's courses (CourseRepository, CourseProgressRepository) ---
  /** The Silver curriculum (`courses`, `course_modules`, `course_lessons`, `course_lesson_files`) and the Mux videos (`videos`). */
  courses: Row<"courses">[];
  /** The addresses published courses used to have (`course_address_redirects`); the twin of the trigger on `courses` writes them. */
  courseAddressRedirects: Row<"course_address_redirects">[];
  courseModules: Row<"course_modules">[];
  courseLessons: Row<"course_lessons">[];
  courseLessonFiles: Row<"course_lesson_files">[];
  videos: Row<"videos">[];
  /** Media ids that share another video (`video_aliases`). */
  videoAliases: Row<"video_aliases">[];
  /** The caption, subtitle and transcript files of a video (`video_text_tracks`). */
  videoTextTracks: Row<"video_text_tracks">[];
  /** What members did and may open: `lesson_progress`, `course_access`, staff `course_access_grants`, `video_watch_segments`. */
  lessonProgress: Row<"lesson_progress">[];
  courseAccess: Row<"course_access">[];
  courseAccessGrants: Row<"course_access_grants">[];
  videoWatchSegments: Row<"video_watch_segments">[];
  /** Hosting leftovers: hosts' vibe tags, month locks of the hosting schedule, the check-in DM claims (PrickleRepository, PrickleScheduleRepository, PrickleActivityRepository). */
  hostVibes: Row<"prickle_host_vibes">[];
  scheduleLocks: Row<"prickle_schedule_locks">[];
  checkinDmLog: Row<"prickle_checkin_dm_log">[];
  /** The Wheel of Wonder's matches (WheelOfWonderRepository) and the page-view log (AccessEventRepository). */
  wheelMatches: Row<"wheel_of_wonder_matches">[];
  accessEvents: Row<"access_events">[];
  /** Hedgie Care: staff's reach-out periods with members (CareRepository). */
  careEngagements: Row<"care_engagements">[];
  /** The Slack DMs staff chose to track for Hedgie Care (CareTrackedDmRepository). */
  careTrackedDms: Row<"care_tracked_dms">[];
  /** Who interacted with whom in chat (MemberInteractionRepository). */
  memberInteractions: Row<"member_interactions">[];
  /** The lesson video each chat message shares (ChatVideoRepository). */
  chatMessageVideos: Row<"chat_message_videos">[];
  /** Course quizzes (QuizRepository): `quizzes`, their questions and options, members' attempts and what they picked. */
  quizzes: Row<"quizzes">[];
  quizQuestions: Row<"quiz_questions">[];
  quizOptions: Row<"quiz_options">[];
  quizAttempts: Row<"quiz_attempts">[];
  quizAttemptAnswers: Row<"quiz_attempt_answers">[];
  lessonComments: Row<"lesson_comments">[];
  lessonCommentReports: Row<"lesson_comment_reports">[];
  lessonCommentFollows: Row<"lesson_comment_follows">[];
  lessonCommentReads: Row<"lesson_comment_reads">[];
  /** The members who teach each course (CourseInstructorRepository). */
  courseInstructors: Row<"course_instructors">[];
  /** The preview cards of links in Hub-written chat messages (ChatLinkPreviewRepository). */
  chatLinkPreviews: Row<"chat_link_previews">[];
  /** The cards an author removed from a chat message (ChatLinkPreviewRepository). */
  chatHiddenUnfurls: Row<"chat_hidden_unfurls">[];
  /** A member's blocked link previews (ChatLinkPreviewRepository). */
  chatPreviewBlocks: Row<"chat_preview_blocks">[];
  /** Members' unsent chat text (ChatDraftRepository). */
  chatDrafts: Row<"chat_drafts">[];
  /** Staff notes on members' CRM profiles (AdminNoteRepository). */
  adminNotes: Row<"member_admin_notes">[];
  // --- segments, feature flags, Slack sign-in, usage events (SegmentRepository, FeatureFlagRepository, SlackSignInRepository, AnalyticsEventRepository) ---
  /** Member segments (`segments`) and who is in them (`segment_members`). */
  segments: Row<"segments">[];
  segmentMembers: Row<"segment_members">[];
  /** The flag registry (`feature_flags`), the segments each flag is linked to, and the previews users turned on for themselves. */
  featureFlags: Row<"feature_flags">[];
  featureFlagSegments: Row<"feature_flag_segments">[];
  userFeaturePreviews: Row<"user_feature_previews">[];
  /** Slack user to Hub account bindings and the single-use sign-in credentials (hashes only). */
  slackIdentities: Row<"slack_identities">[];
  slackSignInTokens: Row<"slack_sign_in_tokens">[];
  /** Supabase Auth accounts (AuthUserRepository); not a table, so no Row type. */
  authUsers: AuthUser[];
  /** The raw usage events (`analytics_events`). */
  analyticsEvents: Row<"analytics_events">[];
  /** Landing pages and the version kept at each publish (LandingPageRepository). */
  landingPages: Row<"landing_pages">[];
  landingPageVersions: Row<"landing_page_versions">[];
  /** The one row of the site template shared by website pages (LandingSiteTemplateRepository). */
  landingSiteTemplates: Row<"landing_site_template">[];
  /** The version kept at each publish of the site template. */
  landingSiteTemplateVersions: Row<"landing_site_template_versions">[];
  /** Writer profiles and the handles they gave up (WriterProfileRepository). */
  writerProfiles: Row<"writer_profiles">[];
  writerProfileHandles: Row<"writer_profile_handles">[];
  /** The Finisher record (MilestoneRepository). */
  memberMilestones: Row<"member_milestones">[];
  /** "Not yet" answers to the project-stage prompt (MilestoneRepository.snooze). */
  memberMilestoneSnoozes: Row<"member_milestone_snoozes">[];
  /** The "holding my book" photo of a Bookshelf book (MilestoneRepository.setBookPhoto). */
  memberBookPhotos: Row<"member_book_photos">[];
  /** The Google Calendar push channels (`calendar_watch_channels`). */
  calendarWatchChannels: Row<"calendar_watch_channels">[];
  // --- event photos ---
  eventPhotos: EventPhotoRow[];
  // --- calendar sync ---
  /** Attendees of events: the calendar sync keeps an event that has attendees or photos. */
  eventAttendees: EventAttendeeRow[];
  /** The Kajabi offers that sell each event (`community_event_offers`). */
  eventOffers: EventOfferRow[];
  eventStripeProducts: EventStripeProductRow[];
  /** Buyers marked as not attending an event (`event_buyers_not_attending`). */
  eventNotAttending: Row<"event_buyers_not_attending">[];
  /** Why staff say a billing reconciliation row is as it is (`billing_acknowledgements`). */
  billingAcknowledgements: Row<"billing_acknowledgements">[];
  /** Links staff confirmed between a hand-made invoice and the invoices it collected (`billing_settlements`). */
  billingSettlements: Row<"billing_settlements">[];
  /** What staff decided about Stripe customers no member matched (`stripe_customer_decisions`). */
  stripeCustomerDecisions: Row<"stripe_customer_decisions">[];
  /** Who paid for a member's access when the member did not (`sponsored_access`). */
  sponsoredAccess: Row<"sponsored_access">[];

  constructor(
    init: Partial<
      Pick<InMemoryDataset, "members" | "prickleTypes" | "prickles" | "attendance" | "notificationPreferences" | "inAppNotifications" | "badgeTypes" | "badgeLevels" | "memberBadges" | "events" | "hubSessions" | "pushSubscriptions" | "reminderLog" | "notificationLog" | "prospects" | "nameAliases" | "emailAliases" | "writingProjects" | "writingGoals" | "writingEntries" | "writingBalances" | "eventPhotos" | "eventAttendees" | "eventOffers" | "eventStripeProducts" | "eventNotAttending" | "billingAcknowledgements" | "billingSettlements" | "stripeCustomerDecisions" | "sponsoredAccess" | "prickleSchedules" | "activities" | "userProfiles" | "userRoles" | "calendarEvents" | "slackUsers" | "slackChannels" | "ignoredSlackUsers" | "restrictedSlackChannels" | "slackChannelMembers" | "slackMemberEvents" | "slackCustomEmoji" | "slackMessages" | "slackReactions" | "slackFiles" | "ignoredZoomNames" | "unmatchedEvents" | "programs" | "programCohorts" | "programEnrollments" | "chatChannels" | "chatChannelMembers" | "chatMessages" | "chatMessageContents" | "chatReactions" | "chatSlackAuthors" | "chatGapFills" | "mediaAssets" | "memberBooks" | "courseImages" | "kajabiCourses" | "kajabiModules" | "kajabiLessons" | "kajabiLessonFiles" | "kajabiCourseOffers" | "kajabiProductProgress" | "kajabiOfferHolders" | "kajabiLessonProgress" | "kajabiLessonComments" | "kajabiQuizzes" | "kajabiQuizResponses" | "removalTombstones" | "kajabiContacts" | "kajabiCustomers" | "kajabiPurchases" | "kajabiOffers" | "stripeCustomers" | "stripeProducts" | "stripeSubscriptions" | "stripeInvoices" | "stripeCharges" | "kajabiMembers" | "subscriptionHistory" | "memberHiatuses" | "memberJoinDateOverrides" | "memberProfileOverrides" | "prickleCommitments" | "prickleCheckins" | "checkinDismissals" | "checkoutDismissals" | "calendarFeedTokens" | "calendarFeedItems" | "calendarSyncStates" | "courses" | "courseAddressRedirects" | "courseModules" | "courseLessons" | "courseLessonFiles" | "videos" | "videoAliases" | "videoTextTracks" | "lessonProgress" | "courseAccess" | "courseAccessGrants" | "videoWatchSegments" | "ignoredZoomAppearances" | "zoomAccounts" | "zoomDecisions" | "zoomMeetingPins" | "emailBroadcasts" | "emailLayouts" | "resendEvents" | "kajabiEmailBroadcasts" | "kajabiEmailEvents" | "ambiguousZoomNames" | "memberMetrics" | "memberEngagement" | "hostVibes" | "scheduleLocks" | "checkinDmLog" | "wheelMatches" | "accessEvents" | "chatMessageVideos" | "quizzes" | "quizQuestions" | "quizOptions" | "quizAttempts" | "quizAttemptAnswers" | "lessonComments" | "lessonCommentReports" | "lessonCommentFollows" | "lessonCommentReads" | "courseInstructors" | "careEngagements" | "careTrackedDms" | "memberInteractions" | "chatLinkPreviews" | "chatHiddenUnfurls" | "chatPreviewBlocks" | "chatDrafts" | "adminNotes" | "joinSettings" | "segments" | "segmentMembers" | "featureFlags" | "featureFlagSegments" | "userFeaturePreviews" | "slackIdentities" | "slackSignInTokens" | "analyticsEvents" | "calendarWatchChannels" | "authUsers" | "landingPages" | "landingPageVersions" | "landingSiteTemplates" | "landingSiteTemplateVersions" | "landingVideoImports" | "writerProfiles" | "writerProfileHandles" | "memberMilestones" | "memberMilestoneSnoozes" | "memberBookPhotos">
    > &
      Partial<ZoomSeeds> &
      Partial<PeopleTables> = {},
  ) {
    this.staff = (init.staff ?? []).map((row) => ({ ...row }));
    this.mentorships = (init.mentorships ?? []).map((row) => ({ ...row }));
    this.bigSisterVolunteers = (init.bigSisterVolunteers ?? []).map((row) => ({ ...row }));
    this.awards = (init.awards ?? []).map((row) => ({ ...row }));
    this.askMeAbout = (init.askMeAbout ?? []).map((row) => ({ ...row, topics: [...row.topics] }));
    this.memberNotes = (init.memberNotes ?? []).map((row) => ({ ...row }));
    this.rosterOptOuts = (init.rosterOptOuts ?? []).map((row) => ({ ...row }));
    this.onboarding = (init.onboarding ?? []).map((row) => ({ ...row, marked_steps: [...row.marked_steps] }));
    this.slackConnections = (init.slackConnections ?? []).map((row) => ({ ...row, scopes: [...row.scopes] }));
    this.outreachLeads = (init.outreachLeads ?? []).map((row) => ({ ...row }));
    this.outreachTouches = (init.outreachTouches ?? []).map((row) => ({ ...row }));
    this.workQueueCompletions = (init.workQueueCompletions ?? []).map((row) => ({ ...row }));
    this.dismissedDuplicateGroups = (init.dismissedDuplicateGroups ?? []).map((row) => ({ ...row }));
    this.feedback = (init.feedback ?? []).map((row) => ({ ...row }));
    this.members = (init.members ?? []).map((row) => ({ ...row }));
    this.prickleTypes = (init.prickleTypes ?? []).map((row) => ({ ...row }));
    this.prickles = (init.prickles ?? []).map((row) => ({ ...row }));
    this.attendance = (init.attendance ?? []).map((row) => ({ ...row }));
    this.notificationPreferences = (init.notificationPreferences ?? []).map((row) => ({ ...row }));
    this.inAppNotifications = (init.inAppNotifications ?? []).map((row) => ({ ...row }));
    this.nameAliases = (init.nameAliases ?? []).map((row) => ({ ...row }));
    this.emailAliases = (init.emailAliases ?? []).map((row) => ({ ...row }));
    this.pushSubscriptions = (init.pushSubscriptions ?? []).map((row) => ({ ...row }));
    this.reminderLog = (init.reminderLog ?? []).map((row) => ({ ...row }));
    this.notificationLog = (init.notificationLog ?? []).map((row) => ({ ...row }));
    this.prospects = (init.prospects ?? []).map((row) => ({ ...row }));
    this.badgeTypes = (init.badgeTypes ?? []).map((row) => ({ ...row }));
    this.badgeLevels = (init.badgeLevels ?? []).map((row) => ({ ...row }));
    this.memberBadges = (init.memberBadges ?? []).map((row) => ({ ...row }));
    this.events = (init.events ?? []).map((row) => ({ ...row }));
    this.hubSessions = (init.hubSessions ?? []).map((row) => ({ ...row }));
    this.eventAttendees = (init.eventAttendees ?? []).map((row) => ({ ...row }));
    this.eventOffers = (init.eventOffers ?? []).map((row) => ({ ...row }));
    this.eventStripeProducts = (init.eventStripeProducts ?? []).map((row) => ({ ...row }));
    this.eventNotAttending = (init.eventNotAttending ?? []).map((row) => ({ ...row }));
    this.billingAcknowledgements = (init.billingAcknowledgements ?? []).map((row) => ({ ...row }));
    this.billingSettlements = (init.billingSettlements ?? []).map((row) => ({ ...row }));
    this.stripeCustomerDecisions = (init.stripeCustomerDecisions ?? []).map((row) => ({ ...row }));
    this.sponsoredAccess = (init.sponsoredAccess ?? []).map((row) => ({ ...row }));
    this.prickleSchedules = (init.prickleSchedules ?? []).map((row) => ({ ...row }));
    this.writingProjects = (init.writingProjects ?? []).map((row) => ({ ...row }));
    this.writingGoals = (init.writingGoals ?? []).map((row) => ({ ...row }));
    this.writingEntries = (init.writingEntries ?? []).map((row) => ({ ...row }));
    this.writingBalances = (init.writingBalances ?? []).map((row) => ({ ...row }));
    this.activities = (init.activities ?? []).map((row) => ({ ...row }));
    this.userProfiles = (init.userProfiles ?? []).map((row) => ({ ...row }));
    this.userRoles = (init.userRoles ?? []).map((row) => ({ ...row }));
    this.calendarEvents = (init.calendarEvents ?? []).map((row) => ({ ...row }));
    this.slackUsers = (init.slackUsers ?? []).map((row) => ({ ...row }));
    this.slackChannels = (init.slackChannels ?? []).map((row) => ({ ...row }));
    this.ignoredSlackUsers = (init.ignoredSlackUsers ?? []).map((row) => ({ ...row }));
    this.restrictedSlackChannels = (init.restrictedSlackChannels ?? []).map((row) => ({ ...row }));
    this.slackChannelMembers = (init.slackChannelMembers ?? []).map((row) => ({ ...row }));
    this.slackMemberEvents = (init.slackMemberEvents ?? []).map((row) => ({ ...row }));
    this.slackCustomEmoji = (init.slackCustomEmoji ?? []).map((row) => ({ ...row }));
    this.slackMessages = (init.slackMessages ?? []).map((row) => ({ ...row }));
    this.slackReactions = (init.slackReactions ?? []).map((row) => ({ ...row }));
    this.slackFiles = (init.slackFiles ?? []).map((row) => ({ ...row }));
    // A row with no account belongs to the primary one, as in the database.
    this.zoomAttendees = (init.zoomAttendees ?? []).map((row) => ({ ...row, zoom_account: row.zoom_account ?? PRIMARY_ZOOM_ACCOUNT_ID }));
    this.zoomMeetings = (init.zoomMeetings ?? []).map((row) => ({ ...row, zoom_account: row.zoom_account ?? PRIMARY_ZOOM_ACCOUNT_ID }));
    this.zoomAccounts = (init.zoomAccounts ?? [primaryZoomAccountRow()]).map((row) => ({ ...row }));
    this.zoomDecisions = (init.zoomDecisions ?? []).map((row) => ({ ...row }));
    this.zoomMeetingPins = (init.zoomMeetingPins ?? []).map((row) => ({ ...row }));
    this.emailBroadcasts = (init.emailBroadcasts ?? []).map((row) => ({ ...row }));
    this.emailLayouts = (init.emailLayouts ?? []).map((row) => ({ ...row }));
    this.landingVideoImports = (init.landingVideoImports ?? []).map((row) => ({ ...row }));
    this.ignoredZoomNames = (init.ignoredZoomNames ?? []).map((row) => ({ ...row }));
    this.ignoredZoomAppearances = (init.ignoredZoomAppearances ?? []).map((row) => ({ ...row }));
    this.zoomParticipantEvents = (init.zoomParticipantEvents ?? []).map((row) => ({ ...row, zoom_account: row.zoom_account ?? PRIMARY_ZOOM_ACCOUNT_ID }));
    this.zoomChatMessages = (init.zoomChatMessages ?? []).map((row) => ({ ...row, zoom_account: row.zoom_account ?? PRIMARY_ZOOM_ACCOUNT_ID }));
    this.resendEvents = (init.resendEvents ?? []).map((row) => ({ ...row, recipients: [...row.recipients] }));
    this.kajabiEmailBroadcasts = (init.kajabiEmailBroadcasts ?? []).map((row) => ({ ...row }));
    this.kajabiEmailEvents = (init.kajabiEmailEvents ?? []).map((row) => ({ ...row }));
    this.ambiguousZoomNames = (init.ambiguousZoomNames ?? []).map((row) => ({ ...row, candidate_member_ids: [...row.candidate_member_ids] }));
    this.joinSettings = (init.joinSettings ?? []).map((row) => ({ ...row }));
    this.memberMetrics = (init.memberMetrics ?? []).map((row) => ({ ...row }));
    this.memberEngagement = (init.memberEngagement ?? []).map((row) => ({ ...row }));
    this.unmatchedEvents = (init.unmatchedEvents ?? []).map((row) => ({ ...row }));
    this.programs = (init.programs ?? []).map((row) => ({ ...row }));
    this.programCohorts = (init.programCohorts ?? []).map((row) => ({ ...row }));
    this.programEnrollments = (init.programEnrollments ?? []).map((row) => ({ ...row }));
    this.chatChannels = (init.chatChannels ?? []).map((row) => ({ ...row }));
    this.chatChannelMembers = (init.chatChannelMembers ?? []).map((row) => ({ ...row }));
    this.chatMessages = (init.chatMessages ?? []).map((row) => ({ ...row }));
    this.chatMessageContents = (init.chatMessageContents ?? []).map((row) => ({ ...row }));
    this.chatReactions = (init.chatReactions ?? []).map((row) => ({ ...row }));
    this.chatSlackAuthors = (init.chatSlackAuthors ?? []).map((row) => ({ ...row }));
    this.chatGapFills = (init.chatGapFills ?? []).map((row) => ({ ...row }));
    this.mediaAssets = (init.mediaAssets ?? []).map((row) => ({ ...row }));
    this.memberBooks = (init.memberBooks ?? []).map((row) => ({ ...row }));
    this.courseImages = (init.courseImages ?? []).map((row) => ({ ...row, asset_ids: [...row.asset_ids] }));
    this.kajabiCourses = (init.kajabiCourses ?? []).map((row) => ({ ...row }));
    this.kajabiModules = (init.kajabiModules ?? []).map((row) => ({ ...row }));
    this.kajabiLessons = (init.kajabiLessons ?? []).map((row) => ({ ...row }));
    this.kajabiLessonFiles = (init.kajabiLessonFiles ?? []).map((row) => ({ ...row }));
    this.kajabiCourseOffers = (init.kajabiCourseOffers ?? []).map((row) => ({ ...row }));
    this.kajabiProductProgress = (init.kajabiProductProgress ?? []).map((row) => ({ ...row }));
    this.kajabiOfferHolders = (init.kajabiOfferHolders ?? []).map((row) => ({ ...row }));
    this.kajabiLessonProgress = (init.kajabiLessonProgress ?? []).map((row) => ({ ...row }));
    this.kajabiLessonComments = (init.kajabiLessonComments ?? []).map((row) => ({ ...row }));
    this.kajabiQuizzes = (init.kajabiQuizzes ?? []).map((row) => ({ ...row }));
    this.kajabiQuizResponses = (init.kajabiQuizResponses ?? []).map((row) => ({ ...row }));
    this.removalTombstones = (init.removalTombstones ?? []).map((row) => ({ ...row }));
    this.kajabiContacts = (init.kajabiContacts ?? []).map((row) => ({ ...row }));
    this.kajabiCustomers = (init.kajabiCustomers ?? []).map((row) => ({ ...row }));
    this.kajabiPurchases = (init.kajabiPurchases ?? []).map((row) => ({ ...row }));
    this.kajabiOffers = (init.kajabiOffers ?? []).map((row) => ({ ...row }));
    this.stripeCustomers = (init.stripeCustomers ?? []).map((row) => ({ ...row }));
    this.stripeProducts = (init.stripeProducts ?? []).map((row) => ({ ...row }));
    this.stripeSubscriptions = (init.stripeSubscriptions ?? []).map((row) => ({ ...row }));
    this.stripeInvoices = (init.stripeInvoices ?? []).map((row) => ({ ...row }));
    this.stripeCharges = (init.stripeCharges ?? []).map((row) => ({ ...row }));
    this.kajabiMembers = (init.kajabiMembers ?? []).map((row) => ({ ...row }));
    this.subscriptionHistory = (init.subscriptionHistory ?? []).map((row) => ({ ...row }));
    this.memberHiatuses = (init.memberHiatuses ?? []).map((row) => ({ ...row }));
    this.memberJoinDateOverrides = (init.memberJoinDateOverrides ?? []).map((row) => ({ ...row }));
    this.memberProfileOverrides = (init.memberProfileOverrides ?? []).map((row) => ({ ...row }));
    this.prickleCommitments = (init.prickleCommitments ?? []).map((row) => ({ ...row, slots: row.slots.map((slot) => ({ ...slot })) }));
    this.prickleCheckins = (init.prickleCheckins ?? []).map((row) => ({ ...row, checkin: { ...row.checkin } }));
    this.checkinDismissals = (init.checkinDismissals ?? []).map((row) => ({ ...row }));
    this.checkoutDismissals = (init.checkoutDismissals ?? []).map((row) => ({ ...row }));
    this.calendarFeedTokens = (init.calendarFeedTokens ?? []).map((row) => ({ ...row }));
    this.calendarFeedItems = (init.calendarFeedItems ?? []).map((row) => ({ ...row }));
    this.calendarSyncStates = (init.calendarSyncStates ?? []).map((row) => ({ ...row }));
    this.courses = (init.courses ?? []).map((row) => ({ ...row }));
    this.courseAddressRedirects = (init.courseAddressRedirects ?? []).map((row) => ({ ...row }));
    this.courseModules = (init.courseModules ?? []).map((row) => ({ ...row }));
    this.courseLessons = (init.courseLessons ?? []).map((row) => ({ ...row }));
    this.courseLessonFiles = (init.courseLessonFiles ?? []).map((row) => ({ ...row }));
    this.videos = (init.videos ?? []).map((row) => ({ ...row }));
    this.videoAliases = (init.videoAliases ?? []).map((row) => ({ ...row }));
    this.videoTextTracks = (init.videoTextTracks ?? []).map((row) => ({ ...row }));
    this.lessonProgress = (init.lessonProgress ?? []).map((row) => ({ ...row }));
    this.courseAccess = (init.courseAccess ?? []).map((row) => ({ ...row }));
    this.courseAccessGrants = (init.courseAccessGrants ?? []).map((row) => ({ ...row }));
    this.videoWatchSegments = (init.videoWatchSegments ?? []).map((row) => ({ ...row }));
    this.hostVibes = (init.hostVibes ?? []).map((row) => ({ ...row }));
    this.scheduleLocks = (init.scheduleLocks ?? []).map((row) => ({ ...row }));
    this.checkinDmLog = (init.checkinDmLog ?? []).map((row) => ({ ...row }));
    this.wheelMatches = (init.wheelMatches ?? []).map((row) => ({ ...row }));
    this.accessEvents = (init.accessEvents ?? []).map((row) => ({ ...row }));
    this.careEngagements = (init.careEngagements ?? []).map((row) => ({ ...row }));
    this.careTrackedDms = (init.careTrackedDms ?? []).map((row) => ({ ...row }));
    this.memberInteractions = (init.memberInteractions ?? []).map((row) => ({ ...row }));
    this.chatMessageVideos = (init.chatMessageVideos ?? []).map((row) => ({ ...row }));
    this.quizzes = (init.quizzes ?? []).map((row) => ({ ...row }));
    this.quizQuestions = (init.quizQuestions ?? []).map((row) => ({ ...row }));
    this.quizOptions = (init.quizOptions ?? []).map((row) => ({ ...row }));
    this.quizAttempts = (init.quizAttempts ?? []).map((row) => ({ ...row }));
    this.quizAttemptAnswers = (init.quizAttemptAnswers ?? []).map((row) => ({ ...row }));
    this.lessonComments = (init.lessonComments ?? []).map((row) => ({ ...row }));
    this.lessonCommentReports = (init.lessonCommentReports ?? []).map((row) => ({ ...row }));
    this.lessonCommentFollows = (init.lessonCommentFollows ?? []).map((row) => ({ ...row }));
    this.lessonCommentReads = (init.lessonCommentReads ?? []).map((row) => ({ ...row }));
    this.courseInstructors = (init.courseInstructors ?? []).map((row) => ({ ...row }));
    this.chatLinkPreviews = (init.chatLinkPreviews ?? []).map((row) => ({ ...row }));
    this.chatHiddenUnfurls = (init.chatHiddenUnfurls ?? []).map((row) => ({ ...row }));
    this.chatPreviewBlocks = (init.chatPreviewBlocks ?? []).map((row) => ({ ...row }));
    this.chatDrafts = (init.chatDrafts ?? []).map((row) => ({ ...row }));
    this.adminNotes = (init.adminNotes ?? []).map((row) => ({ ...row }));
    this.segments = (init.segments ?? []).map((row) => ({ ...row }));
    this.segmentMembers = (init.segmentMembers ?? []).map((row) => ({ ...row }));
    this.featureFlags = (init.featureFlags ?? []).map((row) => ({ ...row }));
    this.featureFlagSegments = (init.featureFlagSegments ?? []).map((row) => ({ ...row }));
    this.userFeaturePreviews = (init.userFeaturePreviews ?? []).map((row) => ({ ...row }));
    this.slackIdentities = (init.slackIdentities ?? []).map((row) => ({ ...row }));
    this.slackSignInTokens = (init.slackSignInTokens ?? []).map((row) => ({ ...row }));
    this.authUsers = (init.authUsers ?? []).map((row) => ({ ...row, appMetadata: { ...row.appMetadata } }));
    this.analyticsEvents = (init.analyticsEvents ?? []).map((row) => ({ ...row }));
    this.landingPages = (init.landingPages ?? []).map((row) => ({ ...row }));
    this.landingPageVersions = (init.landingPageVersions ?? []).map((row) => ({ ...row }));
    this.landingSiteTemplates = (init.landingSiteTemplates ?? []).map((row) => ({ ...row }));
    this.landingSiteTemplateVersions = (init.landingSiteTemplateVersions ?? []).map((row) => ({ ...row }));
    this.writerProfiles = (init.writerProfiles ?? []).map((row) => ({ ...row }));
    this.writerProfileHandles = (init.writerProfileHandles ?? []).map((row) => ({ ...row }));
    this.memberMilestones = (init.memberMilestones ?? []).map((row) => ({ ...row }));
    this.memberMilestoneSnoozes = (init.memberMilestoneSnoozes ?? []).map((row) => ({ ...row }));
    this.memberBookPhotos = (init.memberBookPhotos ?? []).map((row) => ({ ...row }));
    this.calendarWatchChannels = (init.calendarWatchChannels ?? []).map((row) => ({ ...row }));
    this.eventPhotos = (init.eventPhotos ?? []).map((row) => ({ ...row }));
    this.eventAttendees = (init.eventAttendees ?? []).map((row) => ({ ...row }));
  }
}
