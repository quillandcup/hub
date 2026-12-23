// Written by `pnpm gallery:fixtures` from src/lib/gallery/penned-personas.ts through the real Penned code. Do not edit by hand:
// change the persona, run the command and review the diff (tests/lib/gallery-penned-fixtures.test.ts fails on any difference).
import type { PennedFixture } from "@/lib/gallery/penned-fixture";

const fixture = {
  "id": "big-year",
  "label": "Big year",
  "description": "Hundreds of prickles, a streak across the whole year, hosting, three books, several awards, retreats and a program.",
  "now": "2026-12-28T15:00:00.000Z",
  "props": {
    "year": 2026,
    "slides": [
      {
        "kind": "intro",
        "eyebrow": "Your year at Quill & Cup",
        "headline": "Ada, look what you did",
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
        "kind": "prickles",
        "eyebrow": "Showing up",
        "big": "257",
        "unit": "prickles joined",
        "headline": "The table was lucky to have you!",
        "text": "You showed up and wrote. That is a lot of coffee, and a lot of words in the world because of you.",
        "tone": "gold"
      },
      {
        "kind": "rhythm",
        "eyebrow": "Your rhythm",
        "headline": "Thursdays are your most common day",
        "big": "Thursday",
        "text": "Your prickles most often started around 11 AM Eastern. That is when you most often sit down to write.",
        "chart": {
          "kind": "weekdays",
          "days": [
            {
              "label": "Sun",
              "count": 0,
              "favorite": false
            },
            {
              "label": "Mon",
              "count": 51,
              "favorite": false
            },
            {
              "label": "Tue",
              "count": 51,
              "favorite": false
            },
            {
              "label": "Wed",
              "count": 51,
              "favorite": false
            },
            {
              "label": "Thu",
              "count": 52,
              "favorite": true
            },
            {
              "label": "Fri",
              "count": 52,
              "favorite": false
            },
            {
              "label": "Sat",
              "count": 0,
              "favorite": false
            }
          ],
          "caption": "Prickles by day of the week",
          "alt": "Prickles by day of the week: Sunday 0, Monday 51, Tuesday 51, Wednesday 51, Thursday 52, Friday 52, Saturday 0. Your favorite is Thursday."
        },
        "tone": "sage"
      },
      {
        "kind": "streak",
        "eyebrow": "Staying steady",
        "headline": "Your longest streak",
        "big": "52",
        "unit": "weeks in a row",
        "text": "Hedgehogs hibernate; you did not. The whole year of showing up, every single week.",
        "chart": {
          "kind": "weeks",
          "cells": [
            2,
            2,
            2,
            2,
            2,
            2,
            2,
            2,
            2,
            2,
            2,
            2,
            2,
            2,
            2,
            2,
            2,
            2,
            2,
            2,
            2,
            2,
            2,
            2,
            2,
            2,
            2,
            2,
            2,
            2,
            2,
            2,
            2,
            2,
            2,
            2,
            2,
            2,
            2,
            2,
            2,
            2,
            2,
            2,
            2,
            2,
            2,
            2,
            2,
            2,
            2,
            2,
            0
          ],
          "caption": "Every week of your year so far. A week counts once you join a prickle in it. The big dots are your longest run.",
          "alt": "Your year in weeks: you joined a prickle in 52 of 53 weeks so far. Your longest run, 52 weeks in a row, is marked."
        },
        "tone": "espresso"
      },
      {
        "kind": "hosting",
        "eyebrow": "Holding the room",
        "headline": "You held the room",
        "big": "52",
        "unit": "prickles hosted",
        "text": "Thank you for opening the room and keeping it warm. Hosts like you keep this place going.",
        "tone": "rose"
      },
      {
        "kind": "writing",
        "eyebrow": "On the page",
        "headline": "Every one of them counts",
        "big": "154,200",
        "unit": "words",
        "text": "Over 12 days, all of it went into The Lighthouse Letters. All told, that is a long novel's worth of words.",
        "tone": "cream"
      },
      {
        "kind": "finished",
        "eyebrow": "THE END",
        "headline": "Look at you, finishing things",
        "big": "2",
        "unit": "finish lines",
        "text": "You wrote THE END and got a manuscript ready to publish. THE END really is the best two words in the English language.",
        "tone": "plum"
      },
      {
        "kind": "published",
        "eyebrow": "Published · 3 books",
        "headline": "Your books are out in the world",
        "titles": {
          "items": [
            {
              "text": "The Lighthouse Letters",
              "cover": null
            },
            {
              "text": "Salt and Ink",
              "cover": null
            },
            {
              "text": "A Quiet Orchard",
              "cover": null
            }
          ],
          "more": [],
          "step": 3
        },
        "text": "You wrote them, you finished them and you put them in readers' hands. Those books were not in the world before you made them, and now they are.",
        "tone": "gold"
      },
      {
        "kind": "retreats",
        "eyebrow": "Retreats, programs and courses · 4 in all",
        "headline": "You showed up for the big things",
        "text": "1 in-person retreat and 1 virtual retreat. You also finished the Memoir Sprint and said yes to the Plotting a Mystery. Every Finisher starts with a yes like that one.",
        "badges": {
          "items": [
            {
              "name": "Spring Retreat",
              "icon": "🌷",
              "category": "retreat"
            },
            {
              "name": "Autumn Online Retreat",
              "icon": "🍂",
              "category": "retreat"
            },
            {
              "name": "Memoir Sprint",
              "icon": "✍️",
              "category": "course"
            },
            {
              "name": "Plotting a Mystery",
              "icon": "📚",
              "category": "course"
            }
          ],
          "more": []
        },
        "tone": "dusk"
      },
      {
        "kind": "badges",
        "badges": {
          "items": [
            {
              "name": "Steady Hands",
              "icon": "🏅",
              "category": "community"
            },
            {
              "name": "Early Bird",
              "icon": "🌅",
              "category": "community"
            }
          ],
          "more": []
        },
        "eyebrow": "Shiny things · 2 badges",
        "headline": "Something to be proud of",
        "text": "Every one of these was earned by you. Well earned!",
        "tone": "mist"
      },
      {
        "kind": "awards",
        "eyebrow": "Awards · 4 in all",
        "headline": "Look at that shelf",
        "titles": {
          "items": [
            {
              "text": "Pen Prize",
              "mark": "🏆",
              "detail": "Finalist · for “The Lighthouse Letters” · March 2026"
            },
            {
              "text": "Most Encouraging Hedgie",
              "mark": "🏆",
              "detail": "for “Salt and Ink” · April 2026"
            },
            {
              "text": "Marathon Month",
              "mark": "🏆",
              "detail": "Gold Medal — Memoir · for “Salt and Ink” · May 2026"
            }
          ],
          "more": [
            "Cheerleader of the Year"
          ],
          "step": 2
        },
        "text": "That is a whole shelf of proof that your writing lands. Take a bow, you earned every one!",
        "tone": "gilt"
      },
      {
        "kind": "tenure",
        "eyebrow": "With us",
        "headline": "Thank you for staying",
        "big": "3",
        "unit": "years",
        "text": "You have been part of Quill & Cup since February 2023. We are so glad you are still here.",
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
    "available": {
      "prickles": 257,
      "streak": 52,
      "hosted": 52,
      "words": 154200,
      "badges": 39,
      "finished": 2
    },
    "shareBooks": [
      {
        "id": "book_AAAAAAAAAAA1",
        "title": "The Lighthouse Letters",
        "isPublic": true
      },
      {
        "id": "book_AAAAAAAAAAA2",
        "title": "Salt and Ink",
        "isPublic": true
      },
      {
        "id": "book_AAAAAAAAAAA3",
        "title": "A Quiet Orchard",
        "isPublic": false
      }
    ]
  }
} satisfies PennedFixture;

export default fixture;
