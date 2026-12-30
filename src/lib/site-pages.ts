import type { FeatureKey } from "@/lib/features";
import { mayOpenAdminPath } from "@/lib/admin-paths";
import { can, staffRolesIn, type Permission, type RoleInput } from "@/lib/permissions";
import { SETTINGS_TAB_IDS, SETTINGS_TAB_LABELS, SETTINGS_TITLE } from "@/app/(member)/settings/tabs";
import { MY_PRICKLES_TAB_IDS, MY_PRICKLES_TAB_LABELS, MY_PRICKLES_TITLE } from "@/app/(member)/my-prickles/tabs";
import { SETTINGS_SECTIONS } from "@/app/(member)/settings/sections";
import { NOTIFICATION_KINDS } from "@/lib/notifications/registry";
import { MY_WRITING_TAB_IDS, MY_WRITING_TAB_LABELS, MY_WRITING_TITLE } from "@/app/(member)/projects/tabs";

/**
 * Every page a person can navigate to, in one place. The sidebars render the entries that have a
 * `nav` slot; universal search ("Pages") finds all of them. A page that isn't worth a sidebar link
 * (a data-hygiene tool reached from the health check, a settings tab) simply has no `nav`.
 * tests/lib/site-pages.test.ts fails when a static page route is missing here, so adding a page
 * means deciding it: list it, or exclude it there with a reason. Tab pages come from the tab
 * modules next to each tabbed page (`tabs.ts`), so a new tab shows up by itself.
 */
export interface SitePage {
  title: string;
  href: string;
  audience: "member" | "admin";
  /** Where it lives, shown under the title in search; for a sidebar page, its sidebar group. */
  section: string;
  /** Present when the sidebar links to it. */
  nav?: {
    icon: string;
    /** Path prefixes besides `href` that keep it highlighted (a prickle's page keeps My Prickles lit). */
    activeFor?: string[];
  };
  /** Extra words that find it in search ("logout" finds Account). */
  keywords?: string[];
  /** A members-only page made in the page builder (Admin, Pages): it lives in the database and is served at its bare address, so there is no route of its own to find. */
  builtPage?: boolean;
  /** A page of the member app that only admins get (Settings → Previews). */
  staffOnly?: boolean;
  /** Only shown (sidebar and search) when this feature is on for the viewer. */
  feature?: FeatureKey;
  /** The permission to see an admin page's link when that differs from what opening it needs (the Dashboard link, which every staff role may open but only some should be offered). */
  navPermission?: Permission;
}

export const MEMBER_NAV_GROUPS = ["Home", "My Burrow", "Community", "Explore"] as const;
export const ADMIN_NAV_GROUPS: { name: string; /** Rarely-used maintenance tooling, folded by default. */ collapsible?: boolean }[] = [
  { name: "Overview" },
  { name: "Member Programs" },
  { name: "Sales & Marketing" },
  { name: "Education" },
  { name: "Accountability" },
  { name: "Community" },
  { name: "Analytics", collapsible: true },
  { name: "System", collapsible: true },
  { name: "Developer", collapsible: true },
];

/** Every tab of a tabbed page; the first lives at the base path, shared with the page's sidebar entry (if any). */
function tabPages<Id extends string>(
  base: string,
  section: string,
  ids: readonly Id[],
  labels: Record<Id, string>,
  opts: { keywords?: Partial<Record<Id, string[]>> } = {}
): SitePage[] {
  return ids.map((id, i) => ({
    title: labels[id],
    href: i === 0 ? base : `${base}/${id}`,
    audience: "member" as const,
    section,
    keywords: opts.keywords?.[id],
    ...(id === "hosting" ? { feature: "hosting" as const } : {}),
    ...(base === "/projects" && id === "journey" ? { feature: "writing_journey" as const } : {}),
  }));
}

