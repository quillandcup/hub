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
  { id: "penned", section: "Penned", title: "Your year in review", keywords: ["story"], note: "The share step is a placeholder.", personas: [persona("big", "Big year", ["1. Intro", "2. Prickles"]), persona("quiet", "Quiet year", ["1. Intro"])] },
  { id: "digest", section: "Notifications", title: "Weekly digest", keywords: ["email"], personas: [persona("full", "Full week")] },
];

const frame = () => screen.getByTitle(/./) as HTMLIFrameElement;
const frameQuery = () => new URL(frame().src).searchParams;

beforeEach(() => {
  resolvedTheme = "light";
  window.history.replaceState(null, "", "/admin/gallery");
});

describe("GalleryViewer", () => {
  const open = (over: Partial<GalleryViewState> = {}) => render(<GalleryViewer entries={ENTRIES} initial={{ entry: "penned", persona: "big", step: "0", theme: null, device: "desktop", options: {}, ...over }} />);

  it("starts on the first entry and persona, in a frame that holds the component alone", () => {
    open();
    expect(screen.getByRole("heading", { name: "Your year in review" })).toBeInTheDocument();
    expect(screen.getByText("About Big year")).toBeInTheDocument();
    expect(screen.getByText(/not today\. The data is invented/)).toHaveTextContent("2026-12-28");
    expect(new URL(frame().src).pathname).toBe("/admin/gallery/frame/penned");
    expect(Object.fromEntries(frameQuery())).toEqual({ persona: "big", step: "0", theme: "light", device: "desktop" });
    expect(screen.getByText("The share step is a placeholder.")).toBeInTheDocument();
  });

  it("opens the entry, persona, step and theme named in the address", () => {
    open({ persona: "quiet", theme: "dark" });
    expect(Object.fromEntries(frameQuery())).toEqual({ persona: "quiet", step: "0", theme: "dark", device: "desktop" });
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
    render(<GalleryViewer entries={[]} initial={{ entry: "", persona: "", step: "0", theme: null, device: "desktop", options: {} }} />);
    expect(screen.getByText("Nothing is in the gallery yet.")).toBeInTheDocument();
  });
});

