// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import PennedStory from "@/app/(member)/penned/PennedStory";
import { buildSlides, computePenned, type PennedYearAward } from "@/lib/penned";
import { availableShareStats } from "@/lib/penned-share";
import { signAllCards, signShareCard } from "@/lib/penned-share-token";

const penned = computePenned({
  year: 2026,
  now: new Date("2026-12-20T15:00:00Z"),
  firstJoinedAt: "2024-03-10",
  attendance: ["2026-04-06", "2026-04-13", "2026-04-20"].map((d, i) => ({ prickleId: `p${i}`, joinTime: `${d}T14:00:00Z`, prickleStartTime: `${d}T14:00:00Z`, typeName: "Writing" })),
  hostedPrickleIds: [],
  entries: [{ project_id: "a", entry_date: "2026-04-06", measure: "words", mode: "delta", amount: 1200 }],
  projectTitles: new Map([["a", "Ada's Novel"]]),
  badges: [],
  programs: [],
  courses: [],
  milestones: [],
  awards: [],
  books: [],
});
const slides = buildSlides(penned, "Ada");
const available = availableShareStats(penned);
const cardsWith = (fields: Partial<Record<"prickles" | "streak" | "words", number>>) => signShareCard({ year: 2026, stats: fields })!;

beforeEach(() => {
  vi.stubEnv("PENNED_SHARE_SECRET", "story-test-secret");
  Object.defineProperty(navigator, "clipboard", { value: { writeText: vi.fn().mockResolvedValue(undefined) }, configurable: true });
});
afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});

const renderStory = (cards: Record<string, string> = signAllCards(2026, available)) => render(<PennedStory year={2026} slides={slides} available={available} cards={cards} />);
// The last two words of a headline are joined by a non-breaking space when drawn (noOrphan); the words are the same.
const headline = () => screen.getByRole("heading", { level: 2 }).textContent?.replace(/\u00a0/g, " ");

