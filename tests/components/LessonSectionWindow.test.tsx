// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { render, screen } from "@testing-library/react";
import LessonSectionList from "@/app/(member)/courses/LessonSectionList";
import { windowRange } from "@/app/(member)/courses/LessonSectionRows";
import { lessonSection, buildOutline, type OutlineLesson, type OutlineModule } from "@/lib/courses/outline";

const mod: OutlineModule = { id: "w1", parent_id: null, title: "Archived", position: 1, state: "open" };
const lesson = (n: number, over: Partial<OutlineLesson> = {}): OutlineLesson => ({
  id: `l${n}`,
  module_id: "w1",
  title: `Lesson ${n}`,
  position: n,
  state: "open",
  duration_seconds: null,
  thumbnail_url: null,
  ...over,
});
const many = (n: number) => Array.from({ length: n }, (_, i) => lesson(i + 1));
const renderAt = (lessons: OutlineLesson[], current: string) =>
  render(<LessonSectionList slug="c" section={lessonSection(buildOutline([mod], lessons), lessons[0].id)!} completed={new Set()} currentLessonId={current} />);
const numbers = () => screen.getAllByRole("listitem").map((li) => li.textContent?.match(/^(▶|\d+)/)?.[1]);

describe("windowRange", () => {
  it("shows everything up to 12, then a six-row window that slides at the ends", () => {
    expect(windowRange(12, 5)).toEqual([0, 12]);
    expect(windowRange(13, 6)).toEqual([4, 10]);
    expect(windowRange(405, 0)).toEqual([0, 6]);
    expect(windowRange(405, 404)).toEqual([399, 405]);
    expect(windowRange(405, -1)).toEqual([0, 6]);
  });
});

describe("LessonSectionList on a long section", () => {
  it("shows two before and three after the current lesson of 405, with real numbers, and says how many there are", () => {
    renderAt(many(405), "l200");
    expect(numbers()).toEqual(["198", "199", "▶", "201", "202", "203"]);
    expect(screen.getByText("405 Lessons")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Show all 405 lessons" })).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByRole("link", { name: /Lesson 200/ })).toHaveAttribute("aria-current", "page");
    expect(screen.queryByRole("link", { name: /Lesson 1$/ })).not.toBeInTheDocument();
  });

  it("gives the first and the last lesson a full window", () => {
    const { unmount } = renderAt(many(405), "l1");
    expect(numbers()).toEqual(["▶", "2", "3", "4", "5", "6"]);
    unmount();
    renderAt(many(405), "l405");
    expect(numbers()).toEqual(["400", "401", "402", "403", "404", "▶"]);
  });

  it("expands to every lesson in a bounded scrolling list and collapses again", async () => {
    renderAt(many(405), "l200");
    const user = userEvent.setup();
    const toggle = screen.getByRole("button", { name: "Show all 405 lessons" });
    const list = screen.getByRole("list");
    expect(toggle).toHaveAttribute("aria-controls", list.id);

    await user.click(toggle);
    expect(screen.getAllByRole("listitem")).toHaveLength(405);
    expect(toggle).toHaveTextContent("Show fewer lessons");
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(toggle).toHaveFocus();
    expect(list).toHaveClass("max-h-96", "overflow-y-auto", "overscroll-contain", "relative");
    expect(screen.getAllByRole("listitem")[199]).toHaveTextContent("▶");

    await user.click(toggle);
    expect(screen.getAllByRole("listitem")).toHaveLength(6);
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(toggle).toHaveFocus();
    expect(list).not.toHaveClass("overflow-y-auto");
  });

  it("is reachable by keyboard: Tab goes to the button, Enter expands", async () => {
    renderAt(many(405), "l200");
    const user = userEvent.setup();
    await user.tab();
    expect(screen.getByRole("button", { name: "Show all 405 lessons" })).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(screen.getAllByRole("listitem")).toHaveLength(405);
  });

  it("keeps the hidden lessons out of the tab order while collapsed", async () => {
    renderAt(many(405), "l200");
    // The toggle plus the six windowed lessons, nothing else to tab through.
    expect(screen.getAllByRole("link")).toHaveLength(6);
    expect(screen.getAllByRole("button")).toHaveLength(1);
  });

  it("shows a section of 12 whole, with no button", () => {
    renderAt(many(12), "l5");
    expect(screen.getAllByRole("listitem")).toHaveLength(12);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("windows a section of 13, the first one over the limit", () => {
    renderAt(many(13), "l7");
    expect(screen.getAllByRole("listitem")).toHaveLength(6);
    expect(screen.getByRole("button", { name: "Show all 13 lessons" })).toBeInTheDocument();
  });

  describe("scrolling on expand", () => {
    const restores: Array<() => void> = [];
    const stub = (name: "offsetTop" | "clientHeight" | "offsetHeight", get: (el: HTMLElement) => number) => {
      const original = Object.getOwnPropertyDescriptor(HTMLElement.prototype, name);
      Object.defineProperty(HTMLElement.prototype, name, {
        configurable: true,
        get() {
          return get(this as HTMLElement);
        },
      });
      restores.push(() => {
        if (original) Object.defineProperty(HTMLElement.prototype, name, original);
        else delete (HTMLElement.prototype as unknown as Record<string, unknown>)[name];
      });
    };
    afterEach(() => {
      restores.splice(0).forEach((r) => r());
      vi.restoreAllMocks();
    });

    it("sets the list's own scrollTop to center the current lesson, and never scrolls the page", async () => {
      const scrollIntoView = vi.fn();
      Element.prototype.scrollIntoView = scrollIntoView;
      const scrollTo = vi.spyOn(window, "scrollTo").mockImplementation(() => {});
      stub("offsetTop", (el) => (el.hasAttribute("data-current") ? 1000 : 0));
      stub("clientHeight", () => 384);
      stub("offsetHeight", () => 64);
      renderAt(many(405), "l200");
      await userEvent.click(screen.getByRole("button", { name: "Show all 405 lessons" }));
      expect(screen.getByRole("list").scrollTop).toBe(1000 - (384 - 64) / 2);
      expect(scrollIntoView).not.toHaveBeenCalled();
      expect(scrollTo).not.toHaveBeenCalled();
    });

    it("scrolls a dimmed current lesson (one that isn't openable) too", async () => {
      stub("offsetTop", (el) => (el.hasAttribute("data-current") ? 500 : 0));
      const lessons = many(20).map((l) => (l.id === "l10" ? { ...l, state: "coming_soon" as const } : l));
      renderAt(lessons, "l10");
      await userEvent.click(screen.getByRole("button", { name: "Show all 20 lessons" }));
      expect(screen.getByRole("list").scrollTop).toBe(500);
    });

    it("leaves the scroll alone when the current lesson is not in the section", async () => {
      renderAt(many(20), "elsewhere");
      await userEvent.click(screen.getByRole("button", { name: "Show all 20 lessons" }));
      expect(screen.getByRole("list").scrollTop).toBe(0);
    });
  });
});