/** A part of a settings tab (a heading or field), linking to its anchor: the sections list plus a row per notification kind. */
function settingsSections(): SitePage[] {
  const tabHref = (tab: (typeof SETTINGS_TAB_IDS)[number]) => (tab === SETTINGS_TAB_IDS[0] ? "/settings" : `/settings/${tab}`);
  const section = (tab: (typeof SETTINGS_TAB_IDS)[number]) => `${SETTINGS_TITLE} · ${SETTINGS_TAB_LABELS[tab]}`;
  return [
    ...SETTINGS_SECTIONS.map((s) => ({ title: s.title, href: `${tabHref(s.tab)}#${s.id}`, audience: "member" as const, section: section(s.tab), keywords: s.keywords, ...(s.tab === "hosting" ? { feature: "hosting" as const } : s.feature ? { feature: s.feature } : {}) })),
    ...NOTIFICATION_KINDS.map((k) => ({
      title: k.label,
      href: `${tabHref("notifications")}#notification-${k.id}`,
      audience: ("staffOnly" in k ? "admin" : "member") as "admin" | "member",
      section: section("notifications"),
      keywords: [k.category, "notification", "reminder"],
      ...("feature" in k ? { feature: k.feature } : {}),
    })),
  ];
}

const member = (page: Omit<SitePage, "audience">): SitePage => ({ ...page, audience: "member" });
const admin = (page: Omit<SitePage, "audience">): SitePage => ({ ...page, audience: "admin" });

