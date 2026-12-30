// config/app.ts
//
// Organization settings that are the same in every environment (local, preview, production).
// Values that differ per environment, and all secrets, are env vars instead -- see
// config/env-vars.ts. Nothing else in the code should hardcode these.
//
// Read by src/lib/config.ts (app code), next.config.ts, config/checkly/__checks__/config.ts (Checkly), and
// scripts. SQL can't import this file: `pnpm env:sync:vault` copies the values pg_cron
// needs into Supabase Vault (SHARED_CONFIG_IN_VAULT in scripts/sync-vault-secrets.ts) -- re-run
// it after changing one of those.

/**
 * THE CUTOVER SWITCH. Whether the public site (the root domain, quillandcup.com) is served by this deployment. Same in every
 * environment, so it is config, not an env var; flipping it is a one-line PR, made on the day the root and `www` domains are
 * pointed at this Vercel project and Kajabi's custom domain is moved to its subdomain (docs/infrastructure/DEPLOYMENT.md,
 * "One deployment, three hosts", and docs/runbooks/DOMAIN_MIGRATION.md).
 *
 *   - false (until then): nothing changes for anyone. The Hub host serves everything, including the public pages (`/p/<slug>`,
 *     `/w/<handle>`, their sitemaps), and their canonical addresses, sitemaps and robots.txt name the Hub host. The root
 *     host's own behavior (the `www` alias, the redirects to Kajabi, the bare `/<slug>` address, `/p/home` going to `/`) is
 *     off, and every address below keeps the value it has today: the public site and the Kajabi site are both
 *     www.quillandcup.com, which is Kajabi's.
 *   - true: the root host is this app's public site, the Kajabi site moves to its subdomain, the Hub host sends the public
 *     pages to the root host, and their canonical addresses name it.
 *
 * Read in src/lib/config.ts (`PUBLIC_SITE_LIVE`, `publicSite`), which everything else reads (src/lib/root-routing.ts, src/proxy.ts,
 * the public pages' canonical addresses, robots.txt and the sitemaps, the layout, the login page), and in next.config.ts.
 * tests/lib/public-site-flag.test.ts lists them.
 */
export const publicSiteLive: boolean = true;

/**
 * The addresses that change with `publicSiteLive`. Before the cutover both are www.quillandcup.com (Kajabi's site: it is where the
 * public site and the Kajabi site are today). After, the Kajabi site (courses, checkout, library) is on its own subdomain and the
 * root domain is the Hub's public site.
 */
export function publicSiteConfig(live: boolean) {
  return live
    ? { kajabiCoursesUrl: "https://courses.quillandcup.com", siteUrl: "https://quillandcup.com" }
    : { kajabiCoursesUrl: "https://www.quillandcup.com", siteUrl: "https://www.quillandcup.com" };
}
const { kajabiCoursesUrl, siteUrl } = publicSiteConfig(publicSiteLive);

