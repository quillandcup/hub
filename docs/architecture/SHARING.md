# Sharing out of the Hub

> **Status:** living. **Last reviewed:** 2026-12-20. Review: yearly. Kept up to date with the code; if it is wrong, fix it.

How a page lets a member send something to a social network or another app: one component, `src/components/ShareButtons.tsx`, with the network addresses in `src/lib/share-links.ts`.

## Using it

```tsx
<ShareButtons url="/s/abc" text="I finished my first draft!" title="My writing year" image={{ src: "/api/card.png", fileName: "my-year.png" }} />
```

- **Only what the page passes is shared.** The component reads nothing of its own. The page decides what may leave the Hub, so a page that shares something personal must pass an address and a picture that are safe for anyone who holds them (the year in review's card is the example: its address carries only the numbers the member ticked, signed so only the Hub can issue one, and nothing is looked up when the link is opened; `docs/product/WRAPPED.md`, "Sharing").
- **`url`** is a path or a full address; a path is completed with this site's address in the browser. Only `http` and `https` are accepted; anything else leaves the buttons disabled.
- **What it offers.** The device's own share sheet where there is one (with the picture, if the device can send files); Copy link; and a share screen in a new tab for Facebook, X, LinkedIn, Bluesky and Threads.
- **Instagram** has no address that takes a link or a text. With an `image`, its button saves the picture and copies the text, and tells the member what to do next. Without an image it is left out.
- **`networks`** limits which buttons show.

## Rules

- Icons come from `Icon` (`share`, `link`) and `SocialMark` (the networks' own marks; Bluesky is generated with the others by `pnpm brand-icons:update`). Never an inline `<svg>` here (`.claude/rules/icons.md`).
- Every control carries its own `aria-label` and a `Tooltip`; the outcome ("Link copied.") is announced in a `role="status"` line.
- A new network is one entry in `src/lib/share-links.ts` (`SHARE_NETWORKS`, its label and its address in `shareIntentUrl`), plus its mark if `SocialNetwork` does not have it yet. `tests/lib/share-links.test.ts` pins the encoding.
- Tests: `tests/components/ShareButtons.test.tsx` and `tests/lib/share-links.test.ts`.

## Signed links (the year in review's card)

A card's address is `/wrapped/share?c=<token>`, and its picture is `/api/wrapped/card?c=<token>`. The token (`src/lib/wrapped-share-token.ts`) is a few bytes of the card itself followed by a tag, so a link shows only what the Hub issued for the numbers a member ticked, and nobody can type a card by hand.

- **Format.** One byte for the year (minus 2000), one byte with a bit per number the card has, each number as a compact varint, then the first 10 bytes of an HMAC-SHA256 (keyed with `WRAPPED_SHARE_SECRET`, over a fixed label and those bytes), all as URL-safe base64 with no padding. A card of two numbers is 20 characters; the longest possible one (all six numbers at their maximum) is 48. With the site address the whole link is about 65 characters, short enough to paste into a post.
- **Why 10 bytes.** The tag only has to stop forgery, not to be a lasting identifier: 80 bits means a guess is right once in 10^24 tries, and a visitor can try only as fast as the page answers. The full 32 bytes would add 28 characters to every link for no gain. The comparison is constant time (`timingSafeEqual`).
- **One spelling.** A token is accepted only if decoding and encoding it again gives the same characters, so a changed character cannot decode to the same card.
- **Signed where the secret lives.** The member's own page signs, on the server, every card they could pick (their numbers are few, so a few dozen tokens at most) and hands the browser the finished tokens. The secret never leaves the server, and the browser cannot sign anything it was not given. Without `WRAPPED_SHARE_SECRET` nothing is signed and the share step says it is not available; every card is then the generic one.
- **Anything else is the generic card, never an error.** A missing, old (the first, unsigned form: `?y=2026&prickles=142`), tampered, truncated or other-year token shows a card with no numbers ("A year of writing at Quill & Cup"), with the same picture size and the same tags, so a pasted link always previews.
- **The secret** is `WRAPPED_SHARE_SECRET` (`config/env-vars.ts`, `.env.example`). It is set in Vercel by the owner before the code that reads it matters. Do not rotate it: cards already shared would turn generic. Tests set a stand-in in `tests/setup.ts`; no test needs the real one.

## Checking a card

The unit tests cover what the networks read (`tests/components/pages/wrapped-share-page.test.tsx` for the tags, `tests/lib/wrapped-card-route.test.ts` for the picture: 200, `image/png`, 1200 by 630 from the file header, under 1 MB, cached for a day; `tests/lib/proxy-wrapped-share.test.ts` for the signed-out access). They do not call a network. After a preview deploy, look at a real card in the networks' own tools:

1. In the preview, open a member's year in review as a member with the flag, tick something and copy the link (Copy link).
2. **Facebook Sharing Debugger** (developers.facebook.com/tools/debug): paste the link, press Debug, then "Scrape Again". Check the picture shows, there is no warning about a relative image or its size, and the title and description are right. The debugger also feeds Threads and Instagram link previews.
3. **LinkedIn Post Inspector** (linkedin.com/post-inspector): paste the link and inspect. LinkedIn keeps a card for a few days, so inspecting again is how you refresh it.
4. **X** no longer previews cards in its validator, so compose a post with the link and look at the card in the composer (you need not send it). **Bluesky** shows the card as you paste the link in the composer.
5. Try the same with the link changed by one character: it must show the generic card, not an error.

Each network keeps its own copy of a card after the first look, so a redesign needs a new scrape in each. Scripting the Facebook step is a TODO (`docs/TODO.md`, "Check share cards in the Facebook debugger from CI or a script").
