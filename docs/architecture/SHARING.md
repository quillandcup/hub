# Sharing out of the Hub

> **Status:** living. **Last reviewed:** 2026-12-21. Review: yearly. Kept up to date with the code; if it is wrong, fix it.

How a page lets a member send something to a social network or another app: one component, `src/components/ShareButtons.tsx`, with the network addresses in `src/lib/share-links.ts`.

## Using it

```tsx
<ShareButtons url="/s/abc" text="I finished my first draft!" title="My writing year" image={{ src: "/api/card.png", fileName: "my-year.png" }} />
```

- **Only what the page passes is shared.** The component reads nothing of its own. The page decides what may leave the Hub, so a page that shares something personal must pass an address and a picture that are safe for anyone who holds them (the year in review's card is the example: its address carries the numbers, and up to 3 book ids, the member ticked, signed so only the Hub can issue one; when the link is opened, the titles and covers of the chosen books are looked up, and only for books that are public on the Bookshelf; `docs/product/WRAPPED.md`, "Sharing").
- **`url`** is a path or a full address; a path is completed with this site's address in the browser. Only `http` and `https` are accepted; anything else leaves the buttons disabled.
- **What it offers.** The device's own share sheet where there is one (with the picture, if the device can send files, and then without the link, which the picture already shows); Copy link; and a share screen in a new tab for Facebook, X, LinkedIn, Bluesky and Threads.
- **Instagram** has no address that takes a link or a text. With an `image`, its button saves the picture and copies the text, and tells the member what to do next. The text goes without the link, because a link in a caption can't be tapped. `instagramImage` is the picture to save when Instagram needs another shape: it crops a wide picture to a square at first, so the year in review passes a square version (`?shape=square` on the card address). Without an image it is left out.
- **Facebook and LinkedIn take only a link**, not a text, and **X takes a text but no picture**. Their buttons still open the share screen, and also put on the clipboard what the screen can't carry (the text for Facebook and LinkedIn, the picture for X) and say to paste it. If the browser refuses the copy, nothing is said and the screen is as before.
- **`networks`** limits which buttons show.

## Rules

- Icons come from `Icon` (`share`, `link`) and `SocialMark` (the networks' own marks; Bluesky is generated with the others by `pnpm brand-icons:update`). Never an inline `<svg>` here (`.claude/rules/icons.md`).
- Every control carries its own `aria-label` and a `Tooltip`; the outcome ("Link copied.") is announced in a `role="status"` line.
- A new network is one entry in `src/lib/share-links.ts` (`SHARE_NETWORKS`, its label and its address in `shareIntentUrl`), plus its mark if `SocialNetwork` does not have it yet. `tests/lib/share-links.test.ts` pins the encoding.
- Tests: `tests/components/ShareButtons.test.tsx` and `tests/lib/share-links.test.ts`.

## Signed links (the year in review's card)

A card's address is `/wrapped/share?c=<token>`, and its picture is `/api/wrapped/card?c=<token>`. The token (`src/lib/wrapped-share-token.ts`) is a few bytes of the card itself followed by a tag, so a link shows only what the Hub issued for what a member ticked, and nobody can type a card by hand. Nothing has to be stored: the numbers and book ids travel in the link.

- **Format.** One byte with the format version (high four bits, 1 today) and the key index (low four bits), one byte for the year (minus 2000), one byte with a bit per number the card has plus a bit for books, each number as a compact varint, then the books (below), then the first 10 bytes of an HMAC-SHA256 (over a fixed label and every byte before it, the first one included, so the version and key index cannot be altered), all as URL-safe base64 with no padding. A card of two numbers is 22 characters; two numbers and three books is 59; the longest possible one is 87. With the site address the whole link is about 100 characters at most, short enough to paste into a post.
- **Books: ids, not titles.** A member may tick up to 3 of their own public books. The token carries each book's id (`book_` and 12 base58 characters, kept as 9 bytes) after the count, signed with the numbers, so an id cannot be added, swapped or changed without the key. A title is never in the address: a title in a signed link could never be taken back, and the link is posted for good. `member_books` ids are Tier 1 (`docs/decisions/SHORT_IDS_PLAN.md`, `.claude/rules/resource-ids.md`), so an id in a link is allowed.
- **Public books only, looked up when the card is drawn.** The share page and the picture verify the signature, then ask the public Bookshelf's own read (`BookRepository.publicCardBooks`, service role, the same rule as `publicShelf`: live and visibility `public`) for the title and cover image of those ids (`src/lib/wrapped-share-books.ts`). A book that is private or community level, deleted or gone is dropped without a word; with none left the card shows the numbers alone (a card of books alone with none left is the generic card). Nothing but id, title and the cover's library image comes back. The member's page offers a tick only for public books and says "Books you have not made public on the Bookshelf are not listed" when it hides some. **Later privacy changes follow:** a book made private or deleted after a card was shared disappears from it the next time the page or picture is drawn, which is the intended behaviour. Caches bound how long that takes: a card with books is cached for an hour by browsers and the CDN (`Cache-Control: max-age=3600, s-maxage=3600`), so a book made private or a changed cover is gone within an hour of the CDN refreshing; a card of numbers only is cached for a day. Networks and apps that already copied the picture (Facebook, LinkedIn, a post's own image) keep their copy until they scrape again; the Hub cannot reach them.
- **Covers.** A card with books shows each book's cover at book proportions with its title, laid out by how many books and numbers there are (`src/lib/wrapped-card-layout.ts`: none is the numbers card; one book is the hero, its cover about 230 by 345 on the right with the mascot as a small badge on it; two or three are a row of equal covers with the numbers stacked beside; with no numbers the books are centred). The cover is read from our own storage by the cover image's id (`media_assets`, the `book_cover_shelf` rendition the public Bookshelf shows, converted from WebP to PNG with `sharp`, which the media pipeline already uses), never by fetching a web address from a column, so there is no URL to point somewhere else. It is skipped, and the title is drawn in a cover-shaped panel in its place, when the book has no library image, the image is missing, over 2 MB, not a PNG, JPEG or WebP, corrupt, or the lookup takes more than 3 seconds. A cover problem never fails the card or the og:image. Titles are cleaned to what the built-in font can draw (Latin letters, digits and punctuation; an emoji or another script is dropped, and a title with nothing left is not shown), so the image library never fetches an emoji set.
- **Why 10 bytes.** The tag only has to stop forgery, not to be a lasting identifier: 80 bits means a guess is right once in 10^24 tries, and a visitor can try only as fast as the page answers. The full 32 bytes would add 28 characters to every link for no gain. The comparison is constant time (`timingSafeEqual`).
- **One spelling.** A token is accepted only if decoding and encoding it again gives the same bytes, so a changed character cannot decode to the same card. Book ids are distinct, at most 3, and each must be a number a base58 id can be.
- **Signed where the secret lives.** The member's own page signs, on the server, every card they could pick and hands the browser the finished tokens: every choice of numbers, with every choice of up to 3 of their first 6 public books of the year. The secret never leaves the server, and the browser cannot sign anything it was not given. Without a usable key nothing is signed and the share step says it is not available; every card is then the generic one.
- **Anything else is the generic card, never an error.** A missing, tampered, truncated, other-version, other-year or retired-key token shows a card with no numbers ("A year of writing at Quill & Cup"), with the same picture size and the same tags, so a pasted link always previews. A lookup of books that fails shows the numbers without them.

### The key

`WRAPPED_SHARE_SECRET` (`config/env-vars.ts`, `.env.example`) is a comma separated list of up to 16 keys; a single value is a list of one. A key's position is its key index, which every token carries. New links are signed with the last entry; a link is verified with only the key its index names (no other is tried). Keys are hex or base64url (`openssl rand -hex 32`), never with a comma or space inside. An empty entry is a retired key: a link that names it shows the generic card. A list that is missing, empty, longer than 16 or has a character outside the allowed set in an entry fails closed (an unusable entry counts as retired): nothing is signed or accepted, nothing throws. Never reorder the list or remove an entry from the middle: that changes what every later index means. Tests set a one-key stand-in in `tests/setup.ts`; no test needs the real one.

There is no timestamp in the token on purpose. A stateless signature cannot tell a genuine old link from one forged with a leaked key (whoever holds the key can sign any date), so a date would give no protection.

### Rotating the key

Never paste the list anywhere (chat, a ticket, a PR, a log): it is the whole secret. Keep it in the gitignored env file and Vercel only.

- **Routine rotation, no leak.** Append a new key to the end (`old` becomes `old,new`), keep every earlier one: links signed with the old key keep working, and new links use the new key. Edit the value in `.env.prod`, run `pnpm env:sync --only=WRAPPED_SHARE_SECRET`, and deploy: the variable is read at build and start, so it takes a new deploy to apply. Check a link made before and one made after.
- **A key leaked.** Blank its slot and append a new key (`k0,k1,k2` with `k1` leaked becomes `k0,,k2,k3`), run `pnpm env:sync --only=WRAPPED_SHARE_SECRET` and deploy. Every link signed with the leaked key now shows the generic card, genuine or forged alike: the signature cannot tell them apart, and that cost is accepted. Members whose cards went generic share again from their year in review, which signs with the new key. If the last entry is the leaked one, the new key is appended after the blank, so the list never ends in an empty entry.
- **The list holds 16 at most** (the key index is four bits), and a longer one disables sharing (fail closed). Rotations are rare, so that is years away; when the last slot is in use, the way on is a new format version (the high four bits of the first byte) with a fresh list, which is a code change.


## Checking a card

The unit tests cover what the networks read (`tests/components/pages/wrapped-share-page.test.tsx` for the tags, `tests/lib/wrapped-card-route.test.ts` for the picture: 200, `image/png`, 1200 by 630 from the file header, under 1 MB, cached for a day; `tests/lib/proxy-wrapped-share.test.ts` for the signed-out access). They do not call a network. After a preview deploy, look at a real card in the networks' own tools:

1. In the preview, open a member's year in review as a member with the flag, tick something and copy the link (Copy link).
2. **Facebook Sharing Debugger** (developers.facebook.com/tools/debug): paste the link, press Debug, then "Scrape Again". Check the picture shows, there is no warning about a relative image or its size, and the title and description are right. The debugger also feeds Threads and Instagram link previews.
3. **LinkedIn Post Inspector** (linkedin.com/post-inspector): paste the link and inspect. LinkedIn keeps a card for a few days, so inspecting again is how you refresh it.
4. **X** no longer previews cards in its validator, so compose a post with the link and look at the card in the composer (you need not send it). **Bluesky** shows the card as you paste the link in the composer.
5. Try the same with the link changed by one character: it must show the generic card, not an error.

Each network keeps its own copy of a card after the first look, so a redesign needs a new scrape in each. Scripting the Facebook step is a TODO (`docs/TODO.md`, "Check share cards in the Facebook debugger from CI or a script").
