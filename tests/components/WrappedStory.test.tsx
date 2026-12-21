// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import WrappedStory from "@/app/(member)/wrapped/WrappedStory";
import { buildSlides, computeWrapped } from "@/lib/wrapped";
import { availableShareStats } from "@/lib/wrapped-share";
import { signAllCards, signShareCard } from "@/lib/wrapped-share-token";

const wrapped = computeWrapped({
  year: 2026,
  now: new Date("2026-12-20T15:00:00Z"),
  firstJoinedAt: "2024-03-10",
  attendance: ["2026-04-06", "2026-04-13", "2026-04-20"].map((d, i) => ({ prickleId: `p${i}`, joinTime: `${d}T14:00:00Z`, prickleStartTime: `${d}T14:00:00Z`, typeName: "Writing" })),
  hostedPrickleIds: [],
  entries: [{ project_id: "a", entry_date: "2026-04-06", measure: "words", mode: "delta", amount: 1200 }],
  projectTitles: new Map([["a", "Ada's Novel"]]),
  badges: [],
  milestones: [],
  awards: [],
});
const slides = buildSlides(wrapped, "Ada");
const available = availableShareStats(wrapped);
const cardsWith = (fields: Partial<Record<"prickles" | "streak" | "words", number>>) => signShareCard({ year: 2026, stats: fields })!;

beforeEach(() => {
  vi.stubEnv("WRAPPED_SHARE_SECRET", "story-test-secret");
  Object.defineProperty(navigator, "clipboard", { value: { writeText: vi.fn().mockResolvedValue(undefined) }, configurable: true });
});
afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});

const renderStory = (cards: Record<string, string> = signAllCards(2026, available)) => render(<WrappedStory year={2026} slides={slides} available={available} cards={cards} />);
const headline = () => screen.getByRole("heading", { level: 2 }).textContent;