describe("PennedStory", () => {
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
    screen.getByRole("region", { name: "Your 2026, Penned" }).focus();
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
    screen.getByRole("region", { name: "Your 2026, Penned" }).focus();
    await userEvent.keyboard("{End}");
    screen.getByRole("checkbox", { name: /Prickles I joined/ }).focus();
    await userEvent.keyboard("{ArrowLeft}");
    expect(headline()).toBe("Thank you for writing with us");
  });

  describe("the share step", () => {
    async function openShare() {
      renderStory();
      await userEvent.click(screen.getByRole("button", { name: "Next" }));
      screen.getByRole("region", { name: "Your 2026, Penned" }).focus();
      await userEvent.keyboard("{End}");
    }

    it("ticks every number the member has at first, the words they logged included, so the card shows the year off", async () => {
      await openShare();
      expect(screen.getByRole("checkbox", { name: /Prickles I joined/ })).toBeChecked();
      expect(screen.getByRole("checkbox", { name: /Words I logged/ })).toBeChecked();
      const card = screen.getByRole("img", { name: /Your card/ });
      expect(card.getAttribute("src")).toBe(`/api/penned/card?c=${cardsWith({ prickles: 3, streak: 3, words: 1200 })}`);
      expect(card.getAttribute("alt")).toMatch(/words/);
    });

    it("takes a number off the card when the member unticks it, and puts it back when they tick it again", async () => {
      await openShare();
      await userEvent.click(screen.getByRole("checkbox", { name: /Words I logged/ }));
      expect(screen.getByRole("img", { name: /Your card/ }).getAttribute("src")).toBe(`/api/penned/card?c=${cardsWith({ prickles: 3, streak: 3 })}`);
      expect(screen.getByRole("img", { name: /Your card/ }).getAttribute("alt")).not.toMatch(/words/);
      await userEvent.click(screen.getByRole("checkbox", { name: /Words I logged/ }));
      expect(screen.getByRole("img", { name: /Your card/ }).getAttribute("src")).toBe(`/api/penned/card?c=${cardsWith({ prickles: 3, streak: 3, words: 1200 })}`);
    });

    it("offers sharing only with something ticked, and never names a project or the member", async () => {
      await openShare();
      expect(screen.getByRole("button", { name: "Copy link" })).toBeInTheDocument();
      await userEvent.click(screen.getByRole("checkbox", { name: /Prickles I joined/ }));
      await userEvent.click(screen.getByRole("checkbox", { name: /My longest streak/ }));
      await userEvent.click(screen.getByRole("checkbox", { name: /Words I logged/ }));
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
      vi.stubEnv("PENNED_SHARE_SECRET", "");
      renderStory(signAllCards(2026, available));
      await userEvent.click(screen.getByRole("button", { name: "Next" }));
      screen.getByRole("region", { name: "Your 2026, Penned" }).focus();
      await userEvent.keyboard("{End}");
      expect(screen.getByText(/not available right now/)).toBeInTheDocument();
      expect(screen.queryByRole("img", { name: /Your card/ })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Copy link" })).not.toBeInTheDocument();
    });

    describe("books", () => {
      const A = "book_AAAAAAAAAAA1";
      const B = "book_BBBBBBBBBBB2";
      const C = "book_CCCCCCCCCCC3";
      const D = "book_DDDDDDDDDDD4";
      const books = [
        { id: A, title: "First Fake", isPublic: true },
        { id: B, title: "Second Fake", isPublic: true },
        { id: C, title: "Third Fake", isPublic: true },
        { id: D, title: "Fourth Fake", isPublic: true },
        { id: "book_EEEEEEEEEEE5", title: "Hidden Fake", isPublic: false },
      ];
      async function openBooks(list = books) {
        render(<PennedStory year={2026} slides={slides} available={available} cards={signAllCards(2026, available, list.filter((b) => b.isPublic).map((b) => b.id))} shareBooks={list} />);
        screen.getByRole("region", { name: "Your 2026, Penned" }).focus();
        await userEvent.keyboard("{End}");
      }
      const tokenFor = (ids: string[], stats = { prickles: 3, streak: 3, words: 1200 }) => signShareCard({ year: 2026, stats, bookIds: ids })!;

      it("offers a tick for each public book, the first three ticked at first, and a note about the others without naming them", async () => {
        await openBooks();
        for (const title of ["First Fake", "Second Fake", "Third Fake"]) expect(screen.getByRole("checkbox", { name: title })).toBeChecked();
        expect(screen.getByRole("checkbox", { name: "Fourth Fake" })).not.toBeChecked();
        expect(screen.queryByText(/Hidden Fake/)).not.toBeInTheDocument();
        expect(screen.getByText("Books you have not made public on the Bookshelf are not listed.")).toBeInTheDocument();
        expect(screen.getByRole("img", { name: /Your card/ }).getAttribute("src")).toBe(`/api/penned/card?c=${tokenFor([A, B, C])}`);
      });

      it("puts the ticked books on the card, in the order offered, with the titles in the text but only ids in the address", async () => {
        await openBooks();
        await userEvent.click(screen.getByRole("checkbox", { name: "Second Fake" }));
        const card = screen.getByRole("img", { name: /Your card/ });
        expect(card.getAttribute("src")).toBe(`/api/penned/card?c=${tokenFor([A, C])}`);
        expect(card.getAttribute("src")).not.toMatch(/Fake/);
        expect(card.getAttribute("alt")).toContain("My books: First Fake and Third Fake.");
        await userEvent.click(screen.getByRole("checkbox", { name: "Third Fake" }));
        expect(screen.getByRole("img", { name: /Your card/ }).getAttribute("alt")).toContain("My book: First Fake.");
      });

      it("stops at three books", async () => {
        await openBooks();
        expect(screen.getByRole("checkbox", { name: "Fourth Fake" })).toBeDisabled();
        await userEvent.click(screen.getByRole("checkbox", { name: "Second Fake" }));
        expect(screen.getByRole("checkbox", { name: "Fourth Fake" })).toBeEnabled();
        await userEvent.click(screen.getByRole("checkbox", { name: "Fourth Fake" }));
        expect(screen.getByRole("img", { name: /Your card/ }).getAttribute("src")).toBe(`/api/penned/card?c=${tokenFor([A, C, D])}`);
      });

      it("can share books alone, with no number ticked", async () => {
        await openBooks();
        await userEvent.click(screen.getByRole("checkbox", { name: /Prickles I joined/ }));
        await userEvent.click(screen.getByRole("checkbox", { name: /My longest streak/ }));
        await userEvent.click(screen.getByRole("checkbox", { name: /Words I logged/ }));
        expect(screen.getByRole("img", { name: /Your card/ }).getAttribute("src")).toBe(`/api/penned/card?c=${tokenFor([A, B, C], {} as never)}`);
        await userEvent.click(screen.getByRole("checkbox", { name: "First Fake" }));
        await userEvent.click(screen.getByRole("checkbox", { name: "Third Fake" }));
        expect(screen.getByRole("img", { name: /Your card/ }).getAttribute("src")).toBe(`/api/penned/card?c=${tokenFor([B], {} as never)}`);
        await userEvent.click(screen.getByRole("checkbox", { name: "Second Fake" }));
        expect(screen.queryByRole("img", { name: /Your card/ })).not.toBeInTheDocument();
      });

      it("starts with the first three public books ticked and never a private one", async () => {
        await openBooks([{ id: "book_EEEEEEEEEEE5", title: "Hidden Fake", isPublic: false }, ...books.slice(0, 2)]);
        expect(screen.getByRole("checkbox", { name: "First Fake" })).toBeChecked();
        expect(screen.getByRole("checkbox", { name: "Second Fake" })).toBeChecked();
        expect(screen.queryByText("Hidden Fake")).not.toBeInTheDocument();
        expect(screen.getByRole("img", { name: /Your card/ }).getAttribute("src")).toBe(`/api/penned/card?c=${tokenFor([A, B])}`);
      });

      it("tells a member who is missing a book how to get it on the card: make it public on the Bookshelf, with a link to My Books", async () => {
        await openBooks();
        expect(screen.getByRole("button", { name: "Missing a book?" })).toBeInTheDocument();
        const link = screen.getByRole("link", { name: "My Books" });
        expect(link.getAttribute("href")).toBe("/projects/books");
        expect(link.closest("[id]")?.textContent).toMatch(/public on the Hedgie Bookshelf/);
        expect(link.closest("[id]")?.textContent).toMatch(/change its visibility to public/);
      });

      it("shows no books section for a member with no books of the year, and only the note when none is public", async () => {
        await openBooks([]);
        expect(screen.queryByText(/Books you published/)).not.toBeInTheDocument();
        cleanup();
        await openBooks([{ id: "book_EEEEEEEEEEE5", title: "Hidden Fake", isPublic: false }]);
        expect(screen.getByText(/Books you have not made public/)).toBeInTheDocument();
        expect(screen.queryByText("Hidden Fake")).not.toBeInTheDocument();
      });
    });

    describe("awards", () => {
      const ID = ["11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222", "33333333-3333-4333-8333-333333333333", "44444444-4444-4444-8444-444444444444", "55555555-5555-4555-8555-555555555555"];
      const awards = [
        { id: ID[0], name: "First Fake Prize", isPublic: true },
        { id: ID[1], name: "Private Fake Prize", isPublic: false },
        { id: ID[2], name: "Second Fake Prize", isPublic: true },
        { id: ID[3], name: "Third Fake Prize", isPublic: true },
        { id: ID[4], name: "Fourth Fake Prize", isPublic: true },
      ];
      const cardsFor = (list: typeof awards) =>
        signAllCards(2026, available, [], undefined, list.filter((a) => a.isPublic).map((a) => a.id));
      async function openAwards(list = awards) {
        render(<PennedStory year={2026} slides={slides} available={available} cards={cardsFor(list)} shareAwards={list} />);
        screen.getByRole("region", { name: "Your 2026, Penned" }).focus();
        await userEvent.keyboard("{End}");
      }
      const tokenFor = (ids: string[], stats = { prickles: 3, streak: 3, words: 1200 }) => signShareCard({ year: 2026, stats, awardIds: ids })!;

      it("puts the year's first three public awards on the card without a tick, and says so in one sentence with a link to My Awards", async () => {
        await openAwards();
        expect(screen.getByRole("img", { name: /Your card/ }).getAttribute("src")).toBe(`/api/penned/card?c=${tokenFor([ID[0], ID[2], ID[3]])}`);
        expect(screen.queryByRole("checkbox", { name: /Fake Prize/ })).not.toBeInTheDocument();
        const sentence = screen.getByText(/Your public awards from 2026 go on your card too/);
        expect(sentence.textContent).toBe("Your public awards from 2026 go on your card too (up to 3, now First Fake Prize, Second Fake Prize and Third Fake Prize), and you choose them in My Awards.");
        expect(sentence.textContent).not.toMatch(/Private|Fourth/);
        expect(within(sentence).getByRole("link", { name: "My Awards" }).getAttribute("href")).toBe("/projects/awards");
      });

      it("keeps the award names out of the address and puts them in the card's description and the post text", async () => {
        await openAwards();
        const card = screen.getByRole("img", { name: /Your card/ });
        expect(card.getAttribute("src")).not.toMatch(/Fake/);
        expect(card.getAttribute("alt")).toContain("My awards: First Fake Prize, Second Fake Prize and Third Fake Prize.");
        expect(card.getAttribute("alt")).not.toMatch(/Private|Fourth/);
        await userEvent.click(screen.getByRole("button", { name: "Instagram: save the picture and copy the text" }));
        expect(navigator.clipboard.writeText).toHaveBeenCalledWith("I won the First Fake Prize, the Second Fake Prize and the Third Fake Prize! \u{1F389} Been meaning to write? Come write with us. #QuillAndCupPenned");
      });

      it("saves the 3:4 portrait picture, with the same signed address, when Instagram is pressed", async () => {
        const fetchMock = vi.fn().mockResolvedValue({ ok: true, blob: async () => new Blob(["x"], { type: "image/png" }) });
        vi.stubGlobal("fetch", fetchMock);
        URL.createObjectURL = vi.fn().mockReturnValue("blob:x");
        URL.revokeObjectURL = vi.fn();
        const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
        await openAwards();
        await userEvent.click(screen.getByRole("button", { name: "Instagram: save the picture and copy the text" }));
        expect(fetchMock).toHaveBeenCalledWith(`/api/penned/card?c=${tokenFor([ID[0], ID[2], ID[3]])}&shape=portrait`);
        click.mockRestore();
        vi.unstubAllGlobals();
      });

      it("tells a member who is missing an award how to get it on the card: make it public, with a link to My Awards", async () => {
        await openAwards();
        expect(screen.getByRole("button", { name: "Missing an award?" })).toBeInTheDocument();
        const links = screen.getAllByRole("link", { name: "My Awards" });
        const tip = links.map((l) => l.closest("[id]")).find(Boolean);
        expect(tip?.textContent).toMatch(/set to private or members only/);
        expect(tip?.textContent).toMatch(/change its visibility to public/);
        expect(tip?.textContent).toMatch(/3 most recent public ones/);
      });

      it("keeps the awards on the card when every number is unticked, and the card is of awards alone", async () => {
        await openAwards();
        for (const name of [/Prickles I joined/, /My longest streak/, /Words I logged/]) await userEvent.click(screen.getByRole("checkbox", { name }));
        expect(screen.getByRole("img", { name: /Your card/ }).getAttribute("src")).toBe(`/api/penned/card?c=${tokenFor([ID[0], ID[2], ID[3]], {} as never)}`);
        expect(screen.queryByText(/Nothing is shared until/)).not.toBeInTheDocument();
        expect(screen.getByRole("button", { name: "Copy link" })).toBeInTheDocument();
      });

      it("says when none of the year's awards is public, and puts none on the card", async () => {
        await openAwards([{ id: ID[1], name: "Private Fake Prize", isPublic: false }]);
        expect(screen.getByText(/None of your awards from 2026 are public, so none go on your card/)).toBeInTheDocument();
        expect(screen.getByRole("button", { name: "Missing an award?" })).toBeInTheDocument();
        const card = screen.getByRole("img", { name: /Your card/ });
        expect(card.getAttribute("src")).toBe(`/api/penned/card?c=${cardsWith({ prickles: 3, streak: 3, words: 1200 })}`);
        expect(card.getAttribute("alt")).not.toMatch(/award|Private/i);
        expect(document.body.textContent).not.toMatch(/Private Fake Prize/);
      });

      it("says nothing about awards for a member with none this year", async () => {
        await openAwards([]);
        expect(screen.queryByText(/awards/i)).not.toBeInTheDocument();
        expect(screen.queryByRole("button", { name: "Missing an award?" })).not.toBeInTheDocument();
      });

      it("offers no card when links cannot be signed, awards or not", async () => {
        vi.stubEnv("PENNED_SHARE_SECRET", "");
        await openAwards();
        expect(screen.getByText(/not available right now/)).toBeInTheDocument();
        expect(screen.queryByRole("img", { name: /Your card/ })).not.toBeInTheDocument();
      });
    });

    it("copies a link that carries just the ticked numbers", async () => {
      await openShare();
      await userEvent.click(screen.getByRole("button", { name: "Copy link" }));
      expect(navigator.clipboard.writeText).toHaveBeenCalledWith(`${window.location.origin}/penned/share?c=${cardsWith({ prickles: 3, streak: 3, words: 1200 })}`);
    });
  });
});

