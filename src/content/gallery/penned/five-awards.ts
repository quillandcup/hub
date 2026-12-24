// Written by `pnpm gallery:fixtures` from src/lib/gallery/penned-personas.ts through the real Penned code. Do not edit by hand:
// change the persona, run the command and review the diff (tests/lib/gallery-penned-fixtures.test.ts fails on any difference).
import type { PennedFixture } from "@/lib/gallery/penned-fixture";

const fixture = {
  "id": "five-awards",
  "label": "Five awards, one very long name",
  "description": "Five awards, one with a name far longer than a card line: how the awards slide shortens and stacks.",
  "now": "2026-12-28T15:00:00.000Z",
  "props": {
    "year": 2026,
    "slides": [
      {
        "kind": "intro",
        "eyebrow": "Your year at Quill & Cup",
        "headline": "Eve, look what you did",
        "big": "2026",
        "text": "Grab a coffee. Here is your writing year, one prickle at a time.",
        "tone": "berry",
        "art": {
          "src": "/penned/hedgie-face.jpg",
          "alt": "Our hedgehog mascot in round gold glasses, smiling.",
          "frame": "arch"
        }
      },
      {
        "kind": "awards",
        "eyebrow": "Awards · 5 in all",
        "headline": "Look at that shelf!",
        "titles": {
          "items": [
            {
              "text": "Pen Prize",
              "mark": "🏆",
              "detail": "Finalist · for “Whispers of War” · February 2026"
            },
            {
              "text": "The Extraordinarily Dedicated and Wonderfully Generous Hedgie Who Cheered On Every Single…",
              "fullText": "The Extraordinarily Dedicated and Wonderfully Generous Hedgie Who Cheered On Every Single Prickle All Year Long Award",
              "mark": "🏆",
              "detail": "Gold Medal — Historical Fiction… · for “The Remarkably Long Story of a Lighthou…” · March 2026",
              "fullDetail": "Gold Medal — Historical Fiction, Adult Readers, Self-Published Division, Northern Region · for “The Remarkably Long Story of a Lighthouse Keeper Who Never Once Missed a Single Evening” · March 2026"
            },
            {
              "text": "Most Encouraging Hedgie",
              "mark": "🏆",
              "detail": "for “Whispers of War” · May 2026"
            }
          ],
          "more": [
            "Marathon Month",
            "Cheerleader of the Year"
          ],
          "step": 1
        },
        "text": "That is a whole shelf of proof that your writing lands. Take a bow, you earned every one!",
        "tone": "gilt"
      },
      {
        "kind": "tenure",
        "eyebrow": "With us",
        "headline": "Thank you for staying",
        "big": "2",
        "unit": "years",
        "text": "You have been part of Quill & Cup since March 2024. We are so glad you are still here.",
        "tone": "latte",
        "art": {
          "src": "/penned/hedgie-glasses.jpg",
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
          "src": "/penned/hedgie-thumb.jpg",
          "alt": "Our hedgehog mascot, smiling.",
          "frame": "round"
        }
      }
    ],
    "available": {},
    "shareBooks": []
  }
} satisfies PennedFixture;

export default fixture;