describe("WrappedStory", () => {
  it("starts on the greeting and says where the member is", () => {
    renderStory();
    expect(headline()).toBe("Ada, look what you did");
    expect(screen.getByRole("group", { name: `1 of ${slides.length}` })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Back" })).toBeDisabled();
  });

  it("moves with Next and Back, and stops at the ends", async () => {
    renderStory();
    await userEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(headline()).toBe("You pulled up a chair");
    await userEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(headline()).toBe("Ada, look what you did");
    for (let i = 0; i < slides.length; i++) if (!screen.getByRole("button", { name: "Next" }).hasAttribute("disabled")) await userEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByRole("button", { name: "Next" })).toBeDisabled();
    expect(headline()).toBe("Thank you for writing with us");
  });

  it("moves with the arrow keys, Home and End when the story has focus, and leaves other keys alone", async () => {
    renderStory();
    screen.getByRole("region", { name: "Your 2026 in review" }).focus();
    await userEvent.keyboard("{ArrowRight}");
    expect(headline()).toBe("You pulled up a chair");
    await userEvent.keyboard("{ArrowLeft}");
    expect(headline()).toBe("Ada, look what you did");
    await userEvent.keyboard("{End}");
    expect(headline()).toBe("Thank you for writing with us");
    await userEvent.keyboard("{Home}");
    expect(headline()).toBe("Ada, look what you did");
    await userEvent.keyboard("a");
    expect(headline()).toBe("Ada, look what you did");
  });

  it("does not take the arrow keys from a control inside a slide", async () => {
    renderStory();
    screen.getByRole("region", { name: "Your 2026 in review" }).focus();
    await userEvent.keyboard("{End}");
    screen.getByRole("checkbox", { name: /Prickles I joined/ }).focus();
    await userEvent.keyboard("{ArrowLeft}");
    expect(headline()).toBe("Thank you for writing with us");
  });

  describe("the share step", () => {
    async function openShare() {
      renderStory();
      await userEvent.click(screen.getByRole("button", { name: "Next" }));
      screen.getByRole("region", { name: "Your 2026 in review" }).focus();
      await userEvent.keyboard("{End}");
    }

    it("ticks only prickles and streak at first: words and the rest are opt in", async () => {
      await openShare();
      expect(screen.getByRole("checkbox", { name: /Prickles I joined/ })).toBeChecked();
      expect(screen.getByRole("checkbox", { name: /Words I logged/ })).not.toBeChecked();
      const card = screen.getByRole("img", { name: /Your card/ });
      expect(card.getAttribute("src")).toBe(`/api/wrapped/card?c=${cardsWith({ prickles: 3, streak: 3 })}`);
      expect(card.getAttribute("alt")).not.toMatch(/words/);
    });

    it("puts a number on the card only when the member ticks it, and takes it off when they untick", async () => {
      await openShare();
      await userEvent.click(screen.getByRole("checkbox", { name: /Words I logged/ }));
      expect(screen.getByRole("img", { name: /Your card/ }).getAttribute("src")).toBe(`/api/wrapped/card?c=${cardsWith({ prickles: 3, streak: 3, words: 1200 })}`);
      await userEvent.click(screen.getByRole("checkbox", { name: /Words I logged/ }));
      expect(screen.getByRole("img", { name: /Your card/ }).getAttribute("src")).toBe(`/api/wrapped/card?c=${cardsWith({ prickles: 3, streak: 3 })}`);
    });

    it("offers sharing only with something ticked, and never names a project or the member", async () => {
      await openShare();
      expect(screen.getByRole("button", { name: "Copy link" })).toBeInTheDocument();
      await userEvent.click(screen.getByRole("checkbox", { name: /Prickles I joined/ }));
      await userEvent.click(screen.getByRole("checkbox", { name: /My longest streak/ }));
      expect(screen.queryByRole("img", { name: /Your card/ })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Copy link" })).not.toBeInTheDocument();
      expect(screen.getByText(/Nothing is shared until you use a share button/)).toBeInTheDocument();
      expect(document.body.innerHTML).not.toContain("Ada&#x27;s Novel");
    });

    it("carries no plain number in the address, only the Hub's signed token", async () => {
      await openShare();
      expect(screen.getByRole("img", { name: /Your card/ }).getAttribute("src")).not.toMatch(/prickles=|streak=|y=2026/);
    });

    it("offers no sharing at all when links cannot be signed, and says so", async () => {
      vi.stubEnv("WRAPPED_SHARE_SECRET", "");
      renderStory(signAllCards(2026, available));
      await userEvent.click(screen.getByRole("button", { name: "Next" }));
      screen.getByRole("region", { name: "Your 2026 in review" }).focus();
      await userEvent.keyboard("{End}");
      expect(screen.getByText(/not available right now/)).toBeInTheDocument();
      expect(screen.queryByRole("img", { name: /Your card/ })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Copy link" })).not.toBeInTheDocument();
    });

    it("copies a link that carries just the ticked numbers", async () => {
      await openShare();
      await userEvent.click(screen.getByRole("button", { name: "Copy link" }));
      expect(navigator.clipboard.writeText).toHaveBeenCalledWith(`${window.location.origin}/wrapped/share?c=${cardsWith({ prickles: 3, streak: 3 })}`);
    });
  });
});

// A full year, so every kind of slide is on screen at least once.
const richYear = computeWrapped({
  year: 2026,
  now: new Date("2026-12-20T15:00:00Z"),
  firstJoinedAt: "2024-03-10",
  attendance: ["2026-04-06", "2026-04-13", "2026-04-20", "2026-04-14"].map((d, i) => ({ prickleId: `p${i}`, joinTime: `${d}T14:00:00Z`, prickleStartTime: `${d}T14:00:00Z`, typeName: "Writing" })),
  hostedPrickleIds: ["p0", "p1"],
  entries: [{ project_id: "a", entry_date: "2026-04-06", measure: "words", mode: "delta", amount: 1200 }],
  projectTitles: new Map([["a", "Ada's Novel"]]),
  badges: [{ name: "Early Bird", firstAwardedAt: "2026-05-01", lastAwardedAt: "2026-05-01" }],
  milestones: [{ kind: "the_end", status: "confirmed", achievedOn: "2026-05-01" }],
  awards: [{ award_name: "Pen Prize", award_date: "2026-04-01" }],
});
const richSlides = buildSlides(richYear, "Ada");
const richAvailable = availableShareStats(richYear);

function stubMotion(reduce: boolean) {
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: reduce && query.includes("reduce"), media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
}
const heroOf = (container: HTMLElement) => container.querySelector("[data-hero]");

describe("each slide kind", () => {
  beforeEach(() => stubMotion(true));
  afterEach(() => vi.unstubAllGlobals());

  it("covers every kind of slide the builder can make", () => {
    expect(richSlides.map((s) => s.kind)).toEqual(["intro", "prickles", "rhythm", "streak", "hosting", "writing", "finished", "badges", "awards", "tenure", "share"]);
  });

  it.each(richSlides.map((s, i) => [s.kind, i] as const))("%s shows its eyebrow, headline, text, big figure and colors", (_kind, i) => {
    const slide = richSlides[i];
    const { container } = render(<WrappedStory year={2026} slides={richSlides} available={richAvailable} cards={signAllCards(2026, richAvailable)} initialIndex={i} />);
    expect(headline()).toBe(slide.headline);
    expect(screen.getByText(slide.eyebrow)).toBeInTheDocument();
    expect(screen.getByText(slide.text)).toBeInTheDocument();
    expect(screen.getByRole("group", { name: `${i + 1} of ${richSlides.length}` })).toHaveAttribute("data-tone", slide.tone);
    const hero = heroOf(container);
    if (slide.big) {
      expect(hero?.textContent).toContain(slide.big);
      expect(hero?.querySelector(".sr-only")?.textContent).toBe(slide.big);
      if (slide.unit) expect(screen.getByText(slide.unit)).toBeInTheDocument();
    } else {
      expect(hero).toBeNull();
    }
  });

  it("opens on the first slide for an index out of range, and on the last for one too far", () => {
    const { unmount } = render(<WrappedStory year={2026} slides={richSlides} available={richAvailable} cards={{}} initialIndex={-4} />);
    expect(headline()).toBe(richSlides[0].headline);
    unmount();
    render(<WrappedStory year={2026} slides={richSlides} available={richAvailable} cards={{}} initialIndex={99} />);
    expect(headline()).toBe("Thank you for writing with us");
  });

  it("gives each kind of slide its own colors", () => {
    const tones = new Set<string>();
    for (let i = 0; i < richSlides.length; i++) {
      const { unmount } = render(<WrappedStory year={2026} slides={richSlides} available={richAvailable} cards={{}} initialIndex={i} />);
      tones.add(screen.getByRole("group", { name: /^\d+ of \d+$/ }).className);
      unmount();
    }
    expect(tones.size).toBeGreaterThanOrEqual(8);
  });

  it("puts the mascot on the greeting (arch), the tenure (banner) and the thank-you (round), each with a description", () => {
    const art = (i: number) => {
      const { unmount, container } = render(<WrappedStory year={2026} slides={richSlides} available={richAvailable} cards={{}} initialIndex={i} />);
      const img = container.querySelector("img[src^='/wrapped/']");
      const out = { src: img?.getAttribute("src"), alt: img?.getAttribute("alt") };
      unmount();
      return out;
    };
    expect(art(0)).toEqual({ src: "/wrapped/hedgie-face.jpg", alt: richSlides[0].art?.alt });
    expect(art(9).src).toBe("/wrapped/hedgie-glasses.jpg");
    expect(art(10).src).toBe("/wrapped/hedgie-thumb.jpg");
    expect(art(1).src).toBeUndefined();
  });

  it("draws no picture when a slide has no art, and is still finished", () => {
    const bare = richSlides.map((s) => ({ ...s, art: undefined }));
    const { container } = render(<WrappedStory year={2026} slides={bare} available={richAvailable} cards={{}} />);
    expect(container.querySelector("img")).toBeNull();
    expect(headline()).toBe(bare[0].headline);
  });
});

describe("the charts", () => {
  beforeEach(() => stubMotion(true));
  afterEach(() => vi.unstubAllGlobals());

  it("says the rhythm chart in words, and shows every day with its count", () => {
    const i = richSlides.findIndex((s) => s.kind === "rhythm");
    render(<WrappedStory year={2026} slides={richSlides} available={richAvailable} cards={{}} initialIndex={i} />);
    const chart = screen.getByRole("img", { name: /^Prickles by day of the week: Sunday 0, Monday 3, Tuesday 1/ });
    expect(chart.getAttribute("aria-label")).toMatch(/Your favorite is Monday\.$/);
    expect(chart.textContent).toContain("Mon");
    expect(chart.textContent).toContain("Sat");
    expect(screen.getByText("Prickles by day of the week")).toBeInTheDocument();
  });

  it("says the streak strip in words, with a dot for every week and the longest run apart by size", () => {
    const i = richSlides.findIndex((s) => s.kind === "streak");
    render(<WrappedStory year={2026} slides={richSlides} available={richAvailable} cards={{}} initialIndex={i} />);
    const chart = screen.getByRole("img", { name: /^Your year in weeks: you joined a prickle in 3 of \d+ weeks\. Your longest run, 3 weeks in a row, is marked\.$/ });
    const dots = chart.querySelectorAll("span > span");
    expect(dots.length).toBeGreaterThan(40);
    expect(chart.querySelectorAll("span > span.h-full")).toHaveLength(3);
    expect(screen.getByText(/The big dots are your longest run/)).toBeInTheDocument();
  });

  it("has no chart on a slide that has none", () => {
    render(<WrappedStory year={2026} slides={richSlides} available={richAvailable} cards={{}} initialIndex={1} />);
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
  });
});

describe("tapping and the progress bar", () => {
  beforeEach(() => stubMotion(true));
  afterEach(() => vi.unstubAllGlobals());
  const tap = (which: "back" | "next") => document.querySelector<HTMLButtonElement>(`[data-tap='${which}']`)!;

  it("moves on a tap on the right of the card and back on the left, and does not leave the ends", async () => {
    render(<WrappedStory year={2026} slides={richSlides} available={richAvailable} cards={{}} />);
    await userEvent.click(tap("back"));
    expect(headline()).toBe(richSlides[0].headline);
    await userEvent.click(tap("next"));
    expect(headline()).toBe(richSlides[1].headline);
    await userEvent.click(tap("back"));
    expect(headline()).toBe(richSlides[0].headline);
  });

  it("keeps the tap areas out of the tab order and the screen reader's way, since the buttons below do the same", () => {
    render(<WrappedStory year={2026} slides={richSlides} available={richAvailable} cards={{}} />);
    expect(tap("next")).toHaveAttribute("tabindex", "-1");
    expect(tap("next")).toHaveAttribute("aria-hidden", "true");
    expect(screen.getByRole("button", { name: "Next" })).toBeInTheDocument();
    expect(screen.getByText(`1 of ${richSlides.length}`)).toBeInTheDocument();
  });

  it("leaves the share slide's own controls alone: no tap areas over them", () => {
    render(<WrappedStory year={2026} slides={richSlides} available={richAvailable} cards={{}} initialIndex={richSlides.length - 1} />);
    expect(document.querySelector("[data-tap]")).toBeNull();
  });

  it("draws one bar segment per slide, those so far lit", () => {
    const { container } = render(<WrappedStory year={2026} slides={richSlides} available={richAvailable} cards={{}} initialIndex={2} />);
    const segments = [...container.querySelectorAll("ol > li")];
    expect(segments).toHaveLength(richSlides.length);
    expect(segments.filter((s) => s.className.includes("opacity-100"))).toHaveLength(3);
  });
});

describe("motion", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("shows the final number at once for someone who asked for less motion", () => {
    stubMotion(true);
    const raf = vi.fn();
    vi.stubGlobal("requestAnimationFrame", raf);
    const { container } = render(<WrappedStory year={2026} slides={richSlides} available={richAvailable} cards={{}} initialIndex={5} />);
    expect(heroOf(container)?.querySelector("[aria-hidden]")?.textContent).toBe("1,200");
    expect(raf).not.toHaveBeenCalled();
  });

  it("shows the final number where motion cannot be asked about at all", () => {
    vi.stubGlobal("matchMedia", undefined);
    const { container } = render(<WrappedStory year={2026} slides={richSlides} available={richAvailable} cards={{}} initialIndex={1} />);
    expect(heroOf(container)?.querySelector("[aria-hidden]")?.textContent).toBe("4");
  });

  it("counts up from zero when motion is fine, ends on the real number, and says only the real number to a screen reader", () => {
    stubMotion(false);
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => frames.push(cb));
    vi.stubGlobal("cancelAnimationFrame", vi.fn());
    const { container } = render(<WrappedStory year={2026} slides={richSlides} available={richAvailable} cards={{}} initialIndex={5} />);
    const shown = () => heroOf(container)?.querySelector("[aria-hidden]")?.textContent;
    expect(shown()).toBe("0");
    expect(heroOf(container)?.querySelector(".sr-only")?.textContent).toBe("1,200");
    act(() => frames.shift()?.(1000));
    act(() => frames.shift()?.(1550));
    const middle = Number((shown() ?? "").replace(/,/g, ""));
    expect(middle).toBeGreaterThan(0);
    expect(middle).toBeLessThan(1200);
    act(() => frames.shift()?.(5000));
    expect(shown()).toBe("1,200");
    expect(frames).toHaveLength(0);
  });

  it("does not count a year up, only a count", () => {
    stubMotion(false);
    const raf = vi.fn();
    vi.stubGlobal("requestAnimationFrame", raf);
    const { container } = render(<WrappedStory year={2026} slides={richSlides} available={richAvailable} cards={{}} />);
    expect(heroOf(container)?.querySelector("[aria-hidden]")?.textContent).toBe("2026");
    expect(raf).not.toHaveBeenCalled();
  });

  it("stops a count that is still running when the slide changes, so none is left half-run", async () => {
    stubMotion(false);
    const cancel = vi.fn();
    vi.stubGlobal("requestAnimationFrame", () => 7);
    vi.stubGlobal("cancelAnimationFrame", cancel);
    render(<WrappedStory year={2026} slides={richSlides} available={richAvailable} cards={{}} initialIndex={1} />);
    await userEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(cancel).toHaveBeenCalledWith(7);
    expect(headline()).toBe(richSlides[2].headline);
  });

  it("only writes the motion into classes that the stylesheet runs for people who allow it", () => {
    stubMotion(true);
    const { container } = render(<WrappedStory year={2026} slides={richSlides} available={richAvailable} cards={{}} initialIndex={2} />);
    expect(container.querySelectorAll(".wrapped-rise").length).toBeGreaterThan(2);
    expect(container.querySelector(".wrapped-float")).not.toBeNull();
  });
});

