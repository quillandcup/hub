import { SessionReplay } from "@/components/SessionReplay";
import type { Metadata } from "next";
import { Playfair_Display } from "next/font/google";
import { headers } from "next/headers";
import Script from "next/script";
import "./globals.css";
import { ThemeProvider } from "./providers/ThemeProvider";
import { Analytics } from "@vercel/analytics/react";
import { SpeedInsights } from "@vercel/speed-insights/next";
import { GoogleAnalytics } from "@next/third-parties/google";
import { EnvironmentIndicator } from "@/components/EnvironmentIndicator";
import { AnimationsController } from "@/components/AnimationsController";
import { ConsentBanner } from "@/components/ConsentBanner";
import { AnalyticsIdentity } from "@/components/AnalyticsIdentity";
import { AnalyticsEvents } from "@/components/AnalyticsEvents";
import PageViewTracker from "@/components/PageViewTracker";
import { getCurrentUser } from "@/lib/auth";
import { isAnalyticsOptedOut } from "@/lib/analytics/opt-out";
import { initialUserIdCommand } from "@/lib/analytics-identity";
import { analyticsUserId } from "@/lib/analytics-user";
import { NONCE_HEADER } from "@/lib/csp";
import { countryNeedsConsent } from "@/lib/gdpr-countries";
import { eventsNeedConsent as eventsNeedConsentFor } from "@/lib/analytics/consent";
import { DEFAULT_TITLE, TITLE_TEMPLATE } from "@/lib/page-title";
import appConfig from "@/config/app";
import { APP_URL, SITE_URL } from "@/lib/config";
import { isRootHost } from "@/lib/root-routing";
import { siteShareMetadata } from "@/lib/link-previews/site";

// Brand display serif for headings and the wordmark (tailwind `font-display`).
const displayFont = Playfair_Display({
  subsets: ["latin"],
  variable: "--font-display",
  display: "swap",
  // Headings only: preloaded on every page it is "unused" within seconds of load (Chrome warns, again on each refetch). It still loads when a heading uses it.
  preload: false,
});

/**
 * The head every page starts from. `metadataBase` resolves the relative og:image URL (src/app/opengraph-image.jpg) to an absolute
 * one for link unfurls, and it is the host the page was asked for: the public site's root host (the homepage, writer profiles,
 * landing pages) uses `siteUrl`, everything else the app's own `appUrl`, so a link unfurl never points at the other host.
 */
export async function generateMetadata(): Promise<Metadata> {
  return {
    metadataBase: new URL(isRootHost((await headers()).get("host")) ? SITE_URL : APP_URL),
    title: {
      default: DEFAULT_TITLE,
      template: TITLE_TEMPLATE,
    },
    // The description, Open Graph type and Twitter card every page shares unless it sets its own (the Demo gallery starts from the same object).
    ...siteShareMetadata(),
    icons: {
      icon: '/icon.png',
      apple: '/billiebot.png',
    },
    // Lets the Hub open full-screen from the home screen, which iOS requires for web push.
    appleWebApp: { capable: true, title: appConfig.appName },
  };
}

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const gaId = process.env.NEXT_PUBLIC_GA_ID;

  // Vercel's edge geolocation header -- see src/lib/gdpr-countries.ts. Missing
  // (e.g. local dev, non-Vercel hosting) is treated as "needs consent" to
  // fail closed rather than silently track visitors we can't place.
  const headersList = await headers();
  // The per-request script nonce the proxy made (src/lib/csp.ts): our own inline scripts and styles carry it.
  const nonce = headersList.get(NONCE_HEADER) ?? undefined;
  const needsConsent = countryNeedsConsent(headersList.get("x-vercel-ip-country"));

  // Signed-in visitors are identified to GA by their auth user ID (see
  // src/lib/analytics-identity.ts).
  const user = await getCurrentUser();
  // "Leave me out of statistics" (the switch on /privacy): no usage events, and Google Analytics denied.
  const optedOut = user ? await isAnalyticsOptedOut(user.id) : false;
  const gaUserId = optedOut ? null : await analyticsUserId(gaId);

  // Usage events (src/lib/analytics) are for signed-in members and follow the same consent rule as GA.
  // Outside production there is no banner to ask with, so they are on for development.
  const signedIn = user !== null;
  const eventsNeedConsent = eventsNeedConsentFor(headersList.get("x-vercel-ip-country"));

  return (
    // `data-consent-required` tells client code whether this visitor's region asks for consent before anything is kept on the device (the landing pages' Exit popup reads it).
    <html lang="en" className={displayFont.variable} data-consent-required={needsConsent ? "" : undefined} suppressHydrationWarning>
      <body className="antialiased">
        <ThemeProvider
          attribute="class"
          defaultTheme="system"
          enableSystem
          disableTransitionOnChange
          nonce={nonce}
        >
          <EnvironmentIndicator />
          <AnimationsController />
          {children}
        </ThemeProvider>
        <SessionReplay needsConsent={eventsNeedConsent} optedOut={optedOut} />
        {signedIn && <AnalyticsEvents needsConsent={eventsNeedConsent} optedOut={optedOut} />}
        {/* Every page, public ones included (privacy, security, compliance, public profiles): the trail must not depend on which layout a page sits in. */}
        {signedIn && <PageViewTracker />}
        <Analytics />
        <SpeedInsights />
        {gaId && (
          <>
            {/*
              Google Consent Mode v2: this MUST run before gtag.js loads/configures
              (hence strategy="beforeInteractive", and placed before <GoogleAnalytics>
              which defaults to "afterInteractive"). EU/EEA/UK visitors start denied
              until they accept the banner below; everyone else starts granted.
            */}
            <Script id="ga-consent-default" strategy="beforeInteractive" nonce={nonce}>
              {`window.dataLayer = window.dataLayer || [];
function gtag(){dataLayer.push(arguments);}
gtag('consent', 'default', {
  analytics_storage: '${needsConsent || optedOut ? "denied" : "granted"}',
  ad_storage: '${needsConsent || optedOut ? "denied" : "granted"}'
});
${initialUserIdCommand(gaUserId)}`}
            </Script>
            <GoogleAnalytics gaId={gaId} nonce={nonce} />
            <AnalyticsIdentity userId={gaUserId} />
            <ConsentBanner needsConsent={needsConsent} optedOut={optedOut} />
          </>
        )}
      </body>
    </html>
  );
}
