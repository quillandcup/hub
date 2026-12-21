// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import "@testing-library/jest-dom/vitest";
import type { GalleryEntry } from "@/lib/gallery/registry";
import type { GalleryViewState } from "@/lib/gallery/view-state";
import { PHONE_MODELS, TABLET_MODELS } from "@/app/(admin)/admin/pages/[slug]/devices";

let resolvedTheme: string | undefined = "light";
vi.mock("next-themes", () => ({ useTheme: () => ({ resolvedTheme }) }));

import GalleryViewer from "@/app/(admin)/admin/gallery/GalleryViewer";

const persona = (id: string, label: string, steps: string[] = []) => ({ id, label, description: `About ${label}`, now: "2026-12-28T15:00:00.000Z", steps });
const ENTRIES: GalleryEntry[] = [
  { id: "wrapped", section: "Wrapped", title: "Your year in review", keywords: ["story"], note: "The share step is a placeholder.", personas: [persona("big", "Big year", ["1. Intro", "2. Prickles"]), persona("quiet", "Quiet year", ["1. Intro"])] },
  { id: "digest", section: "Notifications", title: "Weekly digest", keywords: ["email"], personas: [persona("full", "Full week")] },
];

const frame = () => screen.getByTitle(/./) as HTMLIFrameElement;
const frameQuery = () => new URL(frame().src).searchParams;

beforeEach(() => {
  resolvedTheme = "light";
  window.history.replaceState(null, "", "/admin/gallery");
});

describe("GalleryViewer", () => {
  const open = (over: Partial<GalleryViewState> = {}) => render(<GalleryViewer entries={ENTRIES} initial={{ entry: "wrapped", persona: "big", step: "0", theme: null, device: "desktop", ...over }} />);

  it("starts on the first entry and persona, in a frame that holds the component alone", () => {
    open();
    expect(screen.getByRole("heading", { name: "Your year in review" })).toBeInTheDocument();
    expect(screen.getByText("About Big year")).toBeInTheDocument();
    expect(screen.getByText(/not today\. The data is invented/)).toHaveTextContent("2026-12-28");
    expect(new URL(frame().src).pathname).toBe("/admin/gallery/frame/wrapped");
    expect(Object.fromEntries(frameQuery())).toEqual({ persona: "big", step: "0", theme: "light" });
    expect(screen.getByText("The share step is a placeholder.")).toBeInTheDocument();
  });

  it("opens the entry, persona, step and theme named in the address", () => {
    open({ persona: "quiet", theme: "dark" });
    expect(Object.fromEntries(frameQuery())).toEqual({ persona: "quiet", step: "0", theme: "dark" });
  });

  it("filters the tree by the search words, with the matching folder open, and says so when nothing matches", async () => {
    open();
    const nav = screen.getByRole("navigation", { name: "Gallery" });
    expect(within(nav).getByRole("button", { name: "Weekly digest" })).toBeInTheDocument();
    await userEvent.type(screen.getByRole("searchbox", { name: "Search the gallery" }), "quiet");
    expect(within(nav).queryByRole("button", { name: "Weekly digest" })).not.toBeInTheDocument();
    expect(within(nav).getByRole("button", { name: "Your year in review" })).toBeInTheDocument();
    await userEvent.clear(screen.getByRole("searchbox", { name: "Search the gallery" }));
    await userEvent.type(screen.getByRole("searchbox", { name: "Search the gallery" }), "zzz");
    expect(screen.getByText(/Nothing matches/)).toBeInTheDocument();
  });

  it("collapses and expands a folder", async () => {
    open();
    const folder = screen.getByRole("button", { name: "Notifications" });
    expect(folder).toHaveAttribute("aria-expanded", "true");
    await userEvent.click(folder);
    expect(folder).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("button", { name: "Weekly digest" })).not.toBeInTheDocument();
    await userEvent.click(folder);
    expect(screen.getByRole("button", { name: "Weekly digest" })).toBeInTheDocument();
  });

  it("switches entry from the tree, starting on its first persona", async () => {
    open({ step: "1" });
    await userEvent.click(screen.getByRole("button", { name: "Weekly digest" }));
    expect(screen.getByRole("heading", { name: "Weekly digest" })).toBeInTheDocument();
    expect(Object.fromEntries(frameQuery())).toMatchObject({ persona: "full", step: "0" });
    expect(screen.queryByLabelText("Start on")).not.toBeInTheDocument();
    expect(window.location.search).toContain("entry=digest");
  });

  it("switches persona and starts it on the first step again", async () => {
    open({ step: "1" });
    expect(frameQuery().get("step")).toBe("1");
    await userEvent.selectOptions(screen.getByLabelText("Persona"), "quiet");
    expect(screen.getByText("About Quiet year")).toBeInTheDocument();
    expect(Object.fromEntries(frameQuery())).toMatchObject({ persona: "quiet", step: "0" });
    expect(screen.getAllByRole("option", { name: /Intro/ })).toHaveLength(1);
  });

  it("starts on the step chosen", async () => {
    open();
    await userEvent.selectOptions(screen.getByLabelText("Start on"), "1");
    expect(frameQuery().get("step")).toBe("1");
  });

  it("follows the colour scheme of the staff area until one is picked, then keeps the pick", async () => {
    resolvedTheme = "dark";
    open();
    expect(frameQuery().get("theme")).toBe("dark");
    const scheme = screen.getByRole("group", { name: "Colour scheme" });
    expect(within(scheme).getByRole("button", { name: "Dark" })).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(within(scheme).getByRole("button", { name: "Light" }));
    expect(frameQuery().get("theme")).toBe("light");
    expect(window.location.search).toContain("theme=light");
  });

  it("draws no frame until the colour scheme is known", () => {
    resolvedTheme = undefined;
    open();
    expect(screen.queryByTitle(/./)).not.toBeInTheDocument();
  });

  it("sizes the frame to a phone or tablet model from the landing editor's list, and fills the width on desktop", async () => {
    open();
    expect(frame().style.width).toBe("");
    const device = screen.getByRole("group", { name: "Device" });
    await userEvent.click(within(device).getByRole("button", { name: "Phone" }));
    expect(frame().style.width).toBe(`${PHONE_MODELS[0].width}px`);
    expect(frame().style.height).toBe(`${PHONE_MODELS[0].height}px`);
    await userEvent.selectOptions(screen.getByLabelText("Model"), PHONE_MODELS[4].name);
    expect(frame().style.width).toBe(`${PHONE_MODELS[4].width}px`);
    await userEvent.click(within(device).getByRole("button", { name: "Tablet" }));
    expect(frame().style.width).toBe(`${TABLET_MODELS[0].width}px`);
    await userEvent.click(within(device).getByRole("button", { name: "Desktop" }));
    expect(screen.queryByLabelText("Model")).not.toBeInTheDocument();
    expect(frame().style.width).toBe("");
  });

  it("says there is nothing to show when the gallery is empty", () => {
    render(<GalleryViewer entries={[]} initial={{ entry: "", persona: "", step: "0", theme: null, device: "desktop" }} />);
    expect(screen.getByText("Nothing is in the gallery yet.")).toBeInTheDocument();
  });
});
