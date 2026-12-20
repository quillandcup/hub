# 0003. Resend for all Hub email, transactional and marketing

Status: accepted
Date: 2026-12-19

## Context

Kajabi sends our receipts, newsletters and email sequences today. When we leave it, the Hub has to send:

- Transactional email: sign-in links, invites, notifications, receipts.
- Marketing email: the newsletter and broadcasts, written by non-technical staff.
- Email sequences triggered by what a person does (signed up, bought, attended).

We also want every email's events (sent, delivered, opened, clicked, bounced) in our own database, on the member's timeline next to everything else they do. That feeds engagement scoring and, later, lead scoring and a unified inbox.

Options compared in September 2026 (prices from that comparison, not checked since):

| Option | Why not, or why |
| --- | --- |
| Resend | Sends transactional and broadcast email from one account, with one webhook stream for both. Large free tier. Built by the React Email team, which fits our stack. Per-message delivery detail, including bounce reasons. |
| Mailgun | Mature, with good per-message logs, but transactional only. The newsletter would need a second tool and a second event stream. |
| Postmark | Best reputation for deliverability, but paid from the first email, and transactional only. |
| Amazon SES | Cheapest at large volume, but we would manage reputation, bounces and complaints ourselves. |
| Kit, beehiiv | Good editors for non-technical writers, but their sequences and analytics stay inside the product. beehiiv's webhooks needed its Scale plan (about $500 a year). |

## Decision

We send all Hub email through Resend: transactional, newsletter and sequences. Every email's events come in by webhook, with a nightly pull as a backstop, and land in `member_activities` (`docs/architecture/EMAIL_TIMELINE.md`). Marketing email goes from its own subdomain, so a problem with a broadcast can't hurt the reputation of sign-in and notification email (`docs/TODO.md`, "Email Routing on Separate Subdomains").

## Consequences

- One event stream for all email, in our own tables, so lead scoring and the member timeline see everything.
- We build what Kajabi and the newsletter tools give for free: unsubscribe and list management, double opt-in, suppression of bounced addresses, and the compose screen for non-technical writers (ADR 0004).
- The sequence engine is ours to choose and build (`docs/TODO.md`; the roadmap calls it the sequence runner).
- If deliverability ever becomes a real problem, Postmark is the fallback for transactional email. The sending code goes through `sendEmail` (`src/lib/email.ts`), so switching is contained.