// A full year, so every kind of slide is on screen at least once.
const richYear = computePenned({
  year: 2026,
  now: new Date("2026-12-20T15:00:00Z"),
  firstJoinedAt: "2024-03-10",
  attendance: ["2026-04-06", "2026-04-13", "2026-04-20", "2026-04-14"].map((d, i) => ({ prickleId: `p${i}`, joinTime: `${d}T14:00:00Z`, prickleStartTime: `${d}T14:00:00Z`, typeName: "Writing" })),
  hostedPrickleIds: ["p0", "p1"],
  entries: [{ project_id: "a", entry_date: "2026-04-06", measure: "words", mode: "delta", amount: 1200 }],
  projectTitles: new Map([["a", "Ada's Novel"]]),
  badges: [{ name: "Early Bird", icon: "🏅", category: "community", setting: null, firstAwardedAt: "2026-05-01", lastAwardedAt: "2026-05-01" }],
  programs: [],
  courses: [],
  milestones: [{ kind: "the_end", status: "confirmed", achievedOn: "2026-05-01" }],
  awards: [{ award_name: "Pen Prize", award_date: "2026-04-01" }],
  books: [{ title: "The Ada Chronicles", publishedDate: "2026-03-05" }],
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
    expect(richSlides.map((s) => s.kind)).toEqual(["intro", "prickles", "rhythm", "streak", "hosting", "writing", "finished", "published", "badges", "awards", "tenure", "share"]);
  });

  it.each(richSlides.map((s, i) => [s.kind, i] as const))("%s shows its eyebrow, headline, text, big figure and colors", (_kind, i) => {
    const slide = richSlides[i];
    const { container } = render(<PennedStory year={2026} slides={richSlides} available={richAvailable} cards={signAllCards(2026, richAvailable)} initialIndex={i} />);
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
    const { unmount } = render(<PennedStory year={2026} slides={richSlides} available={richAvailable} cards={{}} initialIndex={-4} />);
    expect(headline()).toBe(richSlides[0].headline);
    unmount();
    render(<PennedStory year={2026} slides={richSlides} available={richAvailable} cards={{}} initialIndex={99} />);
    expect(headline()).toBe("Thank you for writing with us");
  });

  it("gives each kind of slide its own colors", () => {
    const tones = new Set<string>();
    for (let i = 0; i < richSlides.length; i++) {
      const { unmount } = render(<PennedStory year={2026} slides={richSlides} available={richAvailable} cards={{}} initialIndex={i} />);
      tones.add(screen.getByRole("group", { name: /^\d+ of \d+$/ }).className);
      unmount();
    }
    expect(tones.size).toBeGreaterThanOrEqual(8);
  });

  it("puts the mascot on the greeting (arch), the tenure (banner) and the thank-you (round), each with a description", () => {
    const art = (i: number) => {
      const { unmount, container } = render(<PennedStory year={2026} slides={richSlides} available={richAvailable} cards={{}} initialIndex={i} />);
      const img = container.querySelector("img[src^='/penned/']");
      const out = { src: img?.getAttribute("src"), alt: img?.getAttribute("alt") };
      unmount();
      return out;
    };
    expect(art(0)).toEqual({ src: "/penned/hedgie-face.jpg", alt: richSlides[0].art?.alt });
    expect(art(10).src).toBe("/penned/hedgie-glasses.jpg");
    expect(art(11).src).toBe("/penned/hedgie-thumb.jpg");
    expect(art(1).src).toBeUndefined();
  });

  it("draws no picture when a slide has no art, and is still finished", () => {
    const bare = richSlides.map((s) => ({ ...s, art: undefined }));
    const { container } = render(<PennedStory year={2026} slides={bare} available={richAvailable} cards={{}} />);
    expect(container.querySelector("img")).toBeNull();
    expect(headline()).toBe(bare[0].headline);
  });
});

