# Your year in review (Wrapped)

> **Status:** living. **Last reviewed:** 2026-12-20. Review: yearly. Kept up to date with the code; if it is wrong, fix it.

A personal look back at a member's year, stepped through like a story at `/wrapped`, with a card they can choose to share. It is for the member alone: nothing is public unless they tick it and share it. It is behind the `wrapped` feature flag (off for everyone to start with), and a one-time "your year is ready" message is sent only when an admin runs it.

## The slides

Built from what the Hub already holds, for the Eastern calendar year (`ORG_TIMEZONE`; a prickle joined at 11:48 pm on 31 December is last year's). `src/lib/wrapped.ts` computes the year from plain data and is tested at both edges of 1 January; `src/lib/wrapped-data.ts` reads it through the repositories (each read pages past 1000 rows). A section with nothing to say gets no slide, never a zero; a member with nothing at all gets one warm "a quieter year" slide and no share step.

| Slide | What it says | Where it comes from |
|---|---|---|
| Greeting | "Your 2026, Ada" (first word of the display name) | `getMemberDisplayName` |
| Prickles | Distinct prickles and distinct days | Attendance joined in the year; a leave and rejoin is one prickle (`.claude/rules/attendance-table.md`) |
| Rhythm | Favorite weekday and hour, Eastern; needs at least 3 prickles | The prickle's start, most common value; ties go to the earlier weekday or hour |
| Streak | Longest run of weeks in a row with a prickle, within the year; needs 2 | `computeStreaks` (`src/lib/streaks.ts`) |
| Hosting | Prickles they were the assigned host of and attended | `prickles.startingBetween({ hostId })`, intersected with attendance |
| Writing | Words logged (additions only, never running totals), days, projects, the top project's title | `writing.entries`; the title is shown on the member's own page only |
| Finishing | Confirmed THE END or publish-ready milestones dated in the year | `milestones.ofMember` |
| Badges | Badges first or last awarded in the year (an undated automatic badge is not claimed); named in one sentence (below) | `getMemberBadges` |
| Awards | Awards dated in the year; named in one sentence (below) | `awards.ofMember` |
| With us | Years or months since they first joined, or "you joined this year" | `members.first_joined_at` (calendar time, not the active-time Hedgieversary) |
| Share | Pick what goes on a card | below |

Prod shape when this was built (read only, 2026-12-20): attendance starts at the first Eastern minute of 2026 (the earliest row is 10:48 pm on 31 December 2025, Eastern, so the year edge matters), about 11,800 rows for 96 members, median 41 and at most 886 per member; 553 writing entries from 35 members; 43 badges awarded in 2026. Most members have a thin year, so the fallback matters more than the full story.

## Access and rollout

- `wrapped` (the page) and `wrapped_notifications` (who gets the message for real) are flags in `src/lib/features.ts`, added by migration as off for everyone. The page is a 404 without `wrapped`, decided for the effective member (`effectiveMemberHasFeature`), so an admin in sudo sees exactly what that member would. Staff preview it with their own per-user preview first, then a segment, then everyone.
- The page opens `?year=` for any year from the first one the Hub has data for; without it, the year just ending (July to December) or the one that just ended (January to June).

## Sharing

**Design: the card is the address.** A shared card carries only whole numbers in its own URL, in one short signed token (`/wrapped/share?c=...`, about 65 characters with the site address; `docs/architecture/SHARING.md`, "Signed links"): the card carries only the numbers the member ticked, and only the Hub can issue one. The public page (`/wrapped/share`) and its picture (`/api/wrapped/card`, drawn with `next/og`, the built-in font, no emoji, nothing fetched; in the slides' family: a berry gradient, the first number big in gold, the others as tiles, the brand and a round crop of the mascot inlined in `src/lib/wrapped-card-art.ts`, which is a 320 px `sips` crop of `public/hedgie-billie.png`, 270 KB or so as a PNG) are drawn from that token alone. Nothing is stored and nothing about the member is looked up, so a link can never show more than the member put in it. There is no name, no project title and no text on a card; the page says "a member's 2026". Search engines are asked to skip it.

- **Opt in.** Ticked at first: prickles and streak. Hosted, words, badges and finish lines are unticked. Nothing leaves the page until the member uses a share button (`ShareButtons`, `docs/architecture/SHARING.md`); the card shown on the last slide is the real picture, so what they see is what is shared.
- **Only the Hub can issue a card.** The token is the year, which numbers are on the card and their values, plus a truncated HMAC-SHA256 tag keyed with `WRAPPED_SHARE_SECRET`. The member's own page signs every card they could pick on the server and gives the browser the finished tokens, so the secret never reaches it. A link with a missing, old (the first version put plain numbers in the address), tampered or truncated token, or with no secret configured, shows a generic card with no numbers and never an error page; the share step says sharing is not available when nothing can be signed. The card never says "verified".
- **Why not a stored record.** A stored record needs a table, RLS, a repository, removal handling and a way to revoke; a signed token needs only the secret, and it holds nothing the member did not choose to publish. If names or project titles are ever wanted on a card, that is the point to add a stored, revocable record (`docs/TODO.md`, "Wrapped: names and titles on a shared card").
- **What the networks read** (title, description, `og:type`, an absolute `og:image` of 1200 by 630 built from `APP_URL`, `twitter:card` `summary_large_image`) is tested for both a signed and the generic card; how to check a card in the real debuggers is in `docs/architecture/SHARING.md`, "Checking a card".
- The public routes: `/wrapped/share` is public in the proxy (`src/lib/supabase/middleware.ts`), the picture is under `/api/` (public to the proxy, listed with its reason in `scripts/api-route-inventory.ts`). The member's own `/wrapped` stays behind the sign-in.

## The notification

Kind `wrapped_ready` ("Your year in review", News about the Hub), through `createNotifier` only, default channels Slack, in-app and email, and shown in settings only to members who have the page. Email is on for members who never chose; one who turned it off keeps it off (`.claude/rules/member-notifications.md`), and every email carries the per-kind unsubscribe. `sendWrappedReady` (`src/lib/wrapped-notify.ts`) tells each active member who can open the page and has something in their year once per year: the claim is `(member, kind, year)` in `notification_log`, taken only for a member reachable on some channel, and given back if the message went nowhere. A member whose year would show only the "quieter year" slide is not told (counted as `nothingToShow`, not logged, no claim; they can still open the page). Who has something is worked out in two steps (`membersWithSomethingToShow`, `src/lib/wrapped-data.ts`): one read of the year's attendance and one of the words logged settle most members, and only the rest (who could still have a badge, award or finish line) are worked out in full, ten at a time. It starts in dry run: for members the `wrapped_notifications` flag does not cover it only logs who it would tell and what it would say, and writes nothing.

**Nothing runs automatically.** The route `/api/internal/wrapped-ready` (`?year=` optional) is run by an admin opening the URL, like the weekly digest, and is not in `vercel.json`. To roll out: preview as staff, switch `wrapped` on (globally or for a segment), read the dry-run logs, then switch `wrapped_notifications` on and open the route.

## How the slides look

One full-height card per slide (`src/app/(member)/wrapped/WrappedStory.tsx`), left-aligned: a small spaced-out eyebrow with a thin rule, a huge hero figure in the brand serif (sized from its length with container units, so it follows the card, not the window), a plain headline and a line of text. The card is the same on a light or dark page; it brings its own colors. Mobile first (about 360 px up), a centered card at most 32rem wide on a desktop, safe-area padding at the bottom.

- **Colors.** Eleven tones (`src/app/(member)/wrapped/wrapped-themes.ts`), each a warm gradient with two large soft shapes, sparkles and a little paper grain, drawn from the mascot's art: dusty rose and berry plum (blazer and bow), gold (glasses and brooch), cream and blush (fur and shirt), sage (the plants), espresso and latte browns (the desk), mist. Each slide kind has a default tone in `TONES` (`src/lib/wrapped.ts`): greeting berry, prickles gold, rhythm sage, streak espresso, hosting rose, writing cream, finish lines plum, badges mist, awards gilt, tenure latte, quiet year mist, thank-you night. `rose` and `sage` were added to `config/tailwind.ts` for this. `tests/lib/wrapped-themes.test.ts` computes contrast: text and the line above it at least 4.5:1, the hero and chart marks at least 3:1, on every stop of the gradient and under each shape.
- **Charts, only where they earn a place.** Rhythm: seven bars by weekday, the favorite in the highlight color *and* with a ring, bold underlined label and its count (never color alone). Streak: a dot for every week of the year so far (13 to a row), with the longest run as big dots, the other prickle weeks medium and empty weeks small and hollow. Both are `role="img"` with the whole chart in words in `aria-label` (built in `buildSlides`, so the text and the picture share one source). Counts, writing and the rest are one number, so they have no chart.
- **Motion** (`globals.css`, the `wrapped-*` classes, and `useCountUp`): the hero counts up from zero, the eyebrow, headline and text rise in one after another, bars and dots grow in, shapes drift and sparkles twinkle. All of it runs only for people who have not asked their device for less motion; with reduced motion, or where `matchMedia` is missing, the final slide shows at once and nothing runs. Each slide is mounted afresh (`key`), so a count still running when the member moves on is cancelled, never left half-run. A screen reader hears the final number only.
- **Moving.** Tap the left third of the card for back and the rest for next (not on the thank-you slide, which has controls), Back and Next buttons, arrow keys, Home and End on the focused story; the bar at the top (one segment per slide, in the slide's text color) and "n of N" stay.
- **Art.** Each slide has an optional picture (`Slide.art`: file, description, frame `arch`, `banner` or `round`). Without one it is finished, with big type and shapes. The greeting and quiet year show the mascot in a gold arch rising from the bottom edge, the tenure slide a soft banner across the top, the thank-you a round portrait. They are `sips` crops of `public/hedgie-billie.png` in `public/wrapped/` (see Cropping art), never redrawn. The greeting's arch is meant to be cut by the card's bottom edge, like a doorway the mascot is rising through.

- **Names in a sentence** (awards and badges). Still one line ("A, B and C. Well deserved."), up to 4 names, then "N more". The names are de-duplicated first (`uniqueNames`: trimmed, spacing collapsed, case ignored, the first spelling wins) and the big number counts the de-duplicated list. A name over 40 characters (`MAX_NAME_LENGTH`) is cut with an ellipsis in the sentence; when that happens `Slide.fullText` holds the whole sentence and the component reads it out to screen readers (the cut text is `aria-hidden`).
- **Words get a cheer by size.** `WRITING_CHEERS` in `src/lib/wrapped.ts` is an ordered table (threshold, line): 0, 1,000, 5,000, 10,000, 25,000, 50,000 ("a whole novel's worth") and 80,000. Every line is true at its size and none calls a total small, little, only or just; the lowest cheers every word. A new tier is one row, and `tests/lib/wrapped.test.ts` checks each boundary.
- **Words to avoid in member copy:** "small", "little", "only", "just" and "small wins" undersell a member's year; say what they did instead.
- **Cropping art.** Never resize art to a new shape: `sips -z` forces the size and stretches the picture (the glasses turned into ovals once). Crop to the frame's aspect first, then scale with the same aspect. The tenure banner is 700:328 (about 2.13:1), so from the 1024 px original: `sips -c 480 1024 --cropOffset 170 0 public/hedgie-billie.png --out /tmp/banner.png` (height, width, then the offset y and x), then `sips -z 328 700 -s format jpeg -s formatOptions 82 /tmp/banner.png --out public/wrapped/hedgie-glasses.jpg`. Always write to a new file (without `--out`, `sips` overwrites the source) and look at the result. `tests/lib/wrapped.test.ts` reads each `WRAPPED_ART` file's pixel size and fails on the wrong aspect for its frame (banner 700:328, round square, arch square or 4:5) or a file over 200 KB.

## Art prompts

To give a slide a scene of its own: paste the prompt into your image generator together with `public/hedgie-admin.png` as the style anchor, so every scene keeps the same warm painterly look (dusty rose blazer, gold glasses and brooch, pearls, cream shirt, soft lamplight, sage plants, latte tones). Save it as a JPEG, **portrait 4:5, at least 1080 px wide**, under about 200 KB, as the file name below in `public/wrapped/`, then change that slide kind's line in `WRAPPED_ART` in `src/lib/wrapped.ts` to `{ src: "/wrapped/<file>", alt: "<what it shows>", frame: "arch" }` (`arch` for a portrait scene rising from the bottom, `banner` for a wide one, `round` for a small portrait). Keep text and signs out of the picture, and keep the lower third calm: the arch crops from the bottom up.

| Slide | File | Prompt (one line) |
|---|---|---|
| prickles | `prickles.jpg` | The hedgehog mascot at a desk with a laptop, a latte with a heart in the foam and a glowing countdown timer, pen in hand, about to start a writing sprint. |
| rhythm | `rhythm.jpg` | The hedgehog mascot at a window desk at golden hour, a tiny wall calendar behind her and a steaming latte, looking at her favorite time of day. |
| streak | `streak.jpg` | The hedgehog mascot holding a long glowing gold ribbon that loops across the scene, proud and smiling. |
| hosting | `hosting.jpg` | The hedgehog mascot hosting at a round table set with cups, notebooks and plants, waving welcome. |
| writing | `writing.jpg` | The hedgehog mascot beside a tall stack of handwritten pages and open notebooks, ink on her paw, delighted. |
| finished | `finished.jpg` | The hedgehog mascot hugging a stack of books with a plain cream book on top, a gold quill pin on her blazer, celebrating. |
| badges | `badges.jpg` | The hedgehog mascot wearing a cream sash covered in small gold and rose enamel badges, standing proudly. |
| awards | `awards.jpg` | The hedgehog mascot holding a small gold trophy shaped like a quill, soft spotlight, sparkles. |
| tenure | `tenure.jpg` | The hedgehog mascot in her armchair among well-loved bookshelves, a row of dated journals behind her. |
| quiet | `quiet.jpg` | The hedgehog mascot in a cozy blanket with a mug of tea on a rainy evening, a closed notebook beside her, gentle and calm. |
| share | `thanks.jpg` | The hedgehog mascot with both paws on her heart and a happy-tear smile, confetti falling softly behind her. |

## Adding a slide, a theme or a picture

- **A slide:** add the section's data to `WrappedInput` and `WrappedYear` in `src/lib/wrapped.ts`, compute it in `computeWrapped` (null when there is nothing), add its slide in `buildSlides` (with `tone` from `TONES`, a `big` and `unit` when there is a figure, and a `chart` only if the figure alone does not say it, with its words in `alt`), give its copy variants by number where a count changes the line, read its data in `src/lib/wrapped-data.ts`, and test both in `tests/lib/wrapped.test.ts` and `tests/components/WrappedStory.test.tsx`. A number that may go on a card is a field in `src/lib/wrapped-share.ts` (whole numbers only, unticked unless it is in `DEFAULT_SHARE_FIELDS`).
- **A tone:** add the name to `SlideTone`, a `WrappedTheme` to `THEMES` (every class written out whole so Tailwind sees it) and use it from `TONES`; the contrast test tells you if the pairing fails.
- **A picture:** a line in `WRAPPED_ART` (see Art prompts); no other code.

## Tests

`tests/lib/wrapped.test.ts` (year boundaries, DST, ties, sparse years), `wrapped-data.test.ts`, `wrapped-share.test.ts` (parsing and clamping), `wrapped-notify.test.ts` (dedup, dry run, who is skipped, email default, route), `wrapped-share-token.test.ts` and `wrapped-share-token-fuzz.test.ts` (signing, tampering, round trip), `wrapped-card-route.test.ts`, `proxy-wrapped-share.test.ts`, `wrapped-themes.test.ts` (contrast), `tests/components/WrappedStory.test.tsx`, `tests/components/pages/wrapped-page.test.tsx` and `wrapped-share-page.test.tsx`.
