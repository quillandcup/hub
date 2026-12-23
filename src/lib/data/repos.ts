import { InMemoryAttendanceRepository, SupabaseAttendanceRepository, type AttendanceRepository } from "./attendance";
import type { Db } from "./db";
import { InMemoryDataset } from "./in-memory";
import { InMemoryMemberRepository, SupabaseMemberRepository, type MemberRepository } from "./members";
import { InMemoryBadgeRepository, SupabaseBadgeRepository, type BadgeRepository } from "./badges";
import { InMemoryAliasRepository, SupabaseAliasRepository, type AliasRepository } from "./aliases";
import { InMemoryPushSubscriptionRepository, SupabasePushSubscriptionRepository, type PushSubscriptionRepository } from "./push-subscriptions";
import { InMemoryNotificationLogRepository, SupabaseNotificationLogRepository, type NotificationLogRepository } from "./notification-log";
import { InMemoryReminderLogRepository, SupabaseReminderLogRepository, type ReminderLogRepository } from "./reminder-log";
import { InMemoryBroadcastRepository, SupabaseBroadcastRepository, type BroadcastRepository } from "./broadcasts";
import { InMemoryEmailLayoutRepository, SupabaseEmailLayoutRepository, type EmailLayoutRepository } from "./email-layouts";
import { InMemoryNotificationRepository, SupabaseNotificationRepository, type NotificationRepository } from "./notifications";
import { InMemoryPrickleRepository, SupabasePrickleRepository, type PrickleRepository } from "./prickles";
import { InMemoryMemberDirectoryRepository, SupabaseMemberDirectoryRepository, type MemberDirectoryRepository } from "./member-directory";
import { InMemoryChatRepository, SupabaseChatRepository, type ChatRepository } from "./chat";
import { InMemoryAdminNoteRepository, SupabaseAdminNoteRepository, type AdminNoteRepository } from "./admin-notes";
import { InMemoryChatDraftRepository, SupabaseChatDraftRepository, type ChatDraftRepository } from "./chat-drafts";
import { InMemorySlackUserRepository, SupabaseSlackUserRepository, type SlackUserRepository } from "./slack-users";
import { InMemorySlackWorkspaceRepository, SupabaseSlackWorkspaceRepository, type SlackWorkspaceRepository } from "./slack-workspace";
import { InMemorySlackMessageRepository, SupabaseSlackMessageRepository, type SlackMessageRepository } from "./slack-messages";
import { InMemoryCalendarEventRepository, SupabaseCalendarEventRepository, type CalendarEventRepository } from "./calendar-events";
import { InMemoryUnmatchedEventRepository, SupabaseUnmatchedEventRepository, type UnmatchedEventRepository } from "./unmatched-events";
import { InMemoryProfileRepository, SupabaseProfileRepository, type ProfileRepository } from "./profiles";
import { InMemoryActivityRepository, SupabaseActivityRepository, type ActivityRepository } from "./activities";
import { InMemoryEventRepository, SupabaseEventRepository, type EventRepository } from "./events";
import { InMemoryWritingRepository, SupabaseWritingRepository, type WritingRepository } from "./writing";
import { InMemoryPrickleScheduleRepository, SupabasePrickleScheduleRepository, type PrickleScheduleRepository } from "./prickle-schedules";
import { InMemoryProgramRepository, SupabaseProgramRepository, type ProgramRepository } from "./programs";
import { InMemoryKajabiEmailRepository, SupabaseKajabiEmailRepository, type KajabiEmailRepository } from "./kajabi-emails";
import { InMemoryResendEventRepository, SupabaseResendEventRepository, type ResendEventRepository } from "./resend";
import { InMemoryZoomRepository, SupabaseZoomRepository, type ZoomRepository } from "./zoom";
import { InMemoryHubSessionRepository, SupabaseHubSessionRepository, type HubSessionRepository } from "./hub-sessions";
import { InMemoryMediaRepository, SupabaseMediaRepository, type MediaRepository } from "./media";
import { InMemoryKajabiCourseRepository, SupabaseKajabiCourseRepository, type KajabiCourseRepository } from "./kajabi-courses";
import { InMemoryBillingRepository, SupabaseBillingRepository, type BillingRepository } from "./billing";
import { InMemoryBillingSettlementRepository, SupabaseBillingSettlementRepository, type BillingSettlementRepository } from "./billing-settlements";
import { InMemoryBillingAcknowledgementRepository, SupabaseBillingAcknowledgementRepository, type BillingAcknowledgementRepository } from "./billing-acknowledgements";
import { InMemoryStripeCustomerDecisionRepository, SupabaseStripeCustomerDecisionRepository, type StripeCustomerDecisionRepository } from "./stripe-customer-decisions";
import { InMemorySponsoredAccessRepository, SupabaseSponsoredAccessRepository, type SponsoredAccessRepository } from "./sponsored-access";
import { InMemoryMemberStatusRepository, SupabaseMemberStatusRepository, type MemberStatusRepository } from "./member-status-overrides";
import { InMemoryProspectRepository, SupabaseProspectRepository, type ProspectRepository } from "./prospects";
import { InMemoryBookRepository, SupabaseBookRepository, type BookRepository } from "./books";
import { InMemoryPrickleActivityRepository, SupabasePrickleActivityRepository, type PrickleActivityRepository } from "./prickle-activity";
import { InMemoryCalendarFeedRepository, SupabaseCalendarFeedRepository, type CalendarFeedRepository } from "./calendar-feed";
import { InMemoryCalendarSyncStateRepository, SupabaseCalendarSyncStateRepository, type CalendarSyncStateRepository } from "./calendar-sync-state";
import { InMemoryCourseRepository, SupabaseCourseRepository, type CourseRepository } from "./courses";
import { InMemoryCourseCommentRepository, SupabaseCourseCommentRepository, type CourseCommentRepository } from "./course-comments";
import { InMemoryCourseInstructorRepository, SupabaseCourseInstructorRepository, type CourseInstructorRepository } from "./course-instructors";
import { InMemoryQuizRepository, SupabaseQuizRepository, type QuizRepository } from "./quizzes";
import { InMemoryCourseProgressRepository, SupabaseCourseProgressRepository, type CourseProgressRepository } from "./course-progress";
import { InMemoryStaffRepository, SupabaseStaffRepository, type StaffRepository } from "./staff";
import { InMemoryMentorshipRepository, SupabaseMentorshipRepository, type MentorshipRepository } from "./mentorship";
import { InMemoryMemberProfileRepository, SupabaseMemberProfileRepository, type MemberProfileRepository } from "./member-profile";
import { InMemoryAwardRepository, SupabaseAwardRepository, type AwardRepository } from "./awards";
import { InMemoryOutreachRepository, SupabaseOutreachRepository, type OutreachRepository } from "./outreach";
import { InMemoryAdminWorkQueueRepository, SupabaseAdminWorkQueueRepository, type AdminWorkQueueRepository } from "./admin-work";
import { InMemoryWheelOfWonderRepository, SupabaseWheelOfWonderRepository, type WheelOfWonderRepository } from "./wheel-of-wonder";
import { InMemoryChatLinkPreviewRepository, SupabaseChatLinkPreviewRepository, type ChatLinkPreviewRepository } from "./chat-link-previews";
import { InMemoryChatVideoRepository, SupabaseChatVideoRepository, type ChatVideoRepository } from "./chat-videos";
import { InMemoryCareRepository, SupabaseCareRepository, type CareRepository } from "./care";
import { InMemoryCareTrackedDmRepository, SupabaseCareTrackedDmRepository, type CareTrackedDmRepository } from "./care-dms";
import { InMemoryMemberInteractionRepository, SupabaseMemberInteractionRepository, type MemberInteractionRepository } from "./member-interactions";
import { InMemoryAccessEventRepository, SupabaseAccessEventRepository, type AccessEventRepository } from "./access-events";
import { InMemorySegmentRepository, SupabaseSegmentRepository, type SegmentRepository } from "./segments";
import { InMemoryFeatureFlagRepository, SupabaseFeatureFlagRepository, type FeatureFlagRepository } from "./feature-flags";
import { InMemorySlackSignInRepository, SupabaseSlackSignInRepository, type SlackSignInRepository } from "./slack-sign-in";
import { InMemoryAnalyticsEventRepository, SupabaseAnalyticsEventRepository, type AnalyticsEventRepository } from "./analytics-events";
import { InMemoryAuthUserRepository, SupabaseAuthUserRepository, type AuthUserRepository } from "./auth-users";
import { InMemoryLandingPageRepository, SupabaseLandingPageRepository, type LandingPageRepository } from "./landing-pages";
import { InMemoryLandingVideoImportRepository, SupabaseLandingVideoImportRepository, type LandingVideoImportRepository } from "./landing-video-imports";
import { InMemoryLandingSiteTemplateRepository, SupabaseLandingSiteTemplateRepository, type LandingSiteTemplateRepository } from "./landing-site-template";
import { InMemoryMilestoneRepository, SupabaseMilestoneRepository, type MilestoneRepository } from "./milestones";
import { InMemoryWriterProfileRepository, SupabaseWriterProfileRepository, type WriterProfileRepository } from "./writer-profiles";
import { InMemoryRateLimitRepository, SupabaseRateLimitRepository, type RateLimitRepository } from "./rate-limit";

