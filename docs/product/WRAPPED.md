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
| Badges | Badges first or last awarded in the year (an undated automatic badge is not claimed) | `getMemberBadges` |
| Awards | Awards dated in the year | `awards.ofMember` |
| With us | Years or months since they first joined, or "you joined this year" | `members.first_joined_at` (calendar time, not the active-time Hedgieversary) |
| Share | Pick what goes on a card | below |

Prod shape when this was built (read only, 2026-12-20): attendance starts at the first Eastern minute of 2026 (the earliest row is 10:48 pm on 31 December 2025, Eastern, so the year edge matters), about 11,800 rows for 96 members, median 41 and at most 886 per member; 553 writing entries from 35 members; 43 badges awarded in 2026. Most members have a thin year, so the fallback matters more than the full story.

## Access and rollout

- `wrapped` (the page) and `wrapped_notifications` (who gets the message for real) are flags in `src/lib/features.ts`, added by migration as off for everyone. The page is a 404 without `wrapped`, decided for the effective member (`effectiveMemberHasFeature`), so an admin in sudo sees exactly what that member would. Staff preview it with their own per-user preview first, then a segment, then everyone.
- The page opens `?year=` for any year from the first one the Hub has data for; without it, the year just ending (July to December) or the one that just ended (January to June).

## Sharing

**Design: the card is the address.** A shared card carries only whole numbers in its own URL (`/wrapped/share?y=2026&prickles=142&streak=12`), the numbers the member ticked. The public page (`/wrapped/share`) and its picture (`/api/wrapped/card`, drawn with `next/og`, the built-in font, no emoji, nothing fetched) are drawn from that address alone. Nothing is stored and nothing about the member is looked up, so a link can never show more than the member put in it. There is no name, no project title and no text on a card; the page says "a member's 2026". Search engines are asked to skip it.

- **Opt in.** Ticked at first: prickles and streak. Hosted, words, badges and finish lines are unticked. Nothing leaves the page until the member uses a share button (`ShareButtons`, `docs/architecture/SHARING.md`); the card shown on the last slide is the real picture, so what they see is what is shared.
- **Anyone can type an address by hand**, so the numbers are clamped (whole numbers 1 to 10 million, a year from the first to next year) and the card never says "verified". A forged card shows only forged numbers; it exposes nothing.
- **Why not a stored record or a signed token.** A stored record needs a table, RLS, a repository, removal handling and a way to revoke; a signed token needs a new secret that must be in production before the code deploys. Neither buys anything while the card holds only numbers the member chose to publish. If names or project titles are ever wanted on a card, that is the point to add a stored, revocable record (`docs/TODO.md`, "Wrapped: names and titles on a shared card").
- The public routes: `/wrapped/share` is public in the proxy (`src/lib/supabase/middleware.ts`), the picture is under `/api/` (public to the proxy, listed with its reason in `scripts/api-route-inventory.ts`). The member's own `/wrapped` stays behind the sign-in.

## The notification

Kind `wrapped_ready` ("Your year in review", News about the Hub), through `createNotifier` only, default channels Slack and in-app, and shown in settings only to members who have the page. `sendWrappedReady` (`src/lib/wrapped-notify.ts`) tells each active member who can open the page once per year: the claim is `(member, kind, year)` in `notification_log`, taken only for a member reachable on some channel, and given back if the message went nowhere. It starts in dry run: for members the `wrapped_notifications` flag does not cover it only logs who it would tell and what it would say, and writes nothing.

**Nothing runs automatically.** The route `/api/internal/wrapped-ready` (`?year=` optional) is run by an admin opening the URL, like the weekly digest, and is not in `vercel.json`. To roll out: preview as staff, switch `wrapped` on (globally or for a segment), read the dry-run logs, then switch `wrapped_notifications` on and open the route.

## Adding a slide

Add the section's data to `WrappedInput` and `WrappedYear` in `src/lib/wrapped.ts`, compute it in `computeWrapped` (null when there is nothing), add its slide in `buildSlides`, read its data in `src/lib/wrapped-data.ts`, and test both in `tests/lib/wrapped.test.ts`. A number that may go on a card is a field in `src/lib/wrapped-share.ts` (whole numbers only, unticked unless it is in `DEFAULT_SHARE_FIELDS`).

## Tests

`tests/lib/wrapped.test.ts` (year boundaries, DST, ties, sparse years), `wrapped-data.test.ts`, `wrapped-share.test.ts` (parsing and clamping), `wrapped-notify.test.ts` (dedup, dry run, route), `wrapped-card-route.test.ts`, `tests/components/WrappedStory.test.tsx`, `tests/components/pages/wrapped-page.test.tsx` and `wrapped-share-page.test.tsx`.
