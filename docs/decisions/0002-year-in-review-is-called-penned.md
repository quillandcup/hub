# 0002. The year in review is called "Penned", not "Wrapped"

Status: accepted
Date: 2026-12-21

## Context

The member's year in review was built under the working name "Wrapped", copied from Spotify Wrapped. Spotify's trademark guidelines present "Wrapped" as one of its most important marks and not a generic term, and public trademark records list Spotify AB registrations and applications for WRAPPED (several classes, including software and data-compilation services). Using the word for our feature, route, hashtag and messages invites a claim and is not ours to build a brand on.

Other products avoid the word with their own names (Year in Review, Recap, Replay, Rewind, Unpacked). We wanted a name that is ours, fits a writing community and carries the same "here is your year" feeling.

Options considered:

- **Your Year in Ink**: rejected, its hashtag collides with the tattoo community.
- **Steeped**: rejected, tea-specific and close to a rude word when said aloud.
- **Your Year in Prickles**: liked for being only ours, but it is about prickles and the feature is about results.
- **Your Writing Year**: rejected, descriptive and forgettable.
- **Penned**: chosen. A pun on "written", and to a Southern ear on "pinned" ("put a pin in it", a moment marked). Parallel to the old name without using it.

## Decision

We will call the feature **Penned** ("Your 2026, Penned"), and rename it everywhere: the member route (`/penned/<year>`, the shared card at `/penned/share`, with `/wrapped/...` redirecting so links already shared keep working), the page and message wording, the docs and code names. The share hashtag is **#QuillAndCupYear**, which is ours and does not depend on the name. The "your year is ready" message keeps its title ("Your 2026 at Quill & Cup is ready"), which never used the old word.

Clearance, as summarized on 2026-12-21 from a USPTO search (a web-AI summary of the search, not an attorney's opinion):

- No exact-match PENNED in the web-app/SaaS class (IC 042). One in downloadable software (IC 009), PENNED TO PERFECTION, for downloadable greeting cards linked to music playlists: unrelated goods. In education and community services (IC 041), AJ-PENNED-IT (songwriting and music artist entertainment, registered) and PURPOSELY PENNED BY JC (writing workshops and seminars, pending), each a different multi-word phrase.
- Nearby marks to know about, both distinguishable by sight and sound: PENTOLD (pending, software that records and reports the process by which a text document is written, filed 2026-11-07) and PEN UP (Samsung, registered, an online community for sharing and feedback on stylus art).
- Risk is **descriptiveness**, not conflict: "penned" means written, so the bare word may be refused as merely descriptive. If we ever register it, file the composite "Quill & Cup Penned" in IC 042 (and IC 009 for a downloadable app), describe the services as non-downloadable software that compiles and displays a member's yearly writing numbers and community milestones, and show it as a branded offering for the specimen.
- A trademark attorney should review before any filing. Nothing is filed, and none of this is legal advice.

## Consequences

- One rename across about 120 files, in two steps: everything members and staff can see, plus the route and its redirect; then the internal names (the two feature flags, the notification kind and the share-secret setting), which exist in production data and need a migration that carries the current settings over.
- Use "Quill & Cup Penned" where the name appears in public, so it stays tied to the house brand.
- The word "Wrapped" no longer appears in member copy, share text, hashtags, routes or docs, except in records like this one that explain why.
- Decision to revisit if a conflicting PENNED filing appears, or if an attorney advises against the name.