/**
 * Every repository, one per aggregate. Pages, actions and routes depend on these interfaces, not on
 * Supabase, so tests pass in-memory twins (`createInMemoryRepos`) and only the repositories' own
 * tests need a database. New aggregates are added here.
 */
export interface Repos {
  attendance: AttendanceRepository;
  prickles: PrickleRepository;
  members: MemberRepository;
  notifications: NotificationRepository;
  badges: BadgeRepository;
  pushSubscriptions: PushSubscriptionRepository;
  reminderLog: ReminderLogRepository;
  notificationLog: NotificationLogRepository;
  /** Marketing emails staff write and send, and the former members they start from. */
  broadcasts: BroadcastRepository;
  /** The email layouts staff saved to start marketing emails from. */
  emailLayouts: EmailLayoutRepository;
  aliases: AliasRepository;
  writing: WritingRepository;
  events: EventRepository;
  hubSessions: HubSessionRepository;
  prickleSchedules: PrickleScheduleRepository;
  activities: ActivityRepository;
  directory: MemberDirectoryRepository;
  profiles: ProfileRepository;
  calendarEvents: CalendarEventRepository;
  slackUsers: SlackUserRepository;
  slackWorkspace: SlackWorkspaceRepository;
  slackMessages: SlackMessageRepository;
  unmatchedEvents: UnmatchedEventRepository;
  media: MediaRepository;
  zoom: ZoomRepository;
  resendEvents: ResendEventRepository;
  kajabiEmails: KajabiEmailRepository;
  programs: ProgramRepository;
  chat: ChatRepository;
  chatDrafts: ChatDraftRepository;
  chatVideos: ChatVideoRepository;
  quizzes: QuizRepository;
  care: CareRepository;
  careDms: CareTrackedDmRepository;
  memberInteractions: MemberInteractionRepository;
  chatLinkPreviews: ChatLinkPreviewRepository;
  adminNotes: AdminNoteRepository;
  kajabiCourses: KajabiCourseRepository;
  billing: BillingRepository;
  billingAcknowledgements: BillingAcknowledgementRepository;
  billingSettlements: BillingSettlementRepository;
  stripeCustomerDecisions: StripeCustomerDecisionRepository;
  sponsoredAccess: SponsoredAccessRepository;
  memberStatus: MemberStatusRepository;
  books: BookRepository;
  prickleActivity: PrickleActivityRepository;
  calendarFeed: CalendarFeedRepository;
  calendarSyncState: CalendarSyncStateRepository;
  prospects: ProspectRepository;
  courses: CourseRepository;
  courseProgress: CourseProgressRepository;
  courseComments: CourseCommentRepository;
  courseInstructors: CourseInstructorRepository;
  staff: StaffRepository;
  mentorship: MentorshipRepository;
  memberProfile: MemberProfileRepository;
  awards: AwardRepository;
  outreach: OutreachRepository;
  adminWork: AdminWorkQueueRepository;
  wheelOfWonder: WheelOfWonderRepository;
  accessEvents: AccessEventRepository;
  segments: SegmentRepository;
  featureFlags: FeatureFlagRepository;
  slackSignIn: SlackSignInRepository;
  analyticsEvents: AnalyticsEventRepository;
  rateLimit: RateLimitRepository;
  landingPages: LandingPageRepository;
  landingVideoImports: LandingVideoImportRepository;
  landingSiteTemplate: LandingSiteTemplateRepository;
  writerProfiles: WriterProfileRepository;
  milestones: MilestoneRepository;
  /** Supabase Auth accounts. Service role only: the admin API refuses a user client. */
  authUsers: AuthUserRepository;
}