export const SITE_PAGES: SitePage[] = [
  // Member sidebar
  member({ title: "Dashboard", href: "/dashboard", section: "Home", nav: { icon: "🏠" }, keywords: ["home"] }),
  member({ title: "Writing", href: "/projects", section: "My Burrow", nav: { icon: "📝", activeFor: ["/projects/"] }, keywords: ["my writing", "wip"] }),
  member({ title: "Prickles", href: "/my-prickles", section: "My Burrow", nav: { icon: "🦔", activeFor: ["/prickles/"] }, keywords: ["my prickles", "sessions"] }),
  member({ title: "Courses", href: "/courses", section: "My Burrow", nav: { icon: "🎓", activeFor: ["/courses/"] }, keywords: ["ready writer", "lessons", "learn", "video"] }),
  member({ title: "Streaks", href: "/streaks", section: "My Burrow", nav: { icon: "🔥" } }),
  member({ title: "Members", href: "/members", section: "Explore", nav: { icon: "👥" }, keywords: ["directory", "people"] }),
  member({ title: "Big Sisters", href: "/big-sisters", section: "Community", nav: { icon: "👭" }, keywords: ["mentor", "mentorship", "new member", "buddy"], feature: "big_sisters" }),
  member({ title: "Chat", href: "/chat", section: "Community", nav: { icon: "💬" }, keywords: ["messages", "slack", "dm"] }),
  member({ title: "Wheel of Wonder", href: "/wheel-of-wonder", section: "Community", nav: { icon: "🎡" }, keywords: ["spin", "prompt"] }),
  member({ title: "Book Shelf", href: "/bookshelf", section: "Explore", nav: { icon: "🐚" }, keywords: ["bookshelf", "library", "books"] }),
  member({ title: "Events", href: "/events", section: "Explore", nav: { icon: "📸" }, keywords: ["retreat", "meetup"] }),
  // A members-only page made in the page builder (Admin, Pages), at its bare address; the short title is for the narrow sidebar, the page's own heading says "Verified Service Providers".
  member({ title: "Service Providers", href: "/verified-service-providers", section: "Explore", builtPage: true, nav: { icon: "🤝" }, keywords: ["verified", "vsp", "editor", "coach", "cover", "designer", "hire", "services", "discount", "recommended"] }),
  member({ title: "Past events", href: "/events/past", section: "Explore", keywords: ["retreat", "history", "archive", "past"] }),

  // Member pages the sidebar doesn't link (Hedgie Help is the question mark in the top bar)
  member({ title: "Notifications", href: "/notifications", section: "Inbox", keywords: ["inbox", "bell", "alerts"] }),
  member({ title: "Hedgie Help", href: "/help", section: "Help", keywords: ["how to", "guide", "support", "docs"] }),
  member({ title: "What's new", href: "/changelog", section: "Help", keywords: ["changelog", "updates", "release notes", "new features", "fixes"] }),
  member({ title: "Privacy", href: "/privacy", section: "Help", keywords: ["data", "policy", "who can see"] }),
  member({ title: "Compliance", href: "/compliance", section: "Help", keywords: ["gdpr", "pci", "wcag", "accessibility", "standards", "certification"] }),
  member({ title: "Security", href: "/security", section: "Help", keywords: ["safe", "sign in", "encryption", "protect", "report a problem"] }),
  member({ title: "Terms & Conditions", href: "/terms", section: "Help", keywords: ["terms", "conditions", "legal", "fees", "refund", "cancel", "billing", "license"] }),
  member({ title: "Code of Conduct", href: "/code-of-conduct", section: "Help", keywords: ["rules", "community", "conduct", "behavior", "ban", "self-promotion"] }),

  // Tabs
  ...tabPages("/projects", MY_WRITING_TITLE, MY_WRITING_TAB_IDS, MY_WRITING_TAB_LABELS, {
    keywords: { books: ["publish", "published"], awards: ["wins", "prizes"] },
  }),
  // Milestones are with each project (docs/product/FINISHERS.md): the summary line and the "Other works" section on the Projects tab.
  member({ title: "Your milestones", href: "/projects#your-milestones", section: `${MY_WRITING_TITLE} · ${MY_WRITING_TAB_LABELS.projects}`, keywords: ["finisher", "author", "the end", "writing milestones", "publish ready", "consent", "share my story", "confirm"] }),
  member({ title: "Other works", href: "/projects#other-works", section: `${MY_WRITING_TITLE} · ${MY_WRITING_TAB_LABELS.projects}`, keywords: ["milestones", "a work that is not listed here", "add a work", "the end", "books without a project"] }),
  ...tabPages("/my-prickles", MY_PRICKLES_TITLE, MY_PRICKLES_TAB_IDS, MY_PRICKLES_TAB_LABELS, {
    keywords: { all: ["calendar", "schedule"], find: ["picker", "join", "sign up"], commitments: ["recurring", "weekly", "slot"], hosting: ["host"], history: ["attended", "past"] },
  }),
  ...tabPages("/settings", SETTINGS_TITLE, SETTINGS_TAB_IDS, SETTINGS_TAB_LABELS, {
    keywords: {
      account: ["email", "sessions", "devices", "sign out", "logout", "slack connect", "slack"],
      profile: ["public profile", "bio", "about me", "ask me about", "topics", "interests", "social", "links", "instagram", "facebook", "twitter", "x"],
      identity: ["real name", "name", "pen name", "pen names", "alias", "aliases", "zoom name", "slack name", "birthday", "email", "email alias", "other email addresses"],
      preferences: ["theme", "dark mode", "light mode", "appearance", "timezone", "time zone"],
      notifications: ["email", "push", "browser notifications", "slack", "devices", "reminders", "opt out", "unsubscribe"],
      hosting: ["host", "prickle vibe", "vibe"],
      previews: ["beta", "labs", "experiments", "feature flags"],
    },
  }).map((page) => (page.href === "/settings/previews" ? { ...page, staffOnly: true } : page)),
  ...settingsSections(),

  // Admin sidebar
  admin({ title: "Dashboard", href: "/admin", section: "Overview", nav: { icon: "📊" }, navPermission: "dashboard.read" }),
  admin({ title: "Calendar View", href: "/admin/calendar", section: "Overview", nav: { icon: "📅" } }),
  admin({ title: "Work Queue", href: "/admin/work-queue", section: "Overview", nav: { icon: "✅" } }),
  admin({ title: "All Members", href: "/admin/members", section: "Community", nav: { icon: "👥" }, keywords: ["people"] }),
  admin({ title: "Outreach", href: "/admin/outreach", section: "Sales & Marketing", nav: { icon: "🎯" }, keywords: ["queue", "touches"] }),
  admin({ title: "Email", href: "/admin/email", section: "Sales & Marketing", nav: { icon: "✉️" }, keywords: ["broadcast", "newsletter", "win-back", "campaign", "send", "marketing", "former members"] }),
  admin({ title: "Prospects", href: "/admin/outreach/prospects", section: "Sales & Marketing", keywords: ["instagram", "find", "leads", "discover", "bot"] }),
  admin({ title: "Big Sisters", href: "/admin/mentorship", section: "Member Programs", nav: { icon: "👭" }, keywords: ["mentor", "mentorship", "trial", "onboarding", "conversion"], feature: "big_sisters" }),
  admin({ title: "Big Sister Volunteers", href: "/admin/mentorship/volunteers", section: "Member Programs", keywords: ["mentor", "available", "pool", "opt in"], feature: "big_sisters" }),
  admin({ title: "Big Sister Effectiveness", href: "/admin/mentorship/big-sisters", section: "Member Programs", keywords: ["mentor", "conversion", "trial", "trend", "quarter"], feature: "big_sisters" }),
  admin({ title: "Hedgieversaries", href: "/admin/hedgieversaries", section: "Member Programs", nav: { icon: "🎂" }, keywords: ["anniversary", "birthday"] }),
  admin({ title: "Hedgie Care", href: "/admin/care", section: "Member Programs", nav: { icon: "💌" }, keywords: ["reach out", "check in", "introduction", "welcome", "follow up", "dm", "engagement", "care plan"] }),
  admin({ title: "Hedgie Care: earlier", href: "/admin/care/earlier", section: "Member Programs", keywords: ["closed", "lapsed", "past engagements", "past care plans", "reach out"] }),
  admin({ title: "At-Risk Members", href: "/admin/at-risk", section: "Member Programs", nav: { icon: "⚠️" }, keywords: ["churn", "lapsing"] }),
  admin({ title: "Courses", href: "/admin/courses", section: "Education", nav: { icon: "📚", activeFor: ["/admin/courses/"] }, keywords: ["lessons", "kajabi", "ready writer", "publish", "launch"] }),
  admin({ title: "Kajabi Offers", href: "/admin/offers", section: "Sales & Marketing", nav: { icon: "🏷️" }, keywords: ["offers", "mapping", "migrate", "kajabi", "products", "tickets"] }),
  admin({ title: "Programs", href: "/admin/programs", section: "Education", nav: { icon: "🎓" }, keywords: ["cohorts"] }),
  admin({ title: "Network", href: "/admin/members/network", section: "Community", nav: { icon: "🕸️" }, keywords: ["graph"] }),
  admin({ title: "Badges", href: "/admin/badges", section: "Community", nav: { icon: "🏅" } }),
  admin({ title: "Hosts", href: "/admin/hosts", section: "Accountability", nav: { icon: "🎙️" } }),
  admin({ title: "Events", href: "/admin/events", section: "Community", nav: { icon: "📸" } }),
  admin({ title: "Pages", href: "/admin/pages", section: "Sales & Marketing", nav: { icon: "📄", activeFor: ["/admin/pages/"] }, keywords: ["landing", "page builder", "website", "opt-in", "funnel"] }),
  admin({ title: "Media", href: "/admin/media", section: "Community", nav: { icon: "🖼️" }, keywords: ["images", "photos", "covers", "library", "upload"] }),
  admin({ title: "Community Stats", href: "/admin/stats", section: "Analytics", nav: { icon: "✨" } }),
  admin({ title: "Prickle Insights", href: "/admin/insights/prickles", section: "Accountability", nav: { icon: "✍️" } }),
  admin({ title: "Slack Engagement", href: "/admin/insights/slack-engagement", section: "Analytics", nav: { icon: "💬" } }),
  admin({ title: "Breaks & Returns", href: "/admin/insights/breaks", section: "Analytics", nav: { icon: "🔄" }, keywords: ["resubscriptions", "cancellations", "hiatus", "came back", "returns"] }),
  admin({ title: "Breaks & Returns: hiatuses", href: "/admin/insights/breaks/hiatuses", section: "Analytics", keywords: ["hiatus", "on hiatus", "came back from hiatus"] }),
  admin({ title: "Revenue & Churn", href: "/admin/insights/revenue", section: "Analytics", nav: { icon: "💵" }, keywords: ["mrr", "churn", "stripe", "paying members", "hiatus", "cancellations", "recurring revenue"] }),
  admin({ title: "Wheel of Wonder", href: "/admin/wheel-of-wonder", section: "Analytics", nav: { icon: "🎡" } }),
  admin({ title: "Feature Usage", href: "/admin/analytics", section: "Analytics", nav: { icon: "📈" }, keywords: ["events", "funnel", "clicks"] }),
  admin({ title: "Explore Usage", href: "/admin/analytics/explore", section: "Analytics", keywords: ["funnel builder", "breakdown", "events"] }),
  admin({ title: "Import Data", href: "/admin/data/import", section: "Developer", nav: { icon: "📥" }, keywords: ["sync", "kajabi", "zoom"] }),
  admin({ title: "Health Check", href: "/admin/hygiene", section: "System", nav: { icon: "🏥" }, keywords: ["hygiene", "data quality"] }),
  admin({ title: "Users", href: "/admin/users", section: "System", nav: { icon: "🔑" }, keywords: ["invite", "roles"] }),
  admin({ title: "Roles", href: "/admin/roles", section: "System", nav: { icon: "🗝️" }, keywords: ["permissions", "who can", "access", "assistant", "community manager", "conversion specialist"] }),
  admin({ title: "Activity Log", href: "/admin/activity", section: "System", nav: { icon: "📜" }, keywords: ["audit"] }),
  admin({ title: "Finishers", href: "/admin/finishers", section: "Community", nav: { icon: "🏁" }, keywords: ["milestones", "the end", "writer titles", "backfill", "published books"] }),
  admin({ title: "Security", href: "/admin/security", section: "System", nav: { icon: "🛡️" }, keywords: ["rls", "secrets", "webhooks", "open items", "compliance", "privacy"] }),
  admin({ title: "Privacy", href: "/admin/privacy", section: "System", nav: { icon: "🔏" }, keywords: ["retention", "consent", "chat privacy", "break-glass", "who can see", "open items", "gdpr"] }),
  admin({ title: "Compliance", href: "/admin/compliance", section: "System", nav: { icon: "📋" }, keywords: ["gdpr", "pci", "wcag", "accessibility", "standards", "certification", "open items", "privacy law"] }),
  admin({ title: "Slack Channels", href: "/admin/data/slack-channels", section: "System", nav: { icon: "🔒" }, keywords: ["restricted", "privacy"] }),
  admin({ title: "Prickle Types", href: "/admin/data/prickle-types", section: "System", nav: { icon: "🏷️" } }),
  admin({ title: "Prickle Zoom Link", href: "/admin/prickle-join", section: "Accountability", nav: { icon: "🔗" }, keywords: ["zoom", "passcode", "password", "join link", "room"] }),
  admin({ title: "Previews", href: "/admin/previews", section: "Developer", nav: { icon: "🧩" }, keywords: ["segments", "feature flags", "rollout"] }),
  admin({ title: "Demo gallery", href: "/admin/gallery", section: "Developer", nav: { icon: "🖼️" }, keywords: ["penned", "screens", "states", "personas", "fixtures", "dark mode", "phone", "tablet", "review"] }),
  admin({ title: "Feedback", href: "/admin/feedback", section: "Developer", nav: { icon: "💬" } }),
  admin({ title: "Changelog", href: "/admin/changelog", section: "Developer", nav: { icon: "📝" }, keywords: ["what's new", "release notes", "engineering", "updates"] }),
  admin({ title: "Test Notifications", href: "/admin/notifications", section: "Developer", nav: { icon: "🔔" }, keywords: ["send test", "slack", "email", "push", "in-app", "reminders"] }),

  // Admin pages reached by drilling in (mostly from the health check), not from the sidebar
  admin({ title: "Unmatched Calendar Events", href: "/admin/hygiene/unmatched-events", section: "System" }),
  admin({ title: "Prickles Missing Hosts", href: "/admin/data-health/missing-hosts", section: "System" }),
  admin({ title: "Chat Gap-fills", href: "/admin/data-health/gap-fills", section: "System", keywords: ["slack", "webhook", "missed events", "catch-up"] }),
  admin({ title: "Unmatched Zoom Names", href: "/admin/hygiene/unmatched-zoom", section: "System" }),
  admin({ title: "Ambiguous Zoom Names", href: "/admin/hygiene/ambiguous-names", section: "System" }),
  admin({ title: "Zoom Meetings", href: "/admin/hygiene/zoom-meetings", section: "System", keywords: ["zoom accounts", "ignore", "keep", "personal"] }),
  admin({ title: "Unmatched Slack Users", href: "/admin/hygiene/unmatched-slack", section: "System" }),
  admin({ title: "Members Without Slack", href: "/admin/hygiene/members-without-slack", section: "System" }),
  admin({ title: "Merge & Fix", href: "/admin/hygiene/merge-fix", section: "System", keywords: ["duplicates", "merge"] }),
  admin({ title: "External Conflicts", href: "/admin/hygiene/external-conflicts", section: "System" }),
  admin({ title: "Temporary Email Addresses", href: "/admin/hygiene/temporary-emails", section: "System", keywords: ["disposable", "throwaway", "temp mail"] }),
  admin({ title: "Reconciliation", href: "/admin/hygiene/reconciliation", section: "System", keywords: ["billing", "stripe", "payments", "invoices", "hiatus", "missed payment", "subscriptions", "kajabi", "access", "mismatch", "discrepancies"] }),
  admin({ title: "Missing Member Data", href: "/admin/hygiene/missing-member-data", section: "System" }),
  admin({ title: "Unmatched Stripe Customers", href: "/admin/hygiene/unmatched-stripe", section: "System", keywords: ["stripe", "payments", "revenue", "map", "alias"] }),
  admin({ title: "Name Matching Game", href: "/admin/hygiene/name-matching", section: "System" }),
  admin({ title: "Name Aliases", href: "/admin/data/aliases", section: "System" }),
];

