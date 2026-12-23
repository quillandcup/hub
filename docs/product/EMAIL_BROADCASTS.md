# Email broadcasts

> **Status:** living. **Last reviewed:** 2026-12-22. Review: yearly. Kept up to date with the code; if it is wrong, fix it.

A broadcast is one marketing email that staff write and send to a group of members. The first group is the former members (status `cancelled`): the win-back email. It is the first slice of the newsletter (ADR 0003: all Hub email goes through Resend; ADR 0004: an editor for non-technical writers). Staff use **Admin → Email** (`/admin/email`, permission `email.send`: the admin, the assistant and the conversion specialist).

## What it does

- **Compose**: a subject, a preview text (the line mail apps show beside the subject) and the body, written in the editor. **Save draft**, **Preview** (the email as one person receives it, in a sandboxed frame), **Send a test to me** (to the signed-in person's own address only, marked "[Test]"). **Check compatibility** runs as you write and on every save (see "Compatibility check").
- **Audience** ("Who gets it"): counts only, never names. It shows how many former members there are, how many would get it, and how many are left out under each reason.
- **Send**: behind a confirmation that states how many people and that it cannot be undone, and asks for that number to be typed. A run sends the next batch (up to the daily cap, or the "send at most" number); run it again to continue.
- **Dry run by default**: "Check who would get it" is the dry run. It sends and claims nothing. Only the Send button, after the confirmation, sends.

## Who gets it

`resolveAudience` (`src/lib/email-broadcasts.ts`). A former member is **in** only when all hold, and is counted under the first reason that fails:

| Reason left out | Rule |
|---|---|
| No usable email address | `members.email` is empty or not an address |
| Unsubscribed in Kajabi | `members.kajabi_subscribed` is false (Kajabi's marketing consent, pulled on every sync) |
| Kajabi consent not known yet | `kajabi_subscribed` is null: it has not been read. Only a true counts |
| Turned off news and offers | the member's `marketing` email setting is off (Settings → Notifications, or the unsubscribe link). It is on by default |
| Bounced or marked as spam | a Resend `email.complained`, or an `email.bounced` that is not "Transient", for that address (`bronze.resend_events`, `suppressedAddresses`) |
| Already sent this email | a `notification_log` claim for this broadcast |

Kajabi consent is only as fresh as the last Kajabi contact import, so the audience panel shows when `bronze.kajabi_contacts` was last imported (`billing.lastKajabiContactImportAt`, Eastern time). If it is old, run the Kajabi import and the members processing before sending (step 5 of the checklist).

The `marketing` kind (`src/lib/notifications/registry.ts`) is email only and on by default. Because it is a registered kind, the signed per-kind unsubscribe link (`src/lib/email-unsubscribe.ts`, the public `/unsubscribe` page, the RFC 8058 one-click endpoint and the `List-Unsubscribe` header) and the member's settings row work for it with no new code. A former member who cannot sign in can still unsubscribe: the token link needs no sign-in.

## How a send stays safe

- **Claim, then send.** Each recipient is claimed in `notification_log` (kind `marketing`, key `broadcast:<id>`) before the email goes. A second run, a retry or two runs at once lose the claim and skip that person. A failed send gives the claim back, so the next run tries that person again. A run stopped between the claim and the send (the process died) leaves the claim: that person is not emailed again, to be safe against a second copy.
- **Resumable.** The audience excludes everyone already sent, so a run always continues with whoever is left. Three failures in a row stop the run with the reason (a wrong key or sender), instead of working through everyone.
- **Daily cap.** `BROADCAST.dailySendCap` in `config/app.ts` (100, Resend's free plan) is the most marketing emails sent in any 24 hours, counted from the send log across all broadcasts; "send at most" lowers a run further. Raise the cap only with the Resend plan. A pause of `sendPauseMs` between sends keeps under Resend's 2 requests a second.
- **Every email has its own unsubscribe link and our postal address.** They are added around the editor's HTML and plain text at send time (`renderBroadcastEmail`), so no broadcast can go out without them, and the send fails if `POSTAL_ADDRESS` or `EMAIL_UNSUBSCRIBE_SECRET` is unset. The sender is the Hub's existing one (`EMAIL_FROM`, `hub.` domain); the `news.` subdomain comes later (`docs/TODO.md`, "Email Routing on Separate Subdomains").
- **Outside production** `sendEmail` sends to `EMAIL_DEV_ADDRESS` instead of the member (`EMAIL_TEST_MODE`), so local and preview runs never email anyone. In production `EMAIL_TEST_MODE` must be `false` for a real send.
- **Compatibility errors stop a real send.** The server action re-checks the saved email (only when its content hash is not the stored one) and refuses with errors; see "Compatibility check". A test send and a save are never blocked.
- **Activity Log.** The draft and each real run are one entry on `/admin/activity` as the person who did it ("sent a marketing email to 83 people"). What was written (subject, text) is redacted and never shown in the entry.

## The editor

`src/components/email-editor/BroadcastEditor.tsx` is the only file that knows which editor it is. The compose page sees a document in and, from `render()`, the document, the email's HTML and its plain text. The saved row (`email_broadcasts`) keeps the editor's document (so a draft opens again) and the rendered `html` and `text`; that rendered pair is what is sent. A real send uses what the editor rendered with `composeReactEmail({ pretty: false })`: the unformatted HTML and the plain-text part, the same render path as the preview and the test.

- **Today: `@react-email/editor`** (ADR 0004's first choice, free and open source): type, and press `/` for headings, a button, a divider, columns, sections, tables or an image. A new email starts as a single column.
- **Free fallback: GrapesJS with its newsletter (MJML) preset**, if the writers' trial says slash blocks do not suit them or the email clients show a block wrongly. It means a new file with the same two types. **No paid editor or subscription** is planned or wired (the owner's decision); if neither free editor works, the answer is to stop and decide, not to buy one.
- ADR 0004 is still "proposed" on its own branch; the trial is now running with the React Email editor, and its outcome is recorded by changing that ADR's Status once the writers have composed a real issue.

### The toolbar and the side panel

- **Toolbar** (`BroadcastToolbar.tsx`), above the canvas: undo and redo, text style (paragraph, title, subtitle, heading), bold, italic, underline, strikethrough, link, clear formatting, bullet and numbered list, quote, code block, alignment, and Insert: button, image, divider, and a Layout menu (section, 2, 3 and 4 columns). **Nothing is reachable only through the `/` menu**: each slash command has a visible control marked `data-block="<command title>"`, and `tests/components/BroadcastToolbar.test.tsx` fails when one is missing. The controls run the slash menu's own commands, so the result is identical.
- **Side panel** (`InspectorPanel.tsx`, the library's Inspector on the `EmailTheming` plugin that is already in the editor): text color, size, line height, background, and for buttons, images, sections and columns also size, spacing and border. Beside the canvas on wide screens, behind a "Colors and spacing" button on a phone.
- **Left out on purpose, for Outlook (Word's engine)**: padding, border and width on paragraphs and headings (Outlook drops them), the email container's width (a wider email breaks on phones) and its rounded corners, and the image/code-block extras (code theme, image source field). Buttons, images, sections and columns keep spacing and borders because the library draws them as table cells or its Outlook-safe button.
- **What is sent**: every setting is written onto the block as an inline style or a plain tag by `composeReactEmail`, with no class and no reliance on a `<style>` tag (`tests/components/email-editor-extensions.test.ts`). The only `<style>` blocks in the output are the library's optional media queries (dark-mode list markers, phone font size); mail apps that strip them lose only those. The look in the Preview is the email itself, so the Preview is the check, and drafts saved before the toolbar open and render unchanged.

### Layouts

A new email starts at a **layout picker** (cards with a small preview drawn from each layout's own document), so nobody faces a blank canvas; "Or start with an empty email" is under it. Later, **Layouts** above the editor opens the same picker to replace the body of a draft: an untouched new email is replaced at once, anything else (words typed, or a saved draft) asks first with a confirmation, because it replaces the body (the subject and preview text stay). **Save as layout** keeps the email on screen for the next ones.

- **Built-in** (`src/components/email-editor/layouts.ts`, a typed registry of functions that return an editor document): Plain letter (the default and the safest), Announcement, Story, Offer, Two columns and Win-back note. Every layout is only blocks the editor already has, written as editor JSON, so what is sent is whatever `composeReactEmail` renders for them (`tests/components/email-layouts.test.tsx` renders each, and checks no class carries a style and that there is no merge data). The words are placeholder guidance, with no member names or per-recipient fields. **Single column is the rule; Two columns is marked "Not checked in mail apps yet" in the picker** (the table above lists columns as not verified).
- **The sample picture.** Announcement has a flat placeholder picture (`public/email-layouts/sample-picture.png`). A draft may keep it, but a preview, a test send and a real send refuse until it is replaced (`samplePicturesLeft`).
- **The team's own** (`email_layouts`, repository `EmailLayoutRepository`, actions in `src/app/(admin)/admin/email/layout-actions.ts`): a name, a one-line description and the editor document, nothing else. Never the subject, the audience or anything per member. Same permission as writing an email (`email.send`: the admin, the assistant and the conversion specialist, by RLS too). Rename and delete are in the picker (delete asks, through the lifecycle registry). Each save, rename and delete is an Activity Log entry that names the layout and never what is in it.
- **Adding a built-in layout**: add an entry to `BUILT_IN_LAYOUTS`; the picker and the tests pick it up. Keep it single column unless columns have been verified.

### Pictures

Pictures are uploaded to the public `broadcast-images` bucket by `POST /api/admin/email/images` (`email.send`), named by the hash of the bytes so an address never changes under an email already sent. Only JPEG, PNG and GIF (Outlook for Windows cannot show WebP or AVIF), at most 5 MB. The bucket is public on purpose: a mail app fetches the picture with no sign-in. **Every picture must be described** ("What the picture shows"): the editor refuses to save or send a document with a picture that has none.

## Compatibility check

Client compatibility is a requirement of the win-back email and the newsletters after it, so the email is checked automatically, with free tools only, before anything goes to people. The check runs on exactly what would be sent: the editor's `composeReactEmail({ pretty: false })` HTML and plain text with the unsubscribe link and postal address the server adds (`renderBroadcastEmail`, with the test member as stand-in). Code: `src/lib/email-compat/` (the pure parts), `src/lib/email-broadcast-compat.ts` (applies it to a broadcast), `src/components/email-editor/CompatibilityPanel.tsx` (the panel), `src/app/(admin)/admin/email/actions.ts`.

### When it runs, and what blocks

| When | What happens |
|---|---|
| While writing | The panel "Check compatibility" re-checks about a second after the last change (`previewBroadcastCheck`, nothing saved) and lists what it finds in plain words: what, which mail apps, "Near: ..." (a few words from the email to find the block) and what to do. |
| **Save draft** | The server checks the saved email and stores the result on the draft (`email_broadcasts.compat_check`: issues with severity and apps affected, a hash of the content, the checker version, when). The compose screen shows it again on reload. **A save is never blocked by errors**: a draft may be incomplete. |
| **Send a test to me** | Never blocked: staff must be able to look at an email that has problems. The stored result is refreshed if the content changed since it was stored. |
| **Real send** | The server action re-runs the check only when the content hash differs from the stored result (the saved result is not trusted for other content), and **refuses to send when it has errors**, with the first problem named. Warnings never block. The page also disables the send button and lists the problems. |

An **error** is something that breaks the email in a major mail app (a layout the app does not draw, a missing footer, a picture with no web address); a **warning** is about looks or deliverability (a shouting subject, no preview text, a shadow some apps skip). Errors go in the first list ("Problems to fix before sending to everyone"), warnings in "Worth a look". Every message is written for the people who write the emails: no CSS names.

### What is checked

1. **Mail-app support** (`src/lib/email-compat/linter.ts`): the [`caniemail`](https://www.npmjs.com/package/caniemail) package, which bundles the caniemail.com support data, run over the HTML for Gmail (web, Android, iPhone, phone browser), Apple Mail (Mac, iPhone), Outlook (Windows classic, Mail for Windows, Outlook.com and new Outlook, Mac, Android, iPhone), Yahoo (web, Android, iPhone) and Samsung Email. The package says "not supported" about a lot that is harmless (every email has a `<body>`, a hidden preview line, rounded buttons), so its answer is sorted: a short list of features that break layout or content (flexbox and grid, positioning, linked style sheets, forms, video, SVG and WebP pictures, CSS variables, `calc()`, `float`, ...) is an **error** when a major app lacks it; things that only change the look are **warnings**; the editor's own output is left out. "Partly supported" is not reported (it is on nearly every line). The sorting lists are at the top of `linter.ts`.
2. **Our own rules** (`src/lib/email-compat/rules.ts`, each a small function with its own test):
   - total HTML size under `BROADCAST.compat.maxHtmlBytes` (90,000 bytes, `config/app.ts`; **error**) with a warning from `warnHtmlBytes` (70,000). Gmail clips an email near **102 KB** and hides the rest, where the unsubscribe link is.
   - every picture has alt text, an absolute `https://` address and an explicit width;
   - no linked style sheets, scripts, iframes, objects or `@import`;
   - no `position`, flexbox, grid, CSS variables, `calc()` or `float` in a style;
   - no background picture without a background color behind it (Outlook for Windows draws none);
   - every link is `http(s):` or `mailto:`, none is empty or has nothing to click, every button has words and an address;
   - the unsubscribe link and the postal address are in the final per-recipient render, and the unsubscribe link is in the plain text;
   - a plain-text part exists, is not empty and carries the same links;
   - subject: not empty, length (warning at `subjectWarnChars`, error above `subjectMaxChars`), no capitals-only, no several exclamation marks, no common spam phrases (warnings); preview text present and under `preheaderWarnChars` (warnings).
3. **Markup** (`src/lib/email-compat/structure.ts`): [`html-validate`](https://www.npmjs.com/package/html-validate) configured for email (tables and old attributes such as `align` and `bgcolor` allowed). It reports tags that are never closed or are closed in the wrong order, a link inside a link, a block inside a paragraph, repeated attributes. Warnings only.

### Why `caniemail`

The candidates were `@email-lint/core`, `caniemail`, `doiuse-email` and `@jsx-email/doiuse-email`. Chosen: **`caniemail` 2.0.2** (MIT; published May 2026 with the caniemail.com data of 2026-05-13; about 103,000 downloads a week in December 2026; needs Node 22 or newer and the project runs Node 24; ESM; no network). `@email-lint/core` (0.3.0, September 2026, about 22,000 a week) is a command-line wrapper that depends on the older 1.x of `caniemail` and adds nothing we need. `doiuse-email` (0.4.1) was last released in 2023 and `@jsx-email/doiuse-email` (1.0.4, about 320,000 a week because React Email's tooling uses it) in 2024, both on older support data. The support data ships inside the package and the version is pinned exactly in `package.json`, so the check is deterministic and works offline: **no network call is ever made at send time**. A test (`tests/lib/email-compat.test.ts`) fails if the constant `CANIEMAIL_VERSION` and the installed version drift apart. `html-validate` 11.30.0 (MIT, the maintained HTML validator) is used through its browser build, which reads no files.

**Refreshing the support data**: raise the `caniemail` version in `package.json` (`pnpm up caniemail --latest`, keep it pinned), update `CANIEMAIL_VERSION` in `src/lib/email-compat/linter.ts`, run `pnpm test:unit`. `caniemail` asks for `css-what` 6.x, which has known advisories (fixed in 8.1.0), so `pnpm-workspace.yaml` overrides it to `^8.1.0` (its selector parser works unchanged: the tests cover it); drop the override when `caniemail` moves up itself. A new version changes the checker's version string, which is part of every stored result's hash, so every draft is checked again at its next save or send.

### What only a real inbox can show

No computer check shows how an email looks. **Outlook for Windows (the desktop program, Word's engine) cannot be imitated by any free tool**: the linter's Outlook rules are the best free approximation, and a real Windows Outlook is the only true check. Dark mode also differs by app (Apple Mail and Outlook on phones obey the email's own dark styles; Gmail's apps and Outlook.com recolor it themselves). So the panel carries a checklist for a person to look at a test in real apps (Gmail on the web and phone, Apple Mail on iPhone and Mac, Outlook for Windows if you have it, Outlook.com or the phone app), each light and dark. A tick is saved on the draft with who and when (`email_broadcasts.compat_checklist`) and the real send's confirmation names the apps still unticked. It never blocks a send.

### Previews on screen

The **Preview** (a sandboxed frame of the exact HTML sent) has a **Desktop / Phone** width switch (800 and 375 px) and a color switch: **Light**, **Dark, the email's own** (turns on the email's `prefers-color-scheme: dark` rules, as Apple Mail and Outlook on phones do) and **Dark, colors flipped** (an inverting filter, imitating apps that recolor an email themselves). Both dark views are labelled as simulations. The frame keeps the page's style policy, so the preview adds the page's nonce to the email's `<style>` tags (`withStyleNonce`), otherwise the email's own phone and dark rules would not apply there.

### Rendering previews (engineers and CI, not staff)

`tests/email-previews/` draws the final HTML in real browser engines with Playwright: **WebKit** (approximates Apple Mail), **Chromium** (approximates Gmail on the web) and **Firefox**, at 800 and 375 px, light and dark (`colorScheme`), offline and with animations off, so the same HTML gives byte-identical Chromium screenshots (asserted in the job). It runs the compatibility check on each email too and fails on an error.

- **In CI**: the **Email previews** workflow (`.github/workflows/email-previews.yml`) runs nightly, by hand, and on a pull request that touches the editor or the check, and uploads the screenshots as the `email-previews` artifact. It is **not a required check** (it starts three browsers; a check that can flake must not hold a merge), the same arrangement as `Scene checks`. The cheaper half of it, the compatibility check and determinism of the fixtures, also runs in `pnpm test:unit` (`tests/lib/email-previews-fixtures.test.ts`).
- **By hand**: `pnpm email:previews` (fixture emails) or `pnpm email:previews <file.html>` (a saved email; prints the findings and draws it). Needs the browsers once: `pnpm exec playwright install chromium webkit firefox`. Screenshots go to `$EMAIL_PREVIEWS_OUT` or the temp folder, outside the repo. It is an engineering command; staff use the Preview and the panel.
- The emails it draws are fake fixtures (`tests/email-previews/emails.ts`): the starter, a text-heavy one and **every built-in layout** from `BUILT_IN_LAYOUTS`, so a new layout is drawn and checked with no change to the job. **Never run it on real member content in CI.**
- **Not in the app on purpose**: WebKit and Firefox cannot run in a Vercel function, and Chromium in one (a serverless build) has not been verified here for size, start-up time and the function limits, so the hosted app has no "render screenshots" button. Staff get the linter, our rules, the markup check, the width and dark previews, and the real-inbox checklist.

## Before the real send (checklist)

Mail apps draw email differently, so a send to 183 people is not the first time it is looked at.

1. Save the draft, read the **Check compatibility** panel (fix its problems: they stop the real send) and press **Send a test to me** with the production sender (`EMAIL_TEST_MODE=false` on the environment you run it from; a preview or local run goes to `EMAIL_DEV_ADDRESS` and says so in the subject).
2. Open the test in **Gmail** (web and phone), **Apple Mail** and **Outlook** (desktop for Windows, and the web or phone app), each in **light and dark mode**, and tick each one in the panel's "Looked at in a real inbox" list. Look at: the images (with pictures blocked, the description shows), the button (the colour, the size, that it opens the right page), the columns if used (they stack on a phone), the heading and text sizes, the footer with the unsubscribe link and the address.
3. Open the **plain-text** version too (most apps have "show original" or "view as plain text"): the text reads, the button's address is there, the unsubscribe link is there.
4. Click the unsubscribe link in the test: the page opens (a test link unsubscribes nobody).
5. Check **Check who would get it**: the counts make sense (the "Kajabi consent not known yet" count should be zero or small once the consent sync has run) and "Kajabi contacts last imported" is recent.
6. Send a first small batch with "Send at most" (for example 10), look at Resend's dashboard for bounces and complaints, then send the rest.

### Blocks checked in real mail apps

A block is **verified** once the checklist above has been done with it in Gmail, Apple Mail and Outlook, light and dark. Record it here with the date.

| Block | Verified | Notes |
|---|---|---|
| Heading, paragraph, bold, italic, link | not yet | single column; the default for a new email |
| Button | not yet | |
| Image (JPEG, PNG) | not yet | needs a description |
| Divider | not yet | |
| Columns (2 to 4), sections, tables | not yet | not to be used for a real send until checked |
| Text color, size, line height, background (side panel) | not yet | written inline on the block; checked in the rendered HTML only |
| Alignment, underline, strikethrough, bulleted and numbered lists, quote | not yet | inline styles and plain tags; checked in the rendered HTML only |

None of the toolbar or side-panel controls has been looked at in a real mail client yet (the table says "not yet" for all of them). The automatic check and the browser renderings (see "Compatibility check") are not a substitute for that column.

## What staff do

1. **Dry run**: open **Admin → Email**, write the email (or open a saved one from the list), press **Check who would get it**. Nothing is sent.
2. **Test send**: press **Send a test to me**. It goes only to your own address.
3. **Real send**: work through the checklist above, then press **Send to former members…**, read the count in the confirmation, type it, and press **Send email**. If some are left over (the daily cap), press it again the next day: it sends only to the people who have not got it yet.

## Not built yet

See `docs/TODO.md`, "Email broadcasts: what is left" (the `news.` subdomain, sequences, a double opt-in, list management, scheduling, other audiences, and the compatibility items: a Windows Outlook pass, dark-mode email testing, an in-app Chromium rendering).