describe("the charts", () => {
  beforeEach(() => stubMotion(true));
  afterEach(() => vi.unstubAllGlobals());

  it("says the rhythm chart in words, and shows every day with its count", () => {
    const i = richSlides.findIndex((s) => s.kind === "rhythm");
    render(<PennedStory year={2026} slides={richSlides} available={richAvailable} cards={{}} initialIndex={i} />);
    const chart = screen.getByRole("img", { name: /^Prickles by day of the week: Sunday 0, Monday 3, Tuesday 1/ });
    expect(chart.getAttribute("aria-label")).toMatch(/Your favorite is Monday\.$/);
    expect(chart.textContent).toContain("Mon");
    expect(chart.textContent).toContain("Sat");
    expect(screen.getByText("Prickles by day of the week")).toBeInTheDocument();
  });

  it("says the streak strip in words, with a dot for every week and the longest run apart by size", () => {
    const i = richSlides.findIndex((s) => s.kind === "streak");
    render(<PennedStory year={2026} slides={richSlides} available={richAvailable} cards={{}} initialIndex={i} />);
    const chart = screen.getByRole("img", { name: /^Your year in weeks: you joined a prickle in 3 of \d+ weeks so far\. Your longest run, 3 weeks in a row, is marked\.$/ });
    const dots = chart.querySelectorAll("span > span");
    expect(dots.length).toBeGreaterThan(40);
    expect(chart.querySelectorAll("span > span.h-full")).toHaveLength(3);
    expect(screen.getByText(/The big dots are your longest run/)).toBeInTheDocument();
  });

  it("has no chart on a slide that has none", () => {
    render(<PennedStory year={2026} slides={richSlides} available={richAvailable} cards={{}} initialIndex={1} />);
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
  });
});

