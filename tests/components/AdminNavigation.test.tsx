// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { render, screen, within, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import "@testing-library/jest-dom/vitest";
import MobileMenuButton from "@/components/MobileMenuButton";
import AdminNavigation from "@/app/(admin)/admin/AdminNavigation";

vi.mock("next/navigation", () => ({ usePathname: () => "/admin" }));
const updateNavMode = vi.fn(async (_mode: string): Promise<{ success?: boolean; error?: string }> => ({ success: true }));
vi.mock("@/app/(member)/settings/actions", () => ({ updateNavMode: (mode: string) => updateNavMode(mode) }));

describe("AdminNavigation", () => {
  it("is unmasked in Session Replay, so recordings show which page was opened", () => {
    render(<AdminNavigation roles={["admin"]} enabledFeatures={[]} />);
    const sidebar = screen.getByRole("complementary", { name: "Sidebar navigation" });
    expect(sidebar.querySelector("nav")).toHaveAttribute("data-sentry-unmask");
  });

  it("opens the mobile drawer from the hamburger in the page header, and closes it again", async () => {
    render(
      <>
        <MobileMenuButton />
        <AdminNavigation roles={["admin"]} enabledFeatures={[]} />
      </>
    );
    // The drawer is aria-hidden until opened, so its close button isn't in the accessibility tree.
    expect(screen.queryByRole("button", { name: "Close navigation menu" })).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Open navigation menu" }));
    await userEvent.click(screen.getByRole("button", { name: "Close navigation menu" }));

    expect(screen.queryByRole("button", { name: "Close navigation menu" })).not.toBeInTheDocument();
  });
});

describe("AdminNavigation drawer and keyboard focus", () => {
  it("takes the closed drawer out of the tab order and the accessibility tree, and puts it back when opened", async () => {
    render(
      <>
        <MobileMenuButton />
        <AdminNavigation roles={["admin"]} enabledFeatures={[]} />
      </>
    );
    const drawer = () => document.querySelector("aside.fixed") as HTMLElement;
    expect(drawer()).toHaveAttribute("aria-hidden", "true");
    expect(drawer()).toHaveAttribute("inert");

    await userEvent.click(screen.getByRole("button", { name: "Open navigation menu" }));
    expect(drawer()).toHaveAttribute("aria-hidden", "false");
    expect(drawer()).not.toHaveAttribute("inert");
  });
});