/** Repositories over one client. Which privilege they run with is the client's: user-scoped (RLS) or service role. */
export function createRepos(db: Db): Repos {
  return {
    attendance: new SupabaseAttendanceRepository(db),
    prickles: new SupabasePrickleRepository(db),
    members: new SupabaseMemberRepository(db),
    notifications: new SupabaseNotificationRepository(db),
    badges: new SupabaseBadgeRepository(db),
    pushSubscriptions: new SupabasePushSubscriptionRepository(db),
    reminderLog: new SupabaseReminderLogRepository(db),
    notificationLog: new SupabaseNotificationLogRepository(db),
    broadcasts: new SupabaseBroadcastRepository(db),
    emailLayouts: new SupabaseEmailLayoutRepository(db),
    aliases: new SupabaseAliasRepository(db),
    writing: new SupabaseWritingRepository(db),
    events: new SupabaseEventRepository(db),
    hubSessions: new SupabaseHubSessionRepository(db),
    prickleSchedules: new SupabasePrickleScheduleRepository(db),
    activities: new SupabaseActivityRepository(db),
    directory: new SupabaseMemberDirectoryRepository(db),
    profiles: new SupabaseProfileRepository(db),
    calendarEvents: new SupabaseCalendarEventRepository(db),
    slackUsers: new SupabaseSlackUserRepository(db),
    slackWorkspace: new SupabaseSlackWorkspaceRepository(db),
    slackMessages: new SupabaseSlackMessageRepository(db),
    unmatchedEvents: new SupabaseUnmatchedEventRepository(db),
    media: new SupabaseMediaRepository(db),
    zoom: new SupabaseZoomRepository(db),
    resendEvents: new SupabaseResendEventRepository(db),
    kajabiEmails: new SupabaseKajabiEmailRepository(db),
    programs: new SupabaseProgramRepository(db),
    chat: new SupabaseChatRepository(db),
    chatDrafts: new SupabaseChatDraftRepository(db),
    chatVideos: new SupabaseChatVideoRepository(db),
    quizzes: new SupabaseQuizRepository(db),
    care: new SupabaseCareRepository(db),
    careDms: new SupabaseCareTrackedDmRepository(db),
    memberInteractions: new SupabaseMemberInteractionRepository(db),
    chatLinkPreviews: new SupabaseChatLinkPreviewRepository(db),
    adminNotes: new SupabaseAdminNoteRepository(db),
    kajabiCourses: new SupabaseKajabiCourseRepository(db),
    billing: new SupabaseBillingRepository(db),
    billingAcknowledgements: new SupabaseBillingAcknowledgementRepository(db),
    billingSettlements: new SupabaseBillingSettlementRepository(db),
    stripeCustomerDecisions: new SupabaseStripeCustomerDecisionRepository(db),
    sponsoredAccess: new SupabaseSponsoredAccessRepository(db),
    memberStatus: new SupabaseMemberStatusRepository(db),
    books: new SupabaseBookRepository(db),
    prickleActivity: new SupabasePrickleActivityRepository(db),
    calendarFeed: new SupabaseCalendarFeedRepository(db),
    calendarSyncState: new SupabaseCalendarSyncStateRepository(db),
    prospects: new SupabaseProspectRepository(db),
    courses: new SupabaseCourseRepository(db),
    courseProgress: new SupabaseCourseProgressRepository(db),
    courseComments: new SupabaseCourseCommentRepository(db),
    courseInstructors: new SupabaseCourseInstructorRepository(db),
    staff: new SupabaseStaffRepository(db),
    mentorship: new SupabaseMentorshipRepository(db),
    memberProfile: new SupabaseMemberProfileRepository(db),
    awards: new SupabaseAwardRepository(db),
    outreach: new SupabaseOutreachRepository(db),
    adminWork: new SupabaseAdminWorkQueueRepository(db),
    wheelOfWonder: new SupabaseWheelOfWonderRepository(db),
    accessEvents: new SupabaseAccessEventRepository(db),
    segments: new SupabaseSegmentRepository(db),
    featureFlags: new SupabaseFeatureFlagRepository(db),
    slackSignIn: new SupabaseSlackSignInRepository(db),
    analyticsEvents: new SupabaseAnalyticsEventRepository(db),
    rateLimit: new SupabaseRateLimitRepository(db),
    landingPages: new SupabaseLandingPageRepository(db),
    landingVideoImports: new SupabaseLandingVideoImportRepository(db),
    landingSiteTemplate: new SupabaseLandingSiteTemplateRepository(db),
    writerProfiles: new SupabaseWriterProfileRepository(db),
    milestones: new SupabaseMilestoneRepository(db),
    authUsers: new SupabaseAuthUserRepository(db),
  };
}