describe("tapping and the progress bar", () => {
  beforeEach(() => stubMotion(true));
  afterEach(() => vi.unstubAllGlobals());
  const tap = (which: "back" | "next") => document.querySelector<HTMLButtonElement>(`[data-tap='${which}']`)!;

  it("moves on a tap on the right of the card and back on the left, and does not leave the ends", async () => {
    render(<PennedStory year={2026} slides={richSlides} available={richAvailable} cards={{}} />);
    await userEvent.click(tap("back"));
    expect(headline()).toBe(richSlides[0].headline);
    await userEvent.click(tap("next"));
    expect(headline()).toBe(richSlides[1].headline);
    await userEvent.click(tap("back"));
    expect(headline()).toBe(richSlides[0].headline);
  });

  it("keeps the tap areas out of the tab order and the screen reader's way, since the buttons below do the same", () => {
    render(<PennedStory year={2026} slides={richSlides} available={richAvailable} cards={{}} />);
    expect(tap("next")).toHaveAttribute("tabindex", "-1");
    expect(tap("next")).toHaveAttribute("aria-hidden", "true");
    expect(screen.getByRole("button", { name: "Next" })).toBeInTheDocument();
    expect(screen.getByText(`1 of ${richSlides.length}`)).toBeInTheDocument();
  });

  it("leaves the share slide's own controls alone: no tap areas over them", () => {
    render(<PennedStory year={2026} slides={richSlides} available={richAvailable} cards={{}} initialIndex={richSlides.length - 1} />);
    expect(document.querySelector("[data-tap]")).toBeNull();
  });

  it("draws one bar segment per slide, those so far lit", () => {
    const { container } = render(<PennedStory year={2026} slides={richSlides} available={richAvailable} cards={{}} initialIndex={2} />);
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
    const { container } = render(<PennedStory year={2026} slides={richSlides} available={richAvailable} cards={{}} initialIndex={5} />);
    expect(heroOf(container)?.querySelector("[aria-hidden]")?.textContent).toBe("1,200");
    expect(raf).not.toHaveBeenCalled();
  });

  it("shows the final number where motion cannot be asked about at all", () => {
    vi.stubGlobal("matchMedia", undefined);
    const { container } = render(<PennedStory year={2026} slides={richSlides} available={richAvailable} cards={{}} initialIndex={1} />);
    expect(heroOf(container)?.querySelector("[aria-hidden]")?.textContent).toBe("4");
  });

  it("counts up from zero when motion is fine, ends on the real number, and says only the real number to a screen reader", () => {
    stubMotion(false);
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => frames.push(cb));
    vi.stubGlobal("cancelAnimationFrame", vi.fn());
    const { container } = render(<PennedStory year={2026} slides={richSlides} available={richAvailable} cards={{}} initialIndex={5} />);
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
    const { container } = render(<PennedStory year={2026} slides={richSlides} available={richAvailable} cards={{}} />);
    expect(heroOf(container)?.querySelector("[aria-hidden]")?.textContent).toBe("2026");
    expect(raf).not.toHaveBeenCalled();
  });

  it("stops a count that is still running when the slide changes, so none is left half-run", async () => {
    stubMotion(false);
    const cancel = vi.fn();
    vi.stubGlobal("requestAnimationFrame", () => 7);
    vi.stubGlobal("cancelAnimationFrame", cancel);
    render(<PennedStory year={2026} slides={richSlides} available={richAvailable} cards={{}} initialIndex={1} />);
    await userEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(cancel).toHaveBeenCalledWith(7);
    expect(headline()).toBe(richSlides[2].headline);
  });

  it("only writes the motion into classes that the stylesheet runs for people who allow it", () => {
    stubMotion(true);
    const { container } = render(<PennedStory year={2026} slides={richSlides} available={richAvailable} cards={{}} initialIndex={2} />);
    expect(container.querySelectorAll(".penned-rise").length).toBeGreaterThan(2);
    expect(container.querySelector(".penned-float")).not.toBeNull();
  });
});