export const appConfig = {
  /** Whether the public site is served by this deployment (see `publicSiteLive` above). */
  publicSiteLive,

  /** The app's name as shown when installed to a home screen (the web app manifest, the iOS title). */
  appName: "Hedgie Hub",

  /**
   * The issuer on the two-step sign-in QR code: authenticator apps show it beside the account, and Authy searches
   * Google Images for a logo from it (src/components/mfa/MfaPanel.tsx). The bare domain brings up our own logo, though a
   * blurry copy (tried in Authy: "Hedgie Hub" gave LEGO, "Quill & Cup Hedgie Hub" a stock hedgehog, "Quill & Cup" a
   * small wordmark). A sharper result needs Google to rank a better copy of the logo: docs/TODO.md, "Sharper logo in
   * authenticator apps". Re-test before changing it.
   */
  mfaIssuer: "quillandcup.com",

  /**
   * The product token in the User-Agent every outbound request sends (src/lib/config.ts `OUTBOUND_USER_AGENT`,
   * docs/infrastructure/OUTBOUND_REQUESTS.md). An HTTP token: letters, digits and `-._` only, no spaces, so it is not `appName`.
   */
  userAgentProduct: "HedgieHub",

  /**
   * Canonical production URL, no trailing slash. Used for links in Slack messages, iCal event
   * UIDs (changing the host makes every calendar subscriber see duplicate events), the
   * Checkly monitors' target, and pg_cron's calls (via Vault `app_url`).
   */
  appUrl: "https://hub.quillandcup.com",

  /**
   * Organization home timezone (IANA name): org calendars, streak/day boundaries, the default
   * schedule timezone, and the fallback when a member has no preference. Stored commitment
   * slots are in this timezone, so changing it needs a data migration.
   */
  orgTimezone: "America/New_York",

  /**
   * How long after writing a staff note its author can still correct it (minutes), for typos and
   * quick rewrites. The Hub passes it to the database function that does the edit
   * (`edit_member_admin_note`), which SQL can't read from here. The timeline shows "edited".
   */
  adminNoteEditMinutes: 15,

  /**
   * When staff (admins and community managers) must sign in with a second step (a TOTP code from an authenticator app,
   * src/lib/staff-mfa.ts, docs/trust/STAFF_MFA.md). `null` = not required yet: staff without it see a banner that points them to
   * Settings, and staff who have set it up are still asked for the code. To require it for everyone, set an ISO 8601
   * instant with an offset, for example "2027-02-01T00:00:00-05:00"; from then on staff without it are sent to the
   * set-up screen instead of the admin area. Set it a week or two ahead, after every admin has enrolled. A value that
   * doesn't parse counts as off (tests/lib/staff-mfa.test.ts fails on one).
   */
  staffMfaRequiredFrom: "2026-12-23T00:00:00-05:00" as string | null,

  /**
   * Until when the "Your year, Penned is ready" bar shows across the member area (src/components/announcements/PennedBar.tsx,
   * docs/product/PENNED.md, "Announcement bar"). An ISO 8601 instant with an offset; from then on the bar is gone for everyone.
   * `null` = no bar. A value that doesn't parse counts as no bar.
   */
  pennedBarUntil: "2027-01-31T23:59:59-05:00" as string | null,

  /**
   * Hedgie Care (the community manager's reach-outs, src/lib/care.ts, docs/product/HEDGIE_CARE.md). These are starting points
   * for her to confirm, not settled numbers; change them here, never in code.
   *
   * `careEngagementDays`: how long one engagement (one reach-out period) lasts. The period ends on the org-timezone
   * calendar day this many days after it opened.
   * `careLapseGraceDays`: days after the period ends during which it waits for her to renew or close it ("Review
   * due"); after that, an engagement nobody answered for moves to "Earlier" as lapsed.
   * `careQuietDays`: days with nothing from either side before "waiting on them" becomes "gone quiet".
   * `careBeforeDays`, `careAfterFromDays`, `careAfterToDays`: the measured windows. Before is this many days before it
   * opened; after is from `careAfterFromDays` to `careAfterToDays` days after the period ended.
   * `careRetentionCheckpointDays`: the days after the period's last day at which the results say whether the member was
   * active, on hiatus or cancelled (the graded retention view). Starting points for the owner to confirm.
   */
  careEngagementDays: 30,
  careLapseGraceDays: 14,
  careQuietDays: 14,
  careBeforeDays: 28,
  careAfterFromDays: 30,
  careAfterToDays: 60,
  careRetentionCheckpointDays: [60, 90, 180],

  /** Support address shown to members (settings, /no-access, the auth email footer). */
  supportEmail: "support@quillandcup.com",

  /**
   * Sender of member notification emails (src/lib/email.ts). The domain must be verified in Resend.
   * Supabase Auth emails use the same address, declared separately in supabase/config.toml
   * (`[remotes.prod.auth.email.smtp]`), which can't read this file.
   */
  email: { fromName: "Hedgie Hub", fromAddress: "no-reply@hub.quillandcup.com" },

  /**
   * Marketing email broadcasts (docs/product/EMAIL_BROADCASTS.md). `dailySendCap` is the most emails the Hub sends in any
   * 24 hours across all broadcasts: Resend's free plan allows 100 a day, so raise it only with the plan. `sendPauseMs` is the
   * pause between two sends, under Resend's default of 2 requests a second.
   */
  broadcast: {
    dailySendCap: 100,
    sendPauseMs: 600,
    /**
     * The compatibility check (docs/product/EMAIL_BROADCASTS.md, "Compatibility check"). Gmail cuts an email off ("View entire
     * message") once its HTML passes about 102 KB (102,400 bytes), hiding the footer and the unsubscribe link, so the limits
     * stay well under it: a warning from `warnHtmlBytes`, an error (no real send) from `maxHtmlBytes`. Subject and preview text
     * lengths are the point where phones start cutting them off.
     */
    compat: { maxHtmlBytes: 90_000, warnHtmlBytes: 70_000, subjectWarnChars: 60, subjectMaxChars: 100, preheaderWarnChars: 130 },
  },

  /**
   * The Slack workspace: its URL (for links that open a channel) and the channel new members
   * introduce themselves in. The Getting started tour and its reminders look for a member's
   * top-level message there.
   */
  slack: {
    workspaceUrl: "https://quillandcup.slack.com",
    introChannel: "start-here",
    /** The bot's name and avatar colour as members see them in Slack; the Demo gallery draws them (config/slack-app-manifest.yml is where Slack gets them: a test keeps the two equal). */
    botName: "Billie Bot (Hedgie Hub)",
    botColor: "#4A154B",
    /** Production operations alerts for failed notification DMs and ambiguous member matches. */
    alertsChannelId: "C0CA91G8LGH", // #hub-alerts
    /** The same channel by name, for the Checkly Slack app (config/checkly/__checks__/alert-channels.ts), which takes names. */
    alertsChannelName: "#hub-alerts",
    /**
     * Where the weekly "What's new" digest is also posted (#announcements, open to all members): an excerpt of the
     * new changelog entries with a link to /changelog. Leave empty to post nowhere.
     */
    changelogChannelId: "C01PGFFQGQ0",
    /** Where wins are cheered (#hedgiehype, open to all members): new books and awards. */
    celebrationsChannelId: "C02L0FEFVGQ",
    /** Move one kind of celebration to its own channel (kind -> channel id); kinds not listed use celebrationsChannelId. Kinds: book, award. */
    celebrationChannelOverrides: {} as Record<string, string>,
  },

  /**
   * The first day (YYYY-MM-DD, Eastern) a changelog entry can go out in the weekly digest and the announcements post.
   * Entries dated before it (the backfilled history) are on the What's new page and the admin Changelog but are never
   * notified, so turning the digest on does not send members the past.
   */
  changelogDigestStartsOn: "2026-11-04",

  /**
   * How many days after a member first joined the welcome email (src/lib/welcome-notify.ts) can still go out. It is what keeps the
   * first run from welcoming the whole existing community: only someone who joined this recently is welcomed.
   */
  welcomeWindowDays: 14,

  /**
   * First day we have prickle attendance for (YYYY-MM-DD). A member who joined before it may have
   * attended plenty that we can't see, so reminders never call a prickle their "first".
   */
  attendanceDataStartsOn: "2026-01-01",

  /**
   * The course the Courses page offers to a member who has none: its name, and the public waitlist
   * page where members sign up for it.
   */
  featuredCourse: { title: "The Ready Writer", offerUrl: `${kajabiCoursesUrl}/waitlist` },

  /**
   * Sentry org/project slugs for the production build's source map upload, and the regional API host the org's
   * settings are read and written on (config/sentry.yml, scripts/sentry-config.ts). The org is in the EU region.
   */
  sentry: { org: "quillandcup", project: "hub", apiUrl: "https://de.sentry.io" },

  /**
   * The GitHub repository this code lives in. The OpenVEX document names the product by it (config/vex.openvex.json,
   * scripts/vex.ts), as the purl `pkg:github/<owner>/<name>`.
   */
  repository: { owner: "quillandcup", name: "hub" },

  /**
   * The daily check that the nonce-based Content-Security-Policy is not breaking browsers
   * (src/app/api/internal/csp-health, src/lib/csp-health.ts, docs/infrastructure/CSP_ALERTS.md). Measured 2026-11-20 on production over 30
   * days: no member loaded pages without running our scripts (0 of 91 active), about 13 of 91 never get the Google
   * cookie in any browser (steady), and every browser was far above the minimums below.
   * - `windowHours`, `historyDays`: the window checked, and how far back a member's own `_ga` history reaches.
   * - `strandedUsers`: alert when at least `minUsers` (or `minShare` of the active users, if more) loaded pages
   *   but never ran our scripts.
   * - `lostGoogleCookie`: members with at least `minPageViews` page views in the window and the cookie on none,
   *   though it was on some earlier page view in the history. Alert at `minUsers` of them and `minShare` of the
   *   members who had it before.
   * - `minBrowserVersions`: what nonces plus 'strict-dynamic' need ("15.4" is major.minor). `ios` applies to every
   *   browser on an iPhone or iPad, since they all run WebKit and the iOS version decides.
   */
  cspHealth: {
    windowHours: 24,
    historyDays: 30,
    strandedUsers: { minUsers: 2, minShare: 0.05 },
    lostGoogleCookie: { minPageViews: 3, minUsers: 4, minShare: 0.25 },
    minBrowserVersions: { chrome: "52", chromium: "52", edge: "79", firefox: "52", safari: "15.4", ios: "15.4" },
  },

  /**
   * OpenSSF Scorecard (.github/workflows/openssf-scorecard.yml): the lowest published score (0 to 10) before the weekly
   * run fails and posts to the alerts channel. Set a little under the score at the time, so ordinary noise does not
   * alert, and raise it in a pull request when the score improves (a ratchet). Measured 2026-11-20: 4.8, then 7.5 after the first fixes (floor raised to 7).
   */
  scorecard: { minScore: 7 },

  /**
   * Content-Security-Policy (src/lib/csp.ts, sent by next.config.ts, enforcing): the origins other than our own
   * and Supabase storage that pictures may load from. Member photos, book covers and Slack link previews can come from
   * anywhere, so the reports will name hosts missing here; Slack app pictures go through our own proxy
   * (/api/chat/unfurl-image) and need nothing listed.
   */
  /**
   * Hosts where Kajabi keeps member photos (the Kajabi CDN, going away when Kajabi is retired). `pnpm photos:adopt`
   * copies the photos found there into our own storage (src/lib/members/adopt-photos.ts). Names only, no scheme.
   */
  kajabiPhotoHosts: ["kajabi-storefronts-production.kajabi-cdn.com"],

  /**
   * The public address of the Kajabi site, where its landing pages, checkout and courses live (a subdomain of the public
   * site: the root domain is the Hub's, see `siteUrl`). A link in an imported page that is a Kajabi path
   * (`/resource_redirect/...`) is resolved against it (src/lib/landing/kajabi-import.ts), and the root host sends every
   * path the Hub doesn't serve to the same path here (src/lib/root-routing.ts). Kajabi's custom domain must be this host.
   */
  kajabiCoursesUrl,

  /** Where a member who still needs Kajabi signs in (a member on hiatus updates billing there). */
  kajabiLoginUrl: `${kajabiCoursesUrl}/login`,

  /** Where a member updates the card Kajabi bills (the Terms link to it), as a path on the Kajabi site and the full address. */
  kajabiCardsPath: "/settings/cards",
  kajabiCardsUrl: `${kajabiCoursesUrl}/settings/cards`,

  /**
   * The public site, no trailing slash: the root domain, the canonical address of public pages (the homepage today),
   * and where the footer of a writer profile links to. The same deployment answers this host and `appUrl`
   * (src/lib/root-routing.ts decides per host).
   */
  siteUrl,

  /**
   * Other hosts of the public site that redirect (307, same path and query) to `siteUrl`. The apex is canonical today, so
   * `www` redirects to it; to make `www` canonical instead, swap `siteUrl` and this list (one line each).
   */
  siteAliasHosts: ["www.quillandcup.com"],

  /**
   * Where the homepage's "Join" link goes: the free trial page on the public site. It works before the cutover (the root
   * host is still Kajabi's, which has the page) and after it (the root host sends it to Kajabi's page, see
   * src/lib/root-routing.ts) until the Hub has a page of its own at that address.
   */
  joinUrl: `${siteUrl}/free-trial`,

  /**
   * Writer profiles (src/lib/writer-profile.ts, docs/product/WRITER_PROFILES.md), at `/w/<handle>`.
   * `handleMinLength`, `handleMaxLength`: the length of a handle (letters, digits and single hyphens).
   * `handleReservationDays`: how long a handle a member gave up stays theirs alone; until then nobody else can take it, and
   * its old address redirects to the new one until someone takes it afterwards.
   * `bioMaxLength`: characters in the bio on the page.
   * `sitemapPageSize`: addresses in one sitemap file (the limit is 50,000).
   * `unpublishablePhotoHosts`: where a profile photo can come from but its address is never put on a public page, because
   * Gravatar's address carries a hash of the member's email. A Gravatar photo is published only as our own copy (`memberPhoto`).
   * `reservedHandles`: handles nobody can choose, so a page cannot pass for the community, its staff or a place in the app.
   * Compared with hyphens left out, so "quill-and-cup" is held by "quillandcup".
   */
  /**
   * A member's own profile photo (src/lib/members/photo.ts, docs/product/WRITER_PROFILES.md, "The photo").
   * `maxUploadBytes`: the largest file a member can upload (JPEG, PNG or WebP); it is re-encoded to a small WebP.
   * `gravatarHost`: the only host a Gravatar photo is ever fetched from, once, when a member chooses the globe for it.
   */
  memberPhoto: {
    maxUploadBytes: 4 * 1024 * 1024, // under the 4.5 MB request body a Vercel function accepts
    gravatarHost: "www.gravatar.com",
  },

  /**
   * What members answer in a course quiz with words or a file (src/lib/courses/quiz-files.ts, docs/product/COURSES.md, "Quizzes").
   * `maxFileBytes`: the largest file one answer takes (the bucket enforces it too; the file goes straight from the browser to storage).
   * `maxTextChars`: the longest short answer a member can write.
   * `fileExtensions`: the kinds of file an answer accepts, by extension (documents and pictures; never a program or a script).
   */
  quizAnswers: {
    maxFileBytes: 10 * 1024 * 1024,
    maxTextChars: 10_000,
    fileExtensions: ["pdf", "doc", "docx", "odt", "rtf", "txt", "md", "pages", "png", "jpg", "jpeg", "gif", "webp", "heic"],
  },

  /**
   * Photos on milestones (src/lib/milestone-photos.ts, docs/product/FINISHERS.md, "Photos"): the picture of the day a member wrote
   * THE END, of the day it was ready to publish, and of them holding their book. They live in a private bucket and are served only
   * to a viewer the milestone's level allows.
   * `maxUploadBytes`: the largest file a member can upload (JPEG, PNG or WebP); it is re-encoded to a WebP.
   * `maxEdge`: the longest side, in pixels, of the stored picture (a larger one is shrunk, a smaller one is kept).
   * `quality`: the WebP quality of the stored picture.
   * `altMaxLength`: the longest description a member can give a photo.
   * `webCacheSeconds`: how long a shared cache may keep a photo served to anyone on the web (the globe, on a page that is on). A
   * photo at any other level is never cached by a shared cache.
   */
  milestonePhoto: {
    maxUploadBytes: 4 * 1024 * 1024, // under the 4.5 MB request body a Vercel function accepts
    maxEdge: 1600,
    quality: 82,
    altMaxLength: 300,
    webCacheSeconds: 60,
  },

  /**
   * Billing reconciliation, the paused membership of a member in a program that includes it (src/lib/billing-pause-vs-program.ts,
   * docs/architecture/BILLING_RECONCILIATION.md, "A pause inside a program"). Billing should resume on the day the program ends.
   * `earlyToleranceDays`: how many days before the program ends a resume date can fall and still count as lined up.
   * `lateToleranceDays`: how many days after it can fall and still count as lined up (the membership unbilled for that long).
   */
  pauseVsProgram: { earlyToleranceDays: 0, lateToleranceDays: 3 },

  writerProfiles: {
    handleMinLength: 3,
    handleMaxLength: 30,
    handleReservationDays: 90,
    bioMaxLength: 1000,
    sitemapPageSize: 10000,
    unpublishablePhotoHosts: ["gravatar.com", "www.gravatar.com", "secure.gravatar.com"],
    reservedHandles: [
      // The community and the product.
      "quillandcup", "quill", "cup", "qandc", "hedgie", "hedgies", "hedgiehub", "hedgiecare", "billie", "billiebot", "hub",
      // People who run it, and words that sound official.
      "staff", "team", "admin", "admins", "administrator", "moderator", "mod", "mods", "owner", "owners", "founder", "founders",
      "official", "support", "help", "helpdesk", "contact", "info", "press", "security", "privacy", "legal", "abuse",
      "postmaster", "webmaster", "hello", "careers", "jobs", "sales", "billing", "payments",
      // Places in the app and on the site.
      "api", "app", "auth", "login", "logout", "signin", "signup", "register", "account", "accounts", "settings", "profile",
      "profiles", "member", "members", "writer", "writers", "author", "authors", "finisher", "finishers", "dashboard", "home",
      "about", "blog", "news", "courses", "course", "lessons", "lesson", "events", "event", "prickle", "prickles", "chat",
      "calendar", "books", "bookshelf", "projects", "goals", "awards", "badges", "compliance", "terms", "unsubscribe",
      "verify", "sitemap", "robots", "static", "assets", "public", "images", "media", "download", "downloads", "www", "mail",
      "email", "ftp", "cdn", "status", "docs", "wiki", "search", "explore", "feed", "new", "edit", "delete",
      // Words that read as nobody or as the system.
      "null", "undefined", "root", "system", "test", "demo", "example", "anonymous", "everyone", "all",
    ],
  },

  /** An offer's edit page in the Kajabi admin, for the admin Offers page; `{offerId}` is filled in. */
  kajabiAdminOfferUrl: "https://app.kajabi.com/admin/offers/{offerId}/edit",

  /**
   * The Claude API, used only by "Build with AI" on the landing page builder (src/lib/landing/ai.ts): the admin's own
   * description of a page goes in, a draft comes out. Nothing a member wrote is ever sent (docs/product/LANDING_PAGES.md).
   */
  anthropic: { apiUrl: "https://api.anthropic.com", apiVersion: "2023-06-01", landingPageModel: "claude-sonnet-5-5" },

  /**
   * Mux, for the video a landing page plays from Mux itself (a section's looping background; src/lib/landing/background-video.ts).
   * `streamUrl` is where its streams and files are served; `backgroundRendition` is the MP4 file a background clip plays, which an
   * asset has only when it was created with a "highest" static rendition and a public playback id. Members-only course video is separate and signed.
   */
  mux: { streamUrl: "https://stream.mux.com", backgroundRendition: "highest.mp4" },

  /**
   * Wistia, where Kajabi hosts the videos of its pages. The Kajabi page import (src/lib/landing/kajabi-videos.ts) reads a clip's public embed
   * data from `embedHost` and hands one of its MP4 files to Mux; a file is only ever taken from one of `deliveryHosts`. Retire with Kajabi.
   */
  wistia: { embedHost: "fast.wistia.net", deliveryHosts: ["embed-ssl.wistia.com"] },

  csp: {
    imageHosts: [
      "https://image.mux.com", // lesson video stills
      "https://www.gravatar.com", // avatars by email
      "https://secure.gravatar.com",
      "https://kajabi-storefronts-production.kajabi-cdn.com", // photos and covers imported from Kajabi
      "https://kajabi-storefronts-production.s3.amazonaws.com", // course thumbnails imported from Kajabi (seen on /courses)
      "https://avatars.slack-edge.com", // Slack profile photos
      "https://a.slack-edge.com", // one Slack user picture lives here
      "https://*.googleusercontent.com", // Google profile photos
      "https://www.google-analytics.com", // measurement beacons
      "https://*.google-analytics.com", // the EU collection host (region1.google-analytics.com); Google's CSP guide lists the wildcard for img-src
      "https://www.googletagmanager.com",
    ],
    // The next three are enforced too (src/lib/csp.ts, enforcedCsp); a host missing here shows up as a Sentry report (docs/infrastructure/CSP_ALERTS.md).
    // Supabase (https and wss) and Sentry's ingest host are added from the environment, not listed here.
    /** Where the browser may send requests (fetch, XHR, WebSocket) besides us. */
    connectHosts: [
      "https://www.google-analytics.com",
      "https://*.google-analytics.com",
      "https://*.analytics.google.com",
      "https://www.googletagmanager.com",
      "https://vitals.vercel-insights.com", // Vercel Speed Insights
      "https://stream.mux.com", // lesson video playback
      "https://*.mux.com", // the player fetches HLS manifests and chunks from CDN hosts (*.fastly.mux.com, *.edgemv.mux.com)
      "https://*.litix.io", // Mux video analytics
      // Google Analytics also sends its page_view beacon to www.google.com/g/collect (HUB-1Y). Pinned to that path: Google's
      // own guide allows all of *.google.com, which would let a script on our pages talk to any endpoint on that host.
      "https://www.google.com/g/collect",
    ],
    /** Sites that may be shown in a frame on our pages (lesson videos). */
    frameHosts: ["https://player.mux.com", "https://www.youtube-nocookie.com", "https://www.youtube.com", "https://player.vimeo.com"],
    /** Where audio and video files may load from besides us and Supabase storage. */
    mediaHosts: ["https://stream.mux.com", "https://image.mux.com"],
  },
} as const;

export default appConfig;
