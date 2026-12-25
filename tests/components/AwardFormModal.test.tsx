// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import AwardFormModal from "@/components/awards/AwardFormModal";
import type { MyBookRow } from "@/app/(member)/bookshelf/actions";

vi.mock("@/app/(member)/awards/actions", () => ({ addAward: vi.fn(), updateAward: vi.fn() }));

const book = { id: "b1", title: "The Lantern Keeper" } as MyBookRow;

function open(myBooks: MyBookRow[]) {
  render(<AwardFormModal isOpen onClose={vi.fn()} onSaved={vi.fn()} myBooks={myBooks} />);
}

describe("AwardFormModal accessible names", () => {
  it("gives every field a name a screen reader can announce", () => {
    open([book]);
    expect(screen.getByLabelText(/Award \/ competition name/)).toBeInstanceOf(HTMLInputElement);
    expect(screen.getByLabelText(/Category or placement/)).toBeInstanceOf(HTMLInputElement);
    expect(screen.getByLabelText(/Link to one of your books/)).toBeInstanceOf(HTMLSelectElement);
    expect(screen.getByLabelText(/What won it/)).toBeInstanceOf(HTMLInputElement);
    expect(screen.getByLabelText(/Date won/)).toHaveProperty("type", "date");
    expect(screen.getByLabelText(/^Link \(optional\)/)).toHaveProperty("type", "url");
    expect(screen.getByLabelText(/Notes/)).toBeInstanceOf(HTMLTextAreaElement);
  });

  it("omits the book picker when the member has no books, and the rest keep names", () => {
    open([]);
    expect(screen.queryByLabelText(/Link to one of your books/)).toBeNull();
    expect(screen.getByLabelText(/Date won/)).toBeTruthy();
  });

  it("uses a distinct id for each field", () => {
    open([book]);
    const ids = ["Award / competition name", "Category or placement", "What won it", "Date won", "Notes"].map(
      (l) => screen.getByLabelText(new RegExp(l)).id,
    );
    expect(new Set(ids).size).toBe(ids.length);
  });
});