describe("title-led slides (awards and published books)", () => {
  beforeEach(() => stubMotion(true));
  afterEach(() => vi.unstubAllGlobals());

  const open = (kind: "awards" | "published", over: Partial<typeof richYear>) => {
    const slides = buildSlides({ ...richYear, ...over }, "Ada");
    return render(<PennedStory year={2026} slides={slides} available={richAvailable} cards={{}} initialIndex={slides.findIndex((s) => s.kind === kind)} />);
  };
  const titlesOf = (container: HTMLElement) => container.querySelector("[data-titles]");

  const award = (name: string, extra: Partial<PennedYearAward> = {}): PennedYearAward => ({ name, category: null, work: null, date: "2026-04-01", ...extra });

  it("sets one award's name as the hero, with its placement, work and month under it, and no number", () => {
    const { container } = open("awards", { awards: [award("Military Writers Society of America", { category: "Finalist", work: "Whispers of War", date: "2026-08-12" })] });
    expect(titlesOf(container)?.textContent).toBe("\u{1F3C6}Military Writers Society of AmericaFinalist \u00b7 for \u201cWhispers of War\u201d \u00b7 August 2026");
    expect(heroOf(container)).toBeNull();
    expect(headline()).toBe("Applause, please!");
    expect(screen.getByText("\u201cWhispers of War\u201d stood out, and somebody said so with an award. Take a bow, you earned every bit of it!")).toBeInTheDocument();
    expect(screen.getByText("Award")).toBeInTheDocument();
    // The trophy is decoration; the name and the detail are what is read out.
    expect(screen.getByText("\u{1F3C6}")).toHaveAttribute("aria-hidden", "true");
    expect(container.querySelector("[title]")).toBeNull();
  });

  it("shows no detail line for an award with nothing to say under its name", () => {
    const { container } = open("awards", { awards: [award("Pen Prize", { date: "" })] });
    expect(container.querySelector("[data-award-row] p")).toBeNull();
  });

  it("stacks up to three awards one per line as a list, each with its detail, and the count is the quiet eyebrow", () => {
    open("awards", { awards: [award("Pen Prize", { category: "Finalist", work: "Book One" }), award("Quill Cup", { work: "Book Two" }), award("Coffee Crown", { category: "Grand Prize", work: "Book Three" })] });
    expect(screen.getAllByRole("listitem").map((li) => li.textContent)).toEqual([
      "\u{1F3C6}Pen PrizeFinalist \u00b7 for \u201cBook One\u201d \u00b7 April 2026",
      "\u{1F3C6}Quill Cupfor \u201cBook Two\u201d \u00b7 April 2026",
      "\u{1F3C6}Coffee CrownGrand Prize \u00b7 for \u201cBook Three\u201d \u00b7 April 2026",
    ]);
    expect(screen.getByText(/Awards \u00b7 3 in all/)).toBeInTheDocument();
  });

  it("says and N more for a long list, and reads the hidden names out to screen readers", () => {
    open("awards", { awards: ["A Prize", "B Prize", "C Prize", "D Prize", "E Prize"].map((n) => award(n)) });
    expect(screen.getByText("and 2 more")).toHaveAttribute("aria-hidden", "true");
    expect(screen.getByText("and D Prize and E Prize", { selector: ".sr-only" })).toBeInTheDocument();
  });

  it("reads a very long name, placement and work out in full while showing them cut short, never with a title attribute", () => {
    const long = "The Extraordinarily Long Award For Showing Up Every Single Week Without Ever Missing One Of Them Not Even Once";
    const category = "Gold Medal \u2014 Historical Fiction, Adult Readers, Self-Published Division, Northern Region";
    const work = "The Remarkably Long Story of a Lighthouse Keeper Who Never Once Missed a Single Evening";
    const { container } = open("awards", { awards: [award(long, { category, work }), award("Pen Prize")] });
    expect(screen.getByText(long, { selector: ".sr-only" })).toBeInTheDocument();
    expect(screen.getByText(`${category} \u00b7 for \u201c${work}\u201d \u00b7 April 2026`, { selector: ".sr-only" })).toBeInTheDocument();
    const cut = container.querySelectorAll('[aria-hidden="true"]');
    expect(Array.from(cut).some((e) => e.textContent?.includes("\u2026") && e.textContent.includes("for \u201c"))).toBe(true);
    expect(container.querySelector("[title]")).toBeNull();
    expect(container.querySelector("[data-titles] li span.font-display")?.className).toContain("line-clamp-2");
    expect(container.querySelector("[data-award-row] p")?.className).toContain("line-clamp-2");
  });

  it("counts a repeated award once, but the same award for two works twice", () => {
    open("awards", { awards: [award("Pen Prize"), award("pen prize")] });
    expect(screen.getAllByRole("listitem")).toHaveLength(1);
  });

  it("lists the same award given for two works as two items", () => {
    open("awards", { awards: [award("Pen Prize", { work: "Book One" }), award("Pen Prize", { work: "Book Two" })] });
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
  });

  it("shows the published books, in order, with a warm line and no number hero", () => {
    const { container } = open("published", { books: [{ title: "Ada's Debut", coverUrl: null }, { title: "The Second Draft", coverUrl: null }] });
    expect(screen.getAllByRole("listitem").map((li) => li.textContent)).toEqual(["Ada's Debut", "The Second Draft"]);
    expect(heroOf(container)).toBeNull();
    expect(headline()).toBe("Your books are out in the world");
    expect(screen.getByText(/Published \u00b7 2 books/)).toBeInTheDocument();
  });
});

