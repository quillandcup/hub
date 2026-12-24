// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import MyAwardsPanel from "@/app/(member)/projects/MyAwardsPanel";
import type { MyAwardRow } from "@/app/(member)/awards/actions";
import { tooltipText } from "@/tests/helpers/tooltip";

const { refresh, setAwardVisibility, addAward, updateAward } = vi.hoisted(() => ({
  refresh: vi.fn(),
  setAwardVisibility: vi.fn(),
  addAward: vi.fn(),
  updateAward: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh }),
}));

vi.mock("@/app/(member)/awards/actions", () => ({
  deleteAward: vi.fn(),
  setAwardVisibility,
  addAward,
  updateAward,
}));

function award(overrides: Partial<MyAwardRow>): MyAwardRow {
  return {
    id: "a1",
    awardName: "Golden Quill",
    category: null,
    workTitle: "The Lantern Keeper",
    bookId: null,
    projectId: null,
    awardDate: "2026-03-01",
    url: null,
    notes: null,
    visibility: "public",
    ...overrides,
  };
}

const rowFor = (name: string) => screen.getByText(new RegExp(name)).closest("li") as HTMLElement;
const control = (name: string) => within(rowFor(name)).getByRole("button", { name: /Who can see this award/ });

beforeEach(() => {
  refresh.mockReset();
  setAwardVisibility.mockReset();
  addAward.mockReset();
  updateAward.mockReset();
});

describe("MyAwardsPanel: who can see an award", () => {
  it("shows each award's level on a lock, house or globe control with its own words in the tooltip", () => {
    render(
      <MyAwardsPanel
        initialAwards={[award({ id: "a", awardName: "Private One", visibility: "private" }), award({ id: "b", awardName: "House One", visibility: "community" }), award({ id: "c", awardName: "Globe One", visibility: "public" })]}
        myBooks={[]}
      />,
    );
    expect(control("Private One")).toHaveAccessibleName("Who can see this award: Only me");
    expect(control("House One")).toHaveAccessibleName("Who can see this award: Other members");
    expect(control("Globe One")).toHaveAccessibleName("Who can see this award: Everyone");
    expect(control("Private One").querySelector("svg.lucide-lock")).not.toBeNull();
    expect(tooltipText(control("Globe One"))).toBe("You are happy for this award to be shared with everyone, not just members. Click to hide it from everyone but you.");
    expect(tooltipText(control("Private One"))).toBe("Only you can see this award. Click to show it to other members only.");
    expect(control("Globe One")).not.toHaveAttribute("title");
  });

  it("saves the next level on a click, shows it at once and refreshes", async () => {
    const user = userEvent.setup();
    setAwardVisibility.mockResolvedValue({ success: true });
    render(<MyAwardsPanel initialAwards={[award({ visibility: "public" })]} myBooks={[]} />);

    await user.click(control("Golden Quill"));
    expect(setAwardVisibility).toHaveBeenCalledWith("a1", "private");
    expect(control("Golden Quill")).toHaveAccessibleName("Who can see this award: Only me");
    expect(refresh).toHaveBeenCalled();
  });

  it("puts the level back and says why when it could not be saved", async () => {
    const user = userEvent.setup();
    setAwardVisibility.mockResolvedValue({ error: "We couldn't save that. Please try again in a moment." });
    render(<MyAwardsPanel initialAwards={[award({ visibility: "community" })]} myBooks={[]} />);

    await user.click(control("Golden Quill"));
    expect(setAwardVisibility).toHaveBeenCalledWith("a1", "public");
    expect(await screen.findByRole("alert")).toHaveTextContent("We couldn't save that");
    expect(control("Golden Quill")).toHaveAccessibleName("Who can see this award: Other members");
    expect(refresh).not.toHaveBeenCalled();
  });

  it("starts a new award at the globe and sends the level the member picks", async () => {
    const user = userEvent.setup();
    addAward.mockResolvedValue({ success: true });
    render(<MyAwardsPanel initialAwards={[]} myBooks={[]} />);

    await user.click(screen.getByRole("button", { name: "+ Add an award" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByRole("button", { name: "Who can see this award: Everyone" })).toBeInTheDocument();
    await user.type(within(dialog).getByPlaceholderText(/IPPY Awards/), "Fake Prize");
    await user.type(within(dialog).getByPlaceholderText(/Title of the book/), "A Poem");
    fireEvent.change(dialog.querySelector("input[type=date]") as HTMLInputElement, { target: { value: "2026-03-15" } });
    await user.click(within(dialog).getByRole("button", { name: /Who can see this award/ }));
    expect(within(dialog).getByText("Only you can see this award.")).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: /Add award/ }));

    expect(addAward).toHaveBeenCalledWith(expect.objectContaining({ awardName: "Fake Prize", visibility: "private" }));
  });

  it("opens an award for editing at the level it has", async () => {
    const user = userEvent.setup();
    render(<MyAwardsPanel initialAwards={[award({ visibility: "community" })]} myBooks={[]} />);

    await user.click(within(rowFor("Golden Quill")).getByRole("button", { name: "Edit" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByRole("button", { name: "Who can see this award: Other members" })).toBeInTheDocument();
  });
});
