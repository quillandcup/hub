# The welcome email

> **Status:** living. **Last reviewed:** 2026-12-24. Review: yearly. Kept up to date with the code; if it is wrong, fix it.

The Hub welcomes each new member once: a warm welcome to a writing home of their own, how to sign in, and three things to try first. It is the notification kind `welcome` (`src/lib/notifications/registry.ts`), by email and in the Hub, sent by `sendWelcomes` (`src/lib/welcome-notify.ts`) through `createNotifier`. It ships in **dry run** and welcomes nobody for real until the `welcome_email` flag is widened.

## Who

A member is welcomed when all of these hold:

- Their status is `active`: never hiatus, former members or leads.
- They are not staff and not an admin.
- They have an email address.
- They first joined (`first_joined_at`, else `joined_at`) within `welcomeWindowDays` (`config/app.ts`, 14 days). The window is what stops the first run welcoming the whole existing community. A member who comes back from hiatus is not new: their first join is old, so they are not welcomed again.
- They have not been welcomed (one `notification_log` row per member, kind `welcome`, key `welcome`), and have not turned the welcome off on every channel (that member is not claimed, so turning it on later still welcomes them).

## What happens, live

1. The member's login is made ready with `syncAuthAccess(..., { createForActive: true })` (`src/lib/auth-provisioning.ts`): an open login, created if missing, with no Supabase email. Signups are disabled, so without it the sign-in below would not work. If this fails, nothing is claimed or sent and the next run tries again.
2. The claim is taken in `notification_log`, then the message is sent. A message that reached no channel gives the claim back; one that reached at least one channel stays claimed.
3. The message tells them to enter their email address on the sign-in page (`/login`) and use the magic link emailed to them (there is no password).

It runs at the end of the nightly member reprocess (`/api/process/members`, started by `/api/reconcile/members`, which pings the `reconcile-members` cron heartbeat), after the access sync, and never fails that reprocess. Running it twice is safe. The route's response carries a `welcome` count block (no names or addresses).

## Dry run

The `welcome_email` flag (`src/lib/features.ts`) says who gets it for real. A new member has no Hub account yet, so a personal preview cannot apply: it is on for everyone when the flag is switched on globally, otherwise for members in a segment linked to the flag. For everyone else the run only logs one line per member (member id, kind, why, channels and the message text, never an email or a name), creates no login, writes no claim and sends nothing, so switching it on later starts from a clean slate. Nights in the window repeat the line; that is expected.

To go live: read the logs for a run or two, have the owner approve the copy (`welcomeMessage()`), try it on yourself with Admin → Test Notifications (`/admin/notifications`), then link a segment (a test group) to the flag, and finally switch it on globally. The owner is fine with new members getting two welcomes while Kajabi's own still goes out (2026-12-24): each points to different places to find things, so the Hub welcome does not wait for Kajabi to go. The copy was approved on the same day.

## Copy

The copy was approved by the owner on 2026-12-24. The email is laid out to skim (`src/emails/notifications/welcome.tsx`): a short welcome, three bullets (write beside someone in a prickle, commit to a project and goal under Writing, meet members), a button and a sign-off; the in-Hub text is the first paragraph only. Every feature it names is in the member navigation for everyone (`src/lib/site-pages.ts`, no flag).

## Not done yet

A staff view of who was welcomed and whose email bounced, see `docs/TODO.md`, "A welcome email from the Hub for new members, with their login".