describe("the published slide's covers", () => {
  beforeEach(() => stubMotion(true));
  afterEach(() => vi.unstubAllGlobals());

  const COVER = "/api/media/media_AAAAAAAAAAA1/book_cover_shelf";
  const open = (books: { title: string; coverUrl: string | null }[]) => {
    const slides = buildSlides({ ...richYear, books }, "Ada");
    return render(<PennedStory year={2026} slides={slides} available={richAvailable} cards={{}} initialIndex={slides.findIndex((s) => s.kind === "published")} />);
  };

  it("shows a book's cover with its title in the alt text", () => {
    open([{ title: "Fake Book", coverUrl: COVER }]);
    const img = screen.getByRole("img", { name: "Cover of Fake Book" });
    expect(img.getAttribute("src")).toBe(COVER);
    expect(img.getAttribute("loading")).toBe("lazy");
    expect(img.hasAttribute("title")).toBe(false);
  });

  it("shows the title alone when there is no cover", () => {
    open([{ title: "Fake Book", coverUrl: null }]);
    expect(screen.queryByRole("img", { name: /Cover of/ })).not.toBeInTheDocument();
    expect(screen.getByText("Fake Book")).toBeInTheDocument();
  });

  it("covers each of several books, and only the ones that have one", () => {
    open([{ title: "Fake One", coverUrl: COVER }, { title: "Fake Two", coverUrl: null }, { title: "Fake Three", coverUrl: COVER }]);
    expect(screen.getAllByRole("img", { name: /Cover of/ }).map((i) => i.getAttribute("alt"))).toEqual(["Cover of Fake One", "Cover of Fake Three"]);
  });

  it("names a cut title in full in the alt text", () => {
    const long = "The Unbelievably Long and Winding Story of How One Hedgehog Learned to Write a Whole Book on Tuesdays and Thursdays";
    open([{ title: long, coverUrl: COVER }]);
    expect(screen.getByRole("img", { name: `Cover of ${long}` })).toBeInTheDocument();
  });

  it("takes a cover that fails to load out of the page, leaving the title", () => {
    const { container } = open([{ title: "Fake Book", coverUrl: COVER }]);
    fireEvent.error(screen.getByRole("img", { name: "Cover of Fake Book" }));
    expect(container.querySelector("[data-cover]")).toBeNull();
    expect(screen.getByText("Fake Book")).toBeInTheDocument();
  });
});

