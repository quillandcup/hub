// Written by `pnpm gallery:fixtures` from src/lib/gallery/wrapped-personas.ts through the real Wrapped code. Do not edit by hand:
// change the persona, run the command and review the diff (tests/lib/gallery-wrapped-fixtures.test.ts fails on any difference).
import type { WrappedFixture } from "@/lib/gallery/wrapped-fixture";

const fixture = {
  "id": "one-prickle",
  "label": "One prickle",
  "description": "A new member with a single prickle: singular wording, no streak, no favorite day.",
  "now": "2026-12-28T15:00:00.000Z",
  "props": {
    "year": 2026,
    "slides": [
      {
        "kind": "intro",
        "eyebrow": "Your year at Quill & Cup",
        "headline": "Bea, look what you did",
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
        "kind": "prickles",
        "eyebrow": "Showing up",
        "big": "1",
        "unit": "prickle joined",
        "headline": "You showed up",
        "text": "One prickle, one real stretch of writing in good company. Every year of writing starts with one.",
        "tone": "gold"
      },
      {
        "kind": "tenure",
        "eyebrow": "With us",
        "headline": "You joined us this year",
        "text": "You joined in November 2026, and we are so glad you did. Welcome to the table.",
        "tone": "latte",
        "art": {
          "src": "/wrapped/hedgie-glasses.jpg",
          "alt": "Our hedgehog mascot, smiling warmly behind round gold glasses.",
          "frame": "banner"
        }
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
    "available": {
      "prickles": 1
    },
    "shareBooks": []
  }
} satisfies WrappedFixture;

export default fixture;