/** True when the page's feature (if any) is on. */
export const pageEnabled = (page: SitePage, features: readonly FeatureKey[]) => !page.feature || features.includes(page.feature);

/**
 * Whether this role sees an admin page: the same answer the proxy gives for opening it (`mayOpenAdminPath`,
 * from the page's permission in src/lib/admin-paths.ts), so the sidebar never lists a page the role is refused.
 * No role given means no filtering (the search palette filters for itself).
 */
export const pageAllowed = (page: SitePage, roles: RoleInput) => page.audience !== "admin" || roles === undefined || (page.navPermission ? can({ roles: staffRolesIn(roles) }, page.navPermission) : mayOpenAdminPath(roles, page.href));

/** The sidebar's groups for one audience, each with its visible links in registry order. */
export function navGroups(audience: "member" | "admin", features: readonly FeatureKey[], roles?: RoleInput) {
  const groups = audience === "member" ? MEMBER_NAV_GROUPS.map((name) => ({ name, collapsible: false })) : ADMIN_NAV_GROUPS.map((g) => ({ name: g.name, collapsible: !!g.collapsible }));
  return groups
    .map((g) => ({ ...g, items: SITE_PAGES.filter((p) => p.audience === audience && p.nav && p.section === g.name && pageEnabled(p, features) && pageAllowed(p, roles)) }))
    .filter((g) => g.items.length > 0);
}