describe("controls that stay when another entry is chosen", () => {
  const surface = { id: "surface", label: "Surface", choices: [{ id: "bell", label: "Bell" }, { id: "banner", label: "Banner" }], shownOnSteps: ["In the Hub"] };
  const channels = ["Email", "Slack", "Push", "In the Hub"];
  const MESSAGES: GalleryEntry[] = [
    { id: "msg-a", section: "Notifications", title: "Message A", keywords: [], personaLabel: "Version", stepLabel: "Channel", options: [surface], personas: [persona("a1", "A one", channels), persona("a2", "A two", channels)] },
    { id: "msg-b", section: "Notifications", title: "Message B", keywords: [], personaLabel: "Version", stepLabel: "Channel", options: [surface], personas: [persona("b1", "B one", channels)] },
    { id: "msg-email-only", section: "Notifications", title: "Email only", keywords: [], personaLabel: "Version", stepLabel: "Channel", personas: [persona("e1", "E one", ["Email", "Slack"])] },
    { id: "msg-no-slack", section: "Notifications", title: "No Slack", keywords: [], personaLabel: "Version", stepLabel: "Channel", options: [surface], personas: [persona("n1", "N one", ["Email", "Push"])] },
  ];
  const openMessages = (over: Partial<GalleryViewState> = {}) =>
    render(<GalleryViewer entries={MESSAGES} initial={{ entry: "msg-a", persona: "a1", step: "0", theme: null, device: "desktop", options: { surface: "bell" }, ...over }} />);
  const click = (name: string) => userEvent.click(screen.getByRole("button", { name }));

  it("has no Platform control: the device pill and the model picker are the only device controls", async () => {
    openMessages({ step: "2" });
    expect(screen.queryByLabelText("Platform")).not.toBeInTheDocument();
    await click("Phone");
    expect(screen.queryByLabelText("Platform")).not.toBeInTheDocument();
  });

  it("shows the entry's Surface control only on the step it names, and sends it to the frame only there", async () => {
    openMessages();
    expect(screen.queryByLabelText("Surface")).not.toBeInTheDocument();
    expect(frameQuery().has("surface")).toBe(false);
    await userEvent.selectOptions(screen.getByLabelText("Channel"), "3");
    expect(screen.getByLabelText("Surface")).toHaveValue("bell");
    expect(frameQuery().get("surface")).toBe("bell");
    await userEvent.selectOptions(screen.getByLabelText("Surface"), "banner");
    expect(frameQuery().get("surface")).toBe("banner");
    expect(window.location.search).toContain("surface=banner");
  });

  it("sends the chosen model to the frame for a phone or tablet, none for a desktop, and keeps it in the address", async () => {
    openMessages({ step: "2" });
    expect(frameQuery().has("model")).toBe(false);
    expect(window.location.search).not.toContain("model=");
    await click("Phone");
    expect(frameQuery().get("model")).toBe(PHONE_MODELS[0].name);
    await userEvent.selectOptions(screen.getByLabelText("Model"), "Google Pixel 9");
    expect(frameQuery().get("model")).toBe("Google Pixel 9");
    expect(new URLSearchParams(window.location.search).get("model")).toBe("Google Pixel 9");
    await click("Tablet");
    expect(frameQuery().get("model")).toBe(TABLET_MODELS[0].name);
    // Back on the phone, the model chosen there is still the one.
    await click("Phone");
    expect(frameQuery().get("model")).toBe("Google Pixel 9");
    await click("Desktop");
    expect(frameQuery().has("model")).toBe(false);
  });

  it("opens on the model its address names", () => {
    openMessages({ step: "2", device: "tablet", model: "Surface Pro" });
    expect(screen.getByLabelText("Model")).toHaveValue("Surface Pro");
    expect(frameQuery().get("model")).toBe("Surface Pro");
  });

  it("keeps the channel, device, model, colour scheme and surface when another entry is chosen", async () => {
    openMessages({ step: "3", device: "phone", model: "Google Pixel 9", theme: "dark", options: { surface: "banner" } });
    await click("Message B");
    expect(screen.getByLabelText("Channel")).toHaveDisplayValue("In the Hub");
    expect(screen.getByLabelText("Surface")).toHaveValue("banner");
    expect(screen.getByLabelText("Model")).toHaveValue("Google Pixel 9");
    expect(Object.fromEntries(frameQuery())).toMatchObject({ persona: "b1", step: "3", theme: "dark", device: "phone", model: "Google Pixel 9", surface: "banner" });
    expect(window.location.search).toContain("entry=msg-b");
  });

  it("keeps the channel when the version changes", async () => {
    openMessages({ step: "1" });
    await userEvent.selectOptions(screen.getByLabelText("Version"), "a2");
    expect(frameQuery().get("step")).toBe("1");
  });

  it("falls back to the first channel when the new entry does not offer it, and drops a surface it does not have", async () => {
    openMessages({ step: "3", options: { surface: "banner" } });
    await click("Email only");
    expect(screen.getByLabelText("Channel")).toHaveDisplayValue("Email");
    expect(frameQuery().get("step")).toBe("0");
    expect(screen.queryByLabelText("Surface")).not.toBeInTheDocument();
    expect(frameQuery().has("surface")).toBe(false);
    // The surface comes back as the first choice, not the earlier pick, once the entry has it again.
    await click("Message A");
    await userEvent.selectOptions(screen.getByLabelText("Channel"), "3");
    expect(screen.getByLabelText("Surface")).toHaveValue("bell");
  });

  it("finds a channel the next entry offers at another position", async () => {
    openMessages({ step: "2" });
    await click("No Slack");
    expect(screen.getByLabelText("Channel")).toHaveDisplayValue("Push");
    expect(frameQuery().get("step")).toBe("1");
  });
});
