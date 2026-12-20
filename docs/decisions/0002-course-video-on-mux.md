# 0002. Course video on Mux

Status: accepted
Date: 2026-12-19

## Context

Kajabi hosts our course and membership videos on Wistia, and that goes away when the Kajabi subscription ends. The Hub needs its own video host before the courses can move. What we need:

- Signed playback, so only members with access can watch.
- An API for uploads, thumbnails and webhooks, since staff add videos from the Hub (`docs/product/COURSES.md`).
- Viewing statistics at least as good as Wistia's, available to code rather than only in a vendor dashboard.
- A cost far below what Kajabi charges. Our library is small and viewing is light.

Options compared in September 2026 (prices from that comparison, not checked since):

| Option | Pricing model | Notes |
| --- | --- | --- |
| Mux | Pay per encoded minute when a video is added; a large free monthly delivery allowance | API-first, signed playback, Mux Data analytics, good SDKs |
| Bunny Stream | Per GB stored and delivered | Cheapest at volume; thinner API and analytics |
| Cloudflare Stream | Per 1,000 minutes stored and delivered | Simple pricing; fewer playback and analytics controls |

All three cost a small fraction of Kajabi at our volume, so price did not decide it.

## Decision

We host course video on Mux. Mux fetches each source file directly (`src/lib/courses/media.ts`) and plays it with signed playback. Its webhook and playback restriction are kept as code in `config/mux.yml` (`docs/infrastructure/MUX_CONFIG.md`).

We turned down Bunny Stream and Cloudflare Stream because Mux's API, signed playback and SDKs fit how the Hub is built, and the cost difference at our volume is small.

## Consequences

- Viewing statistics come from our own player, not from Mux Data. The player records what each member watched (`video_watch_segments`), and the staff stats pages are built on that (`docs/product/COURSES.md`, "Staff watch stats"). So the statistics would survive a change of video host.
- Mux keeps encoded copies, not necessarily the original files. Before Kajabi is cancelled, the originals must be saved somewhere we control (`docs/TODO.md`, "Back up the original course videos before leaving Kajabi").
- Costs grow with the minutes encoded and watched. If the library or audience grows a lot, compare the hosts again.
