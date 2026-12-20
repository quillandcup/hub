# Sharing out of the Hub

> **Status:** living. **Last reviewed:** 2026-12-20. Review: yearly. Kept up to date with the code; if it is wrong, fix it.

How a page lets a member send something to a social network or another app: one component, `src/components/ShareButtons.tsx`, with the network addresses in `src/lib/share-links.ts`.

## Using it

```tsx
<ShareButtons url="/s/abc" text="I finished my first draft!" title="My writing year" image={{ src: "/api/card.png", fileName: "my-year.png" }} />
```

- **Only what the page passes is shared.** The component reads nothing of its own. The page decides what may leave the Hub, so a page that shares something personal must pass an address and a picture that are safe for anyone who holds them (the year in review's card is the example: its address carries only the numbers the member ticked, so nothing is looked up when the link is opened; `docs/product/WRAPPED.md`, "Sharing").
- **`url`** is a path or a full address; a path is completed with this site's address in the browser. Only `http` and `https` are accepted; anything else leaves the buttons disabled.
- **What it offers.** The device's own share sheet where there is one (with the picture, if the device can send files); Copy link; and a share screen in a new tab for Facebook, X, LinkedIn, Bluesky and Threads.
- **Instagram** has no address that takes a link or a text. With an `image`, its button saves the picture and copies the text, and tells the member what to do next. Without an image it is left out.
- **`networks`** limits which buttons show.

## Rules

- Icons come from `Icon` (`share`, `link`) and `SocialMark` (the networks' own marks; Bluesky is generated with the others by `pnpm brand-icons:update`). Never an inline `<svg>` here (`.claude/rules/icons.md`).
- Every control carries its own `aria-label` and a `Tooltip`; the outcome ("Link copied.") is announced in a `role="status"` line.
- A new network is one entry in `src/lib/share-links.ts` (`SHARE_NETWORKS`, its label and its address in `shareIntentUrl`), plus its mark if `SocialNetwork` does not have it yet. `tests/lib/share-links.test.ts` pins the encoding.
- Tests: `tests/components/ShareButtons.test.tsx` and `tests/lib/share-links.test.ts`.
