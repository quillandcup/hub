// Written by `pnpm gallery:fixtures` from src/lib/gallery/wrapped-personas.ts through the real Wrapped code. Do not edit by hand:
// change the persona, run the command and review the diff (tests/lib/gallery-wrapped-fixtures.test.ts fails on any difference).
import type { WrappedFixture } from "@/lib/gallery/wrapped-fixture";

const fixture = {
  "id": "one-book",
  "label": "One book",
  "description": "A year whose one highlight is a published book, with its cover slot and a book to tick on the share step.",
  "now": "2026-12-28T15:00:00.000Z",
  "props": {
    "year": 2026,
    "slides": [
      {
        "kind": "intro",
        "eyebrow": "Your year at Quill & Cup",
        "headline": "Dot, look what you did",
        "big": "2026",
        "text": "Grab a coffee. Here is your writing year, one prickle at a time.",
        "tone": "berry",
        "art": {
          "src": "/wrapped/hedgie-face.jpg",
          "alt": "Our hedgehog mascot in round gold glasses, smiling.",
          "frame": "arch"
        }
      },
      {
        "kind": "published",
        "eyebrow": "Published",
        "headline": "Your book is out in the world",
        "titles": {
          "items": [
            {
              "text": "Ada's Debut",
              "cover": null
            }
          ],
          "more": [],
          "step": 4
        },
        "text": "You wrote it, you finished it and you put it in readers' hands. That book was not in the world before you made it, and now it is.",
        "tone": "gold"
      },
      {
        "kind": "share",
        "eyebrow": "That was your year",
        "headline": "Thank you for writing with us",
        "text": "Want to show it off? Pick the numbers you like and share a card. Nothing goes anywhere unless you choose it.",
        "tone": "night",
        "art": {
          "src": "/wrapped/hedgie-thumb.jpg",
          "alt": "Our hedgehog mascot, smiling.",
          "frame": "round"
        }
      }
    ],
    "available": {},
    "shareBooks": [
      {
        "id": "book_AAAAAAAAAAB1",
        "title": "Ada's Debut",
        "isPublic": true
      }
    ]
  }
} satisfies WrappedFixture;

export default fixture;
