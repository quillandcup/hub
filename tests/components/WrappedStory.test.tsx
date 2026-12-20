// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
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
    expect(headline()).toBe("Your 2026, Ada");
    expect(screen.getByRole("group", { name: `1 of ${slides.length}` })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Back" })).toBeDisabled();
  });

  it("moves with Next and Back, and stops at the ends", async () => {
    renderStory();
    await userEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(headline()).toBe("You joined 3 prickles");
    await userEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(headline()).toBe("Your 2026, Ada");
    for (let i = 0; i < slides.length; i++) if (!screen.getByRole("button", { name: "Next" }).hasAttribute("disabled")) await userEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByRole("button", { name: "Next" })).toBeDisabled();
    expect(headline()).toBe("Thank you for writing with us");
  });

  it("moves with the arrow keys, Home and End when the story has focus, and leaves other keys alone", async () => {
    renderStory();
    screen.getByRole("region", { name: "Your 2026 in review" }).focus();
    await userEvent.keyboard("{ArrowRight}");
    expect(headline()).toBe("You joined 3 prickles");
    await userEvent.keyboard("{ArrowLeft}");
    expect(headline()).toBe("Your 2026, Ada");
    await userEvent.keyboard("{End}");
    expect(headline()).toBe("Thank you for writing with us");
    await userEvent.keyboard("{Home}");
    expect(headline()).toBe("Your 2026, Ada");
    await userEvent.keyboard("a");
    expect(headline()).toBe("Your 2026, Ada");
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
      expect(screen.getByText(/only you can see it/)).toBeInTheDocument();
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
