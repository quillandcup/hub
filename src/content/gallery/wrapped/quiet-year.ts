// Written by `pnpm gallery:fixtures` from src/lib/gallery/wrapped-personas.ts through the real Wrapped code. Do not edit by hand:
// change the persona, run the command and review the diff (tests/lib/gallery-wrapped-fixtures.test.ts fails on any difference).
import type { WrappedFixture } from "@/lib/gallery/wrapped-fixture";

const fixture = {
  "id": "quiet-year",
  "label": "Quiet year",
  "description": "Nothing to count this year: the gentle fallback slide instead of the highlights.",
  "now": "2026-12-28T15:00:00.000Z",
  "props": {
    "year": 2026,
    "slides": [
      {
        "kind": "intro",
        "eyebrow": "Your year at Quill & Cup",
        "headline": "Cleo, look what you did",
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
        "kind": "tenure",
        "eyebrow": "With us",
        "headline": "Thank you for staying",
        "big": "4",
        "unit": "years",
        "text": "You have been part of Quill & Cup since June 2022. We are so glad you are still here.",
        "tone": "latte",
        "art": {
          "src": "/wrapped/hedgie-glasses.jpg",
          "alt": "Our hedgehog mascot, smiling warmly behind round gold glasses.",
          "frame": "banner"
        }
      },
      {
        "kind": "quiet",
        "eyebrow": "A quieter year",
        "headline": "Not every year is loud",
        "text": "Your 2026 may have happened somewhere the Hub cannot see, and that is perfectly fine. Writing happens in many places, and life comes first. Your seat is still here whenever you want it.",
        "tone": "mist",
        "art": {
          "src": "/wrapped/hedgie-face.jpg",
          "alt": "Our hedgehog mascot, smiling kindly.",
          "frame": "arch"
        }
      }
    ],
    "available": {},
    "shareBooks": []
  }
} satisfies WrappedFixture;

export default fixture;