describe("the retreats slide and the last line of a paragraph", () => {
  beforeEach(() => stubMotion(true));
  afterEach(() => vi.unstubAllGlobals());

  const badge = (name: string, icon = "🏕️") => ({ name, icon, category: "retreat", setting: null, firstAwardedAt: "2026-05-01", lastAwardedAt: "2026-05-01" });
  const retreats = (names: string[]) => {
    const year = computePenned({ year: 2026, now: new Date("2026-12-20T15:00:00Z"), firstJoinedAt: "2024-03-10", attendance: [], hostedPrickleIds: [], entries: [], projectTitles: new Map(), badges: names.map((n) => badge(n)), programs: [], courses: [], milestones: [], awards: [], books: [] });
    return buildSlides(year, "Ada");
  };
  const open = (slides: ReturnType<typeof retreats>) => render(<PennedStory year={2026} slides={slides} available={{}} cards={{}} initialIndex={slides.findIndex((s) => s.kind === "retreats")} />);

  it("draws each badge as the app's badge chip, with its icon and name, and no big number", () => {
    const { container } = open(retreats(["Spring Gathering", "Autumn Gathering", "Winter Gathering"]));
    const chips = container.querySelectorAll("[data-badges] li");
    expect(chips).toHaveLength(3);
    expect(chips[0].textContent).toBe("🏕️Spring Gathering");
    expect(chips[0].className).toContain("bg-emerald-50");
    expect(chips[0].className).not.toContain("dark:");
    expect(heroOf(container)).toBeNull();
    expect(headline()).toBe("Wherever we gathered, you came");
    expect(screen.getByText("Retreats · 3 retreats")).toBeInTheDocument();
  });

  it("counts the badges past six and reads every one out", () => {
    const names = ["A", "B", "C", "D", "E", "F", "G", "H"].map((n) => `${n} Gathering`);
    const { container } = open(retreats(names));
    expect(container.querySelectorAll("[data-badges] li")).toHaveLength(6);
    expect(screen.getByText("and 2 more")).toBeInTheDocument();
    expect(container.querySelector("[data-badges] > p .sr-only")?.textContent).toBe("and G Gathering and H Gathering");
  });

  it("cuts a very long name for the page and keeps the whole name for a screen reader", () => {
    const long = "The Extraordinarily Long Gathering Name That Goes On And On";
    const { container } = open(retreats([long]));
    const chip = container.querySelector("[data-badges] li")!;
    expect(chip.textContent).toContain("…");
    expect(chip.querySelector(".sr-only")?.textContent).toBe(long);
  });

  it("joins the last two words of the paragraph so none is left alone on a line, without changing the words", () => {
    const slides = retreats(["Spring Gathering"]);
    const { container } = open(slides);
    const text = container.querySelector("p.leading-snug")!.textContent!;
    expect(text.endsWith("it\u00a0proudly!")).toBe(true);
    expect(text.replace(/ /g, " ")).toBe(slides.find((s) => s.kind === "retreats")!.text);
    expect(screen.getByText(slides.find((s) => s.kind === "retreats")!.text)).toBeInTheDocument();
  });
});

describe("the share step's big things tick", () => {
  it("says what the number counts, with the unpacked count, and puts it on the chosen card", async () => {
    vi.stubEnv("PENNED_SHARE_SECRET", "story-test-secret");
    const badges = 3 * 8 + 5;
    const withBadges = { prickles: 3, badges };
    render(<PennedStory year={2026} slides={slides} available={withBadges} cards={signAllCards(2026, withBadges)} />);
    screen.getByRole("region", { name: "Your 2026, Penned" }).focus();
    await userEvent.keyboard("{End}");
    const tick = screen.getByRole("checkbox", { name: /Retreats and courses I joined: 3/ });
    expect(tick).toBeChecked();
    expect(screen.queryByText(/Badges I earned/)).not.toBeInTheDocument();
    expect(screen.getByRole("img", { name: /Your card/ }).getAttribute("alt")).toContain("3 retreats and courses");
    expect(screen.getByRole("img", { name: /Your card/ }).getAttribute("src")).toBe(`/api/penned/card?c=${signShareCard({ year: 2026, stats: withBadges })!}`);
  });
});