describe("the awards list", () => {
  beforeEach(() => stubMotion(true));
  afterEach(() => vi.unstubAllGlobals());

  const open = (awards: string[]) => {
    const slides = buildSlides({ ...richYear, awards }, "Ada");
    return render(<WrappedStory year={2026} slides={slides} available={richAvailable} cards={{}} initialIndex={slides.findIndex((s) => s.kind === "awards")} />);
  };

  it("shows each award on its own row of a real list, with the warm line after it", () => {
    open(["Pen Prize", "Quill Cup", "Coffee Crown"]);
    const list = screen.getByRole("list", { name: "Your awards" });
    expect(within(list).getAllByRole("listitem").map((li) => li.textContent)).toEqual(["Pen Prize", "Quill Cup", "Coffee Crown"]);
    expect(screen.getByText("Well deserved.")).toBeInTheDocument();
  });

  it("ends with and N more past four", () => {
    open(["A", "B", "C", "D", "E", "F"].map((n) => `${n} Prize`));
    const rows = within(screen.getByRole("list", { name: "Your awards" })).getAllByRole("listitem");
    expect(rows.map((li) => li.textContent)).toEqual(["A Prize", "B Prize", "C Prize", "D Prize", "and 2 more"]);
  });

  it("shows a long name short, with the whole name in the tooltip and for screen readers", () => {
    const long = "The Extraordinarily Long Award For Showing Up Every Single Week";
    open([long]);
    const row = within(screen.getByRole("list", { name: "Your awards" })).getByRole("listitem");
    expect(row).not.toHaveAttribute("title");
    expect(row.querySelector(".sr-only")?.textContent).toBe(long);
    expect(row.querySelector("[aria-hidden='true'].min-w-0")?.textContent).toMatch(/\u2026$/);
  });

  it("counts a repeated award once", () => {
    const { container } = open(["Pen Prize", "pen prize"]);
    expect(heroOf(container)?.querySelector(".sr-only")?.textContent).toBe("1");
    expect(within(screen.getByRole("list", { name: "Your awards" })).getAllByRole("listitem")).toHaveLength(1);
  });
});
