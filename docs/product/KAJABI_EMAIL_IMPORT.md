# Importing Kajabi's email broadcasts

> **Status:** living. **Last reviewed:** 2026-12-22. Review: yearly. Kept up to date with the code; if it is wrong, fix it.

The emails the team sent from Kajabi are the best record of how it lays out a message, and each member's opens and clicks of them are part of their history. Kajabi's public API has no email content or recipients (`src/lib/kajabi/openapi.yaml` only filters contacts by `sent_email_broadcast_id` and the like), so this import follows the course content capture ("Step B" in `docs/product/COURSES.md`): it reads Kajabi's admin from a logged-in session and writes **Bronze**, then rebuilds **Silver** timeline rows from it. Two uses:

1. **Layouts.** `pnpm emails:layouts` prints, in aggregate, how the stored emails are built, to model the layout presets of the broadcast editor (`docs/product/EMAIL_BROADCASTS.md`, `src/components/email-editor/`).
2. **Member history.** Each member's Activity Log shows when a Kajabi broadcast was sent to them and whether they opened it, clicked a link, bounced or unsubscribed.

## Running it

```bash
pnpm emails:kajabi -- --env .env.prod --limit 5            # dry run: reads, prints counts, writes nothing
pnpm emails:kajabi -- --env .env.prod --apply              # every sent broadcast, then the timeline
pnpm emails:kajabi -- --env .env.prod --no-events --apply  # the emails only, no recipients
pnpm emails:kajabi -- --env .env.prod --project-only --apply   # rebuild the timeline from Bronze, read nothing from Kajabi
pnpm emails:layouts -- --env .env.prod                     # the layout report, terminal only
```

It opens a real Chrome window with the same saved profile as the course capture (`~/.hub-kajabi-profile`); log in to Kajabi there yourself, the script never sees a password or token. It needs `KAJABI_SITE_ID` and the Supabase URL and service role key in the env file. It **only ever makes GET requests**: it creates, edits, sends, schedules and deletes nothing in Kajabi. Output is counts only (never a subject, name or address). Re-running is safe: a broadcast or an event whose content hash has not changed is not written, and what Kajabi no longer lists is marked `deleted_at`, never removed.

The same projection is `POST /api/process/kajabi-email` (`{ "broadcast": "<id>", "dryRun": true }`, permission `data.pipeline.run`), for rebuilding the timeline once a member exists whose address matches an earlier recipient.

## What it reads

None of these is documented by Kajabi; they are what the admin itself requests. Paths only:

| What | Path | Notes |
|---|---|---|
| The sent broadcasts | `GET /api/v1/admin/email_campaigns?site_id&page&by_emailable_type=EmailBroadcast&status=sent` | 10 per page; id, internal name, `description` = "Sent <date time>". Needs the `authorization` and `x-csrf-token` headers of the page's own request, so the script copies them from the page |
| Counts | `GET /api/v1/admin/email_campaigns/stats?site_id&email_campaign_ids[]` | Sent, opened, clicked, unsubscribed; Kajabi has none for most older ones |
| Subject, preview text | `GET /admin/email_broadcasts/{id}/preview` | HTML page; the values follow the "Subject:" and "Preview Text:" labels |
| The email | `GET /admin/email_broadcasts/{id}/preview.mail` | The rendered HTML recipients get |
| Recipients | `GET /admin/email_broadcasts/{id}/report?page=N` | 25 per page, server-rendered: contact id, address, an Actions column (Opened, Clicked, Bounced, Unsubscribed) and Last Activity |
| Clicks | `GET /api/admin/email_campaigns/click_report`, `/link_report` | Per link, who clicked, when and how many times. The `page_after` cursor has only ever been seen as null, so following it is unverified |

The editor's own design JSON is not read: the editor page refuses a plain GET (403), and the rendered email carries the layout. Email **sequences** (`EmailSequence` in the same list, at `/admin/email_sequences/{id}`) are not read yet: `docs/TODO.md`, "Kajabi email import: what is left".

## Bronze

`bronze.kajabi_email_broadcasts` (key: Kajabi's id): subject, preview text, internal name, the send time as the list wrote it and as an instant, the counts, the rendered HTML and its hash, a content hash. `bronze.kajabi_email_events` (key: broadcast, address, type, link): one row per recipient and event (`sent`, `delivered`, `opened`, `clicked`, `bounced`, `unsubscribed`), with `occurred_at`, `time_approximate`, `click_count` for a click, and a content hash. Both are service role only (`KajabiEmailRepository`, `src/lib/data/kajabi-emails.ts`); the events hold addresses. A clicked link is stored without its query string or fragment.

### How times are known (and are not)

Kajabi's recipient list shows one time per recipient: their **latest activity**, not one time per event. So:

- **Sent** is the broadcast's send time from the list. **Delivered** is everyone who did not bounce, at the send time, `time_approximate`.
- **A click** has its own time from the link report (the last click on that link), exact.
- **An open, a bounce or an unsubscribe** is exact only when it was the recipient's only activity. Otherwise it is `time_approximate`: for an open, the earliest click if there is one, else their latest activity; for the others, their latest activity.
- The admin shows times without a zone. They are read as **Eastern** (`ORG_TIMEZONE`). That is an assumption: check one broadcast's send time against Kajabi's own screen after the first run.
- The same address can appear in several rows of one report (a resend to people who had not opened); they fold into one set of events.

## Silver: the member timeline

`projectKajabiEmails` (`src/lib/kajabi-email-timeline.ts`) rebuilds `member_activities` rows with `source = 'kajabi'` and `related_id = 'email_broadcast:<Kajabi id>'`, one broadcast at a time (delete that broadcast's rows, write what Bronze says now), so a re-run, a later import and a reprocess converge. Same shape as the Resend rows (`docs/architecture/EMAIL_TIMELINE.md`): category `communication`, actor `system`, `engagement_value` 0.

| `activity_type` | Row |
|---|---|
| `email_sent` | "Email sent: <subject>"; `data.delivered` says whether it arrived |
| `email_opened` | one per recipient |
| `email_clicked` | one per link, description is the link without query string |
| `email_bounced`, `email_unsubscribed` | one each |

An approximate time says so in the row's description ("Time approximate: Kajabi gave no exact time for this") and in `data.time_approximate`. A row shows the **subject only**, never the body. A recipient whose address matches no member keeps their events in Bronze and gets rows on the next projection after the member exists (members are matched by their stored, lower-cased address, like the Resend rows; aliases are not consulted).

## The layout report

`analyzeEmail` (`src/lib/kajabi/email-layouts.ts`) reduces one email's HTML to a block sequence and counts (hero image, headings, paragraphs, buttons and where they sit among the paragraphs, columns, dividers, unsubscribe footer, image and container widths, fonts, sizes, colors and button styles, read from inline styles and the email's stylesheet). Tracking pixels and icons (60 px or narrower) are not counted. `pnpm emails:layouts` prints the aggregate and the most common block orders (`IMG>H>P*>BTN>FOOT`, a star is a run). It prints no email text, name or address and writes nothing; keep it that way, the repo is public.

## What was checked, what was not

Checked against the live admin on 2026-12-22 (read-only): the list, preview and recipient pages parse; one broadcast's rows, click report and layout read as expected; the recipient pages are stable between two reads. Not verified: the time zone of the admin's times, the `page_after` cursor, what the recipient list's "Opened" flags mean for a resend, and that the Actions flags agree with Kajabi's counts (for the broadcast looked at, the list had 170 rows flagged opened for 148 addresses, and Kajabi's own count was 160).
