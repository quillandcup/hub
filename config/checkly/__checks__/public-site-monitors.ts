// The public site's monitors as plain data, so tests can check them without Checkly (or ALERTS_EMAIL). The
// addresses all come from config/app.ts (`siteUrl`, `siteAliasHosts`, `kajabiCoursesUrl`), which changes with
// `publicSiteLive`; nothing here names a host.
import appConfig from '../../app'

export interface PublicSiteSource {
  siteUrl: string
  siteAliasHosts: readonly string[]
  kajabiCoursesUrl: string
}

export interface HomepageMonitor {
  url: string
  /** Text the Hub's homepage always carries (its canonical link), whoever edits the page. */
  marker: string
}

export interface AliasRedirectMonitor {
  /** The alias host. */
  host: string
  /** What is requested (the alias host's root). */
  url: string
  /** Where it must redirect: the site URL, same path. */
  location: string
}

export interface CoursesMonitor {
  url: string
}

const trimSlash = (url: string) => url.replace(/\/+$/, '')

export function homepageMonitor(source: PublicSiteSource = appConfig): HomepageMonitor {
  const url = trimSlash(source.siteUrl)
  // The root page's canonical link is rendered from the site URL and is not page content, so it proves the Hub
  // (not Kajabi, not an error page) answers at the address without depending on any editable text.
  return { url: `${url}/`, marker: `<link rel="canonical" href="${url}"` }
}

/** One per alias host; an empty `siteAliasHosts` gives none. */
export function aliasRedirectMonitors(source: PublicSiteSource = appConfig): AliasRedirectMonitor[] {
  const site = trimSlash(source.siteUrl)
  return source.siteAliasHosts.map((host) => ({ host, url: `https://${host}/`, location: `${site}/` }))
}

export function coursesMonitor(source: PublicSiteSource = appConfig): CoursesMonitor {
  return { url: `${trimSlash(source.kajabiCoursesUrl)}/` }
}
