import { ApiCheck, AssertionBuilder, Frequency } from 'checkly/constructs'
import { ownerEmailAlert, slackAlert } from './alert-channels'
import { aliasRedirectMonitors, coursesMonitor, homepageMonitor } from './public-site-monitors'

// The public site after the root domain moved to the Hub (docs/runbooks/DOMAIN_MIGRATION.md). These are API checks,
// not URL monitors: the plan's 10 uptime monitors are all used (tests/lib/cron-heartbeats.test.ts). The alert
// channels' certificate-expiry alerts (30 days) cover these hosts too, since they alert for the API checks' hosts.
// The addresses come from config/app.ts, see public-site-monitors.ts.
const common = {
  activated: true,
  frequency: Frequency.EVERY_30M,
  locations: ['us-east-1', 'eu-central-1'] as ('us-east-1' | 'eu-central-1')[],
  alertChannels: [ownerEmailAlert, slackAlert],
}

const home = homepageMonitor()
new ApiCheck('public-site-home', {
  ...common,
  name: 'Public site homepage',
  request: {
    method: 'GET',
    url: home.url,
    assertions: [
      AssertionBuilder.statusCode().equals(200),
      AssertionBuilder.textBody().contains(home.marker),
    ],
  },
})

// The alias hosts redirect to the site URL (307, same path and query). Redirects are not followed, so the
// response checked is the alias's own. No alias hosts, no checks.
for (const alias of aliasRedirectMonitors()) {
  new ApiCheck(`public-site-alias-${alias.host.replace(/[^a-z0-9]+/gi, '-')}`, {
    ...common,
    name: `Public site alias ${alias.host} redirects`,
    request: {
      method: 'GET',
      url: alias.url,
      followRedirects: false,
      assertions: [
        AssertionBuilder.statusCode().equals(307),
        AssertionBuilder.headers('location').equals(alias.location),
      ],
    },
  })
}

// Kajabi's site: its bot protection can answer scripted clients with a 403, so the assertion is "answers and is
// not a server error", plus the certificate alert above, rather than a 200.
const courses = coursesMonitor()
new ApiCheck('public-site-courses', {
  ...common,
  name: 'Courses site (Kajabi) reachable',
  request: {
    method: 'GET',
    url: courses.url,
    assertions: [AssertionBuilder.statusCode().lessThan(500)],
  },
})
