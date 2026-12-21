// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import WrappedStory, { CARD_HEIGHT } from "@/app/(member)/wrapped/WrappedStory";
import { buildSlides, computeWrapped, type SlideKind, type WrappedInput } from "@/lib/wrapped";
import { availableShareStats } from "@/lib/wrapped-share";

afterEach(cleanup);

const weekly = Array.from({ length: 51 }, (_, i) => new Date(Date.UTC(2026, 0, 1 + i * 7, 15)).toISOString());

// A year with something for every kind of slide, in its longest forms: a streak with the so-far line and a strip, three projects, three books with covers, many badges, a long award name.
const full: WrappedInput = {
  year: 2026,
  now: new Date("2026-12-20T15:00:00Z"),
  firstJoinedAt: "2020-03-10",
  attendance: weekly.map((t, i) => ({ prickleId: `p${i}`, joinTime: t, prickleStartTime: t, typeName: "Writing" })),
  hostedPrickleIds: ["p0", "p1"],
  entries: ["a", "b", "c"].map((p, i) => ({ project_id: p, entry_date: `2026-04-0${i + 1}`, measure: "words", mode: "delta", amount: 30_000 })),
  projectTitles: new Map([["a", "A Long Working Title For Ada Example's Novel"], ["b", "Second Project"], ["c", "Third"]]),
  badges: ["Island Retreat 2026 in the Mountains", "Spring Retreat", "Autumn Retreat", "Winter Retreat Online", "Summer Retreat Online"].map((name, i) => ({ name, icon: "🏝️", category: "retreat", setting: null, firstAwardedAt: `2026-0${i + 1}-10`, lastAwardedAt: `2026-0${i + 1}-10` })),
  milestones: [{ kind: "the_end", status: "confirmed", achievedOn: "2026-03-01" }],
  awards: [{ award_name: "The Extraordinary Excellence in Community Encouragement Award", award_date: "2026-05-01" }],
  programs: [],
  courses: [],
  books: ["The Extraordinarily Long Adventures of Ada Example and the Lighthouse Keeper Who Never Slept", "Second Book Example", "Third Book"].map((title, i) => ({ title, publishedDate: `2026-0${i + 2}-01`, coverUrl: `/covers/${i}.jpg` })),
};

const slidesFor = (input: WrappedInput) => {
  const w = computeWrapped(input);
  return { slides: buildSlides(w, "Ada"), available: availableShareStats(w) };
};

const renderAt = (slides: ReturnType<typeof slidesFor>["slides"], available: ReturnType<typeof slidesFor>["available"], index: number) => {
  cleanup();
  render(<WrappedStory year={2026} slides={slides} available={available} cards={{}} initialIndex={index} />);
  return screen.getByRole("group", { name: new RegExp(`^${index + 1} of `) });
};

const SCROLLING = /(^|\s)(overflow-(y-)?(auto|scroll)|overflow-scroll)(\s|$)/;

describe("every card is the same height", () => {
  const { slides, available } = slidesFor(full);
  const quiet = slidesFor({ ...full, attendance: [], hostedPrickleIds: [], entries: [], badges: [], milestones: [], awards: [], books: [], firstJoinedAt: null });

  it("covers every kind of slide", () => {
    const kinds = new Set<SlideKind>([...slides, ...quiet.slides].map((s) => s.kind));
    expect([...kinds].sort()).toEqual(["awards", "finished", "hosting", "intro", "prickles", "published", "quiet", "retreats", "rhythm", "share", "streak", "tenure", "writing"].sort());
  });

  it("gives each slide but the share step one fixed height, never a minimum", () => {
    for (const set of [slides, quiet.slides]) {
      set.forEach((slide, i) => {
        const card = renderAt(set, set === slides ? available : {}, i);
        if (slide.kind === "share") {
          // The share step holds a list, a picture and buttons: it takes what it needs and the page scrolls.
          expect(card.className, slide.kind).not.toContain(CARD_HEIGHT);
          expect(card.className, slide.kind).not.toMatch(/(^|\s)(min-)?h-/);
        } else {
          expect(card.className, slide.kind).toContain(CARD_HEIGHT);
          expect(card.className, slide.kind).not.toMatch(/(^|\s)min-h-/);
        }
      });
    }
  });

  it("uses one height class that follows the window and has a ceiling", () => {
    expect(CARD_HEIGHT).toMatch(/^h-\[clamp\(\d+rem,calc\(100svh-\d+rem\),\d+rem\)\]$/);
  });

  it("scrolls nothing inside the card: every slide's content has to fit", () => {
    for (const set of [slides, quiet.slides]) {
      set.forEach((_, i) => {
        const card = renderAt(set, set === slides ? available : {}, i);
        for (const el of [card, ...Array.from(card.querySelectorAll("*"))]) expect(el.getAttribute("class") ?? "", `${set[i].kind}: ${el.tagName}`).not.toMatch(SCROLLING);
      });
    }
  });
});