/**
 * In-memory repositories over one dataset, so joins between them work. For tests, demos and seed profiles. `signedInAs` is the
 * auth user the steps that answer for the signed-in caller (Hedgie Care's hand-overs) act as; the database knows it from the session.
 */
export function createInMemoryRepos(dataset: InMemoryDataset = new InMemoryDataset(), options: { signedInAs?: string } = {}): Repos {
  return {
    attendance: new InMemoryAttendanceRepository(dataset),
    prickles: new InMemoryPrickleRepository(dataset),
    members: new InMemoryMemberRepository(dataset),
    notifications: new InMemoryNotificationRepository(dataset),
    badges: new InMemoryBadgeRepository(dataset),
    pushSubscriptions: new InMemoryPushSubscriptionRepository(dataset),
    reminderLog: new InMemoryReminderLogRepository(dataset),
    notificationLog: new InMemoryNotificationLogRepository(dataset),
    broadcasts: new InMemoryBroadcastRepository(dataset),
    emailLayouts: new InMemoryEmailLayoutRepository(dataset),
    aliases: new InMemoryAliasRepository(dataset),
    writing: new InMemoryWritingRepository(dataset),
    events: new InMemoryEventRepository(dataset),
    hubSessions: new InMemoryHubSessionRepository(dataset),
    prickleSchedules: new InMemoryPrickleScheduleRepository(dataset),
    activities: new InMemoryActivityRepository(dataset),
    directory: new InMemoryMemberDirectoryRepository(dataset),
    profiles: new InMemoryProfileRepository(dataset),
    calendarEvents: new InMemoryCalendarEventRepository(dataset),
    slackUsers: new InMemorySlackUserRepository(dataset),
    slackWorkspace: new InMemorySlackWorkspaceRepository(dataset),
    slackMessages: new InMemorySlackMessageRepository(dataset),
    unmatchedEvents: new InMemoryUnmatchedEventRepository(dataset),
    media: new InMemoryMediaRepository(dataset),
    zoom: new InMemoryZoomRepository(dataset),
    resendEvents: new InMemoryResendEventRepository(dataset),
    kajabiEmails: new InMemoryKajabiEmailRepository(dataset),
    programs: new InMemoryProgramRepository(dataset),
    chat: new InMemoryChatRepository(dataset),
    chatDrafts: new InMemoryChatDraftRepository(dataset),
    chatVideos: new InMemoryChatVideoRepository(dataset),
    quizzes: new InMemoryQuizRepository(dataset),
    care: new InMemoryCareRepository(dataset, options.signedInAs ?? null),
    careDms: new InMemoryCareTrackedDmRepository(dataset),
    memberInteractions: new InMemoryMemberInteractionRepository(dataset),
    chatLinkPreviews: new InMemoryChatLinkPreviewRepository(dataset),
    adminNotes: new InMemoryAdminNoteRepository(dataset),
    kajabiCourses: new InMemoryKajabiCourseRepository(dataset),
    billing: new InMemoryBillingRepository(dataset),
    billingAcknowledgements: new InMemoryBillingAcknowledgementRepository(dataset),
    billingSettlements: new InMemoryBillingSettlementRepository(dataset),
    stripeCustomerDecisions: new InMemoryStripeCustomerDecisionRepository(dataset),
    sponsoredAccess: new InMemorySponsoredAccessRepository(dataset),
    memberStatus: new InMemoryMemberStatusRepository(dataset),
    books: new InMemoryBookRepository(dataset),
    prickleActivity: new InMemoryPrickleActivityRepository(dataset),
    calendarFeed: new InMemoryCalendarFeedRepository(dataset),
    calendarSyncState: new InMemoryCalendarSyncStateRepository(dataset),
    prospects: new InMemoryProspectRepository(dataset),
    courses: new InMemoryCourseRepository(dataset),
    courseProgress: new InMemoryCourseProgressRepository(dataset),
    courseComments: new InMemoryCourseCommentRepository(dataset),
    courseInstructors: new InMemoryCourseInstructorRepository(dataset),
    staff: new InMemoryStaffRepository(dataset),
    mentorship: new InMemoryMentorshipRepository(dataset),
    memberProfile: new InMemoryMemberProfileRepository(dataset),
    awards: new InMemoryAwardRepository(dataset),
    outreach: new InMemoryOutreachRepository(dataset),
    adminWork: new InMemoryAdminWorkQueueRepository(dataset),
    wheelOfWonder: new InMemoryWheelOfWonderRepository(dataset),
    accessEvents: new InMemoryAccessEventRepository(dataset),
    segments: new InMemorySegmentRepository(dataset),
    featureFlags: new InMemoryFeatureFlagRepository(dataset),
    slackSignIn: new InMemorySlackSignInRepository(dataset),
    analyticsEvents: new InMemoryAnalyticsEventRepository(dataset),
    rateLimit: new InMemoryRateLimitRepository(dataset),
    landingPages: new InMemoryLandingPageRepository(dataset),
    landingVideoImports: new InMemoryLandingVideoImportRepository(dataset),
    landingSiteTemplate: new InMemoryLandingSiteTemplateRepository(dataset),
    writerProfiles: new InMemoryWriterProfileRepository(dataset),
    milestones: new InMemoryMilestoneRepository(dataset),
    authUsers: new InMemoryAuthUserRepository(dataset),
  };
}