describe("AdminNavigation sidebar mode", () => {
  const sidebar = () => screen.getByRole("complementary", { name: "Sidebar navigation" });

  it("is pinned open by default and picks auto-show, collapsed and back, saving each choice", async () => {
    updateNavMode.mockClear();
    render(<AdminNavigation roles={["admin"]} enabledFeatures={[]} />);
    expect(sidebar()).toHaveClass("w-64");

    await userEvent.click(screen.getByRole("button", { name: /^Sidebar:/ }));
    await userEvent.click(screen.getByRole("menuitemradio", { name: "Auto-show on hover" }));
    expect(updateNavMode).toHaveBeenLastCalledWith("auto");
    expect(sidebar()).toHaveAttribute("data-auto-hide", "true");
    expect(sidebar()).toHaveClass("w-16", "overflow-hidden");
    // At rest the labels are still mounted, on one line and hidden, so nothing shifts when it opens.
    expect(within(sidebar()).getByText("My View")).toHaveClass("whitespace-nowrap", "opacity-0");

    fireEvent.focus(within(sidebar()).getAllByRole("link")[0]);
    expect(sidebar()).toHaveClass("w-64");
    await userEvent.click(screen.getByRole("button", { name: /^Sidebar:/ }));
    await userEvent.click(screen.getByRole("menuitemradio", { name: "Collapsed" }));
    expect(updateNavMode).toHaveBeenLastCalledWith("closed");
    expect(sidebar()).toHaveClass("w-16");

    await userEvent.click(screen.getByRole("button", { name: /^Sidebar:/ }));
    await userEvent.click(screen.getByRole("menuitemradio", { name: "Always open" }));
    expect(updateNavMode).toHaveBeenLastCalledWith("open");
    expect(sidebar()).toHaveClass("w-64");
  });

  it("starts in the saved mode", () => {
    render(<AdminNavigation roles={["admin"]} enabledFeatures={[]} navMode="auto" />);
    expect(sidebar()).toHaveAttribute("data-auto-hide", "true");
  });

  it("keeps folded sections folded in auto-hide, with the same rows at rest and open", () => {
    render(<AdminNavigation roles={["admin"]} enabledFeatures={[]} navMode="auto" />);
    const folds = () => Array.from(sidebar().querySelectorAll("details"));
    const rows = () => sidebar().querySelectorAll("summary, h2, li").length;

    const atRest = rows();
    expect(folds().length).toBeGreaterThan(0);
    expect(folds().every((d) => !d.open)).toBe(true);
    // The name is hidden but the arrow isn't: it hints that the section is there.
    expect(folds()[0].querySelector("summary")).toHaveClass("pointer-events-none");
    // Hidden from assistive technology, so it must not be a stop in the tab order either (axe: aria-hidden-focus).
    expect(folds()[0].querySelector("summary")).toHaveAttribute("aria-hidden", "true");
    expect(folds()[0].querySelector("summary")).toHaveAttribute("tabindex", "-1");
    expect(within(folds()[0].querySelector("summary") as HTMLElement).getByText("▸")).toBeVisible();
    expect(folds()[0].querySelector("summary > span:last-child")).toHaveClass("opacity-0");

    fireEvent.focus(within(sidebar()).getAllByRole("link")[0]);
    expect(rows()).toBe(atRest);
    expect(folds().every((d) => !d.open)).toBe(true);
    expect(folds()[0].querySelector("summary > span:last-child")).toHaveClass("opacity-100");
  });

  it("lets the folded sections' headings take focus again when the sidebar is pinned open", () => {
    render(<AdminNavigation roles={["admin"]} enabledFeatures={[]} />);
    const summary = sidebar().querySelector("details summary");
    expect(summary).not.toHaveAttribute("aria-hidden");
    expect(summary).not.toHaveAttribute("tabindex");
  });

  it("shows a community manager only the pages they may open, and an admin all of them", () => {
    const { unmount } = render(<AdminNavigation roles={["community_manager"]} enabledFeatures={[]} />);
    const hrefs = within(screen.getByRole("complementary", { name: "Sidebar navigation" }))
      .getAllByRole("link")
      .map((a) => a.getAttribute("href"));
    expect(hrefs).toEqual(expect.arrayContaining(["/admin/at-risk", "/admin/members", "/admin/stats", "/admin/calendar"]));
    expect(hrefs).not.toContain("/admin/users");
    expect(hrefs).not.toContain("/admin/activity");
    expect(hrefs).not.toContain("/admin/outreach");
    unmount();

    render(<AdminNavigation roles={["admin"]} enabledFeatures={[]} />);
    const adminHrefs = within(screen.getByRole("complementary", { name: "Sidebar navigation" }))
      .getAllByRole("link")
      .map((a) => a.getAttribute("href"));
    expect(adminHrefs).toContain("/admin/users");
  });
});

describe("AdminNavigation by role (the sidebar shows what the role's permissions open)", () => {
  const hrefsFor = (role: string) => {
    const { unmount } = render(<AdminNavigation roles={[role]} enabledFeatures={["work_queue", "big_sisters", "hedgieversaries", "program_cohorts"]} />);
    const hrefs = within(screen.getByRole("complementary", { name: "Sidebar navigation" }))
      .getAllByRole("link")
      .map((a) => a.getAttribute("href"));
    unmount();
    return hrefs;
  };

  it("shows a conversion specialist the landing pages and outreach, and nothing of the members area, the changelog or the data tools", () => {
    const hrefs = hrefsFor("conversion_specialist");
    expect(hrefs).toEqual(expect.arrayContaining(["/dashboard", "/admin/pages", "/admin/outreach"]));
    for (const hidden of ["/admin", "/admin/members", "/admin/members/network", "/admin/changelog", "/admin/users", "/admin/at-risk", "/admin/care", "/admin/stats", "/admin/media", "/admin/data/import", "/admin/hygiene", "/admin/activity", "/admin/insights/breaks"]) {
      expect(hrefs, hidden).not.toContain(hidden);
    }
  });

  it("shows a community manager what the role always had, and not the specialist's pages", () => {
    const hrefs = hrefsFor("community_manager");
    expect(hrefs).toEqual(expect.arrayContaining(["/admin/at-risk", "/admin/members", "/admin/stats", "/admin/calendar", "/admin/care"]));
    expect(hrefs).not.toContain("/admin");
    expect(hrefs).not.toContain("/admin/pages");
    expect(hrefs).not.toContain("/admin/outreach");
  });

  it("shows the assistant exactly what the admin sees", () => {
    const adminHrefs = hrefsFor("admin");
    expect(adminHrefs).toEqual(expect.arrayContaining(["/admin", "/admin/pages", "/admin/outreach", "/admin/members", "/admin/changelog", "/admin/users"]));
    expect(hrefsFor("assistant")).toEqual(adminHrefs);
  });

  it("shows nothing but the way back to an unknown role", () => {
    expect(hrefsFor("member")).toEqual(["/dashboard"]);
  });
});

