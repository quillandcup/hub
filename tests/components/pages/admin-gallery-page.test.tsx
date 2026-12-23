// @vitest-environment jsdom
/**
 * The Demo gallery's two pages: the viewer (`/admin/gallery`) and the chrome-less frame it embeds
 * (`/admin/gallery/frame/<entry>`). Both are guarded by `gallery.read`; the frame renders the real Penned page shell from a fixture.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import type { ReactElement } from "react";

const requirePermission = vi.fn<(permission: string) => Promise<unknown>>();
vi.mock("@/lib/admin-auth", () => ({ requirePermission: (p: string) => requirePermission(p) }));
// The request's style nonce, which the proxy sets (src/lib/csp.ts `NONCE_HEADER`).
let nonceHeader: string | null = "test-nonce";
vi.mock("next/headers", () => ({ headers: async () => new Headers(nonceHeader ? { "x-nonce": nonceHeader } : {}) }));
vi.mock("next/navigation", () => import("@/tests/helpers/server-page").then((m) => m.nextNavigationModule));
vi.mock("next-themes", () => ({ useTheme: () => ({ resolvedTheme: "light" }) }));

import GalleryFramePage from "@/app/(admin-bare)/admin/gallery/frame/[entry]/page";
import GalleryPage from "@/app/(admin)/admin/gallery/page";
import { PENNED_FIXTURES } from "@/content/gallery/penned";
import { GALLERY_ENTRIES, filterGalleryEntries, galleryEntry } from "@/lib/gallery/registry";
import { initialViewState, frameUrl } from "@/lib/gallery/view-state";
import { carryOptions, carryStep, optionShownOn } from "@/lib/gallery/entry-types";

const frame = (entry: string, query: Record<string, string | undefined> = {}) => GalleryFramePage({ params: Promise.resolve({ entry }), searchParams: Promise.resolve(query) });

beforeEach(() => {
  requirePermission.mockReset().mockResolvedValue({});
  window.history.replaceState(null, "", "/admin/gallery");
});

describe("the gallery page", () => {
  it("asks for gallery.read and renders the viewer on the address's choice", async () => {
    render((await GalleryPage({ searchParams: Promise.resolve({ persona: "quiet-year", device: "phone" }) })) as ReactElement);
    expect(requirePermission).toHaveBeenCalledWith("gallery.read");
    expect(screen.getByRole("heading", { name: "Demo gallery" })).toBeInTheDocument();
    expect(screen.getByLabelText("Persona")).toHaveValue("quiet-year");
    expect(screen.getByRole("button", { name: "Phone" })).toHaveAttribute("aria-pressed", "true");
  });

  it("shows nothing to a role without the permission (the guard's refusal ends the render)", async () => {
    requirePermission.mockRejectedValue(new Error("NEXT_REDIRECT"));
    await expect(GalleryPage({ searchParams: Promise.resolve({}) })).rejects.toThrow("NEXT_REDIRECT");
  });
});

describe("the frame page", () => {
  it("asks for gallery.read and draws the real Penned page from the persona's fixture, opened on the chosen step", async () => {
    const quiet = PENNED_FIXTURES.find((f) => f.id === "quiet-year")!;
    render((await frame("penned", { persona: "quiet-year", step: "1", theme: "dark" })) as ReactElement);
    expect(requirePermission).toHaveBeenCalledWith("gallery.read");
    expect(screen.getByRole("heading", { name: `Your ${quiet.props.year}, Penned` })).toBeInTheDocument();
    expect(screen.getByRole("group", { name: `2 of ${quiet.props.slides.length}` })).toBeInTheDocument();
    // The frame follows the colour scheme it was asked for, without touching the shared theme setting.
    expect(document.documentElement).toHaveClass("dark");
  });

  it("puts the colour scheme back when the theme provider rewrites the class, and leaves it when the frame goes", async () => {
    const { unmount } = render((await frame("penned", { theme: "dark" })) as ReactElement);
    document.documentElement.classList.remove("dark");
    await vi.waitFor(() => expect(document.documentElement).toHaveClass("dark"));
    unmount();
    document.documentElement.classList.remove("dark");
    await new Promise((r) => setTimeout(r, 0));
    expect(document.documentElement).not.toHaveClass("dark");
  });

  it("falls back to the first persona for an unknown one, and to the first step for a bad step", async () => {
    render((await frame("penned", { persona: "nobody", step: "x" })) as ReactElement);
    expect(screen.getByRole("group", { name: `1 of ${PENNED_FIXTURES[0].props.slides.length}` })).toBeInTheDocument();
    expect(document.documentElement).not.toHaveClass("dark");
  });

  it("is a 404 for an entry the gallery does not have", async () => {
    await expect(frame("nothing")).rejects.toThrow();
  });

  it("is refused without the permission", async () => {
    requirePermission.mockRejectedValue(new Error("NEXT_REDIRECT"));
    await expect(frame("penned")).rejects.toThrow("NEXT_REDIRECT");
  });

  // The notification frame is an async component, which the test renderer cannot draw; the nonce it is handed is what the page owes it.
  const frameNonce = async () => {
    const page = (await frame("notification-prickle-checkin", { step: "0" })) as ReactElement<{ children: ReactElement<{ nonce?: string }>[] }>;
    return page.props.children[1].props.nonce;
  };

  it("hands the request's nonce to the notification frame, for the email's own style (the page's policy blocks any other)", async () => {
    nonceHeader = "test-nonce";
    expect(await frameNonce()).toBe("test-nonce");
  });

  it("hands over no nonce when the request has none", async () => {
    nonceHeader = null;
    try {
      expect(await frameNonce()).toBeUndefined();
    } finally {
      nonceHeader = "test-nonce";
    }
  });

  const frameProps = async (entry: string, query: Record<string, string>) => ((await frame(entry, query)) as ReactElement<{ children: ReactElement<Record<string, unknown>>[] }>).props.children[1].props;

  it("gives a notification frame the push look of the device and model, and the surface chosen", async () => {
    expect(await frameProps("notification-prickle-checkin", { device: "phone", model: "Google Pixel 9", surface: "banner" })).toMatchObject({ pushStyle: "android", surface: "banner", device: "phone" });
    expect(await frameProps("notification-prickle-checkin", { device: "tablet", model: "iPad Air 11-inch" })).toMatchObject({ pushStyle: "ios" });
    expect(await frameProps("notification-prickle-checkin", { device: "tablet", model: "Surface Pro" })).toMatchObject({ pushStyle: "computer" });
    expect(await frameProps("notification-prickle-checkin", { device: "phone" })).toMatchObject({ pushStyle: "ios" });
    // A model only counts on the device it belongs to, and a desktop is a computer whatever model came along.
    expect(await frameProps("notification-prickle-checkin", { model: "Google Pixel 9" })).toMatchObject({ pushStyle: "computer", device: "desktop" });
  });

  it("draws a Supabase Auth email entry with its own frame, and hands it the request's nonce", async () => {
    nonceHeader = "test-nonce";
    expect(await frameProps("auth-email-magic-link", {})).toMatchObject({ id: "magic_link", nonce: "test-nonce" });
  });

  it("draws the Slack Home tab in the Slack frame, as the phone app on a phone, with the version asked for", async () => {
    const draw = async (query: Record<string, string>) => {
      const { unmount } = render((await frame("slack-home-tab", query)) as ReactElement);
      return unmount;
    };
    let unmount = await draw({ persona: "signed-in", theme: "dark" });
    expect(await screen.findByText("Open Hedgie Hub")).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "1 of 1" })).toBeInTheDocument();
    expect(screen.queryByText("Direct message")).not.toBeInTheDocument();
    unmount();
    unmount = await draw({ persona: "no-account", device: "phone" });
    expect(await screen.findByText(/match your Slack account/)).toBeInTheDocument();
    unmount();
  });

  it("has a renderer for every entry in the registry (adding an entry needs both)", async () => {
    for (const entry of GALLERY_ENTRIES) {
      const node = await frame(entry.id, { persona: entry.personas[0].id });
      expect(node, entry.id).toBeTruthy();
    }
  });
});

describe("the registry and the address", () => {
  it("finds an entry by id and by any word of its title, section, keywords or persona names", () => {
    expect(galleryEntry("penned")?.title).toBe("Your year in review");
    expect(galleryEntry("nope")).toBeUndefined();
    expect(filterGalleryEntries(GALLERY_ENTRIES, "")).toHaveLength(GALLERY_ENTRIES.length);
    // "Your year in review" is also the name of the notification about it, so these words find both.
    // ... and the link preview of the shared card.
    for (const word of ["year in review", "penned"]) expect(filterGalleryEntries(GALLERY_ENTRIES, word).map((e) => e.id), word).toEqual(["penned", "notification-penned-ready", "link-preview-penned"]);
    for (const word of ["share card", "five awards", "PENNED STORY"]) expect(filterGalleryEntries(GALLERY_ENTRIES, word).map((e) => e.id), word).toEqual(["penned"]);
    expect(filterGalleryEntries(GALLERY_ENTRIES, "penned nonsense")).toEqual([]);
  });

  it("lists one step per slide of each persona", () => {
    for (const fixture of PENNED_FIXTURES) expect(galleryEntry("penned")!.personas.find((p) => p.id === fixture.id)!.steps).toHaveLength(fixture.props.slides.length);
  });

  it("reads the starting state from the query and ignores what it does not know", () => {
    expect(initialViewState({})).toMatchObject({ entry: "penned", persona: PENNED_FIXTURES[0].id, step: "0", theme: null, device: "desktop" });
    expect(initialViewState({ persona: "one-book", step: "2", theme: "dark", device: "tablet" })).toEqual({ entry: "penned", persona: "one-book", step: "2", theme: "dark", device: "tablet", options: {} });
    expect(initialViewState({ entry: ["penned", "x"], persona: ["quiet-year"] })).toMatchObject({ persona: "quiet-year" });
    expect(initialViewState({ entry: "nope", persona: "nope", step: "99", theme: "pink", device: "watch" })).toMatchObject({ entry: "penned", persona: PENNED_FIXTURES[0].id, step: "0", theme: null, device: "desktop" });
    expect(initialViewState({ step: "-1" }).step).toBe("0");
    expect(initialViewState({ step: "1.5" }).step).toBe("0");
  });

  it("reads an entry's options from the query, and starts one on its first choice", () => {
    const entry = "notification-prickle-checkin";
    expect(initialViewState({ entry }).options).toEqual({ surface: "bell" });
    expect(initialViewState({ entry, surface: "center" }).options).toEqual({ surface: "center" });
    expect(initialViewState({ entry, surface: "nowhere" }).options).toEqual({ surface: "bell" });
    // The device does not decide an option: the pill and the model picker are the only device controls.
    expect(initialViewState({ entry, device: "phone" }).options).toEqual({ surface: "bell" });
  });

  it("reads the model from the query only for a phone or tablet, and only one of that class's list", () => {
    expect(initialViewState({ device: "phone", model: "Google Pixel 9" }).model).toBe("Google Pixel 9");
    expect(initialViewState({ device: "tablet", model: "Surface Pro" }).model).toBe("Surface Pro");
    expect(initialViewState({ device: "phone", model: "Surface Pro" }).model).toBeUndefined();
    expect(initialViewState({ device: "phone", model: "Nokia 3310" }).model).toBeUndefined();
    expect(initialViewState({ device: "desktop", model: "Google Pixel 9" }).model).toBeUndefined();
    expect(initialViewState({ device: "phone" })).not.toHaveProperty("model");
  });

  it("puts the device, the model and the options in the frame address", () => {
    const url = new URL(frameUrl({ entry: "e", persona: "p", step: "2", theme: "dark", device: "phone", model: "Google Pixel 9", options: { surface: "banner" } }), "http://x");
    expect(url.pathname).toBe("/admin/gallery/frame/e");
    expect(Object.fromEntries(url.searchParams)).toEqual({ persona: "p", step: "2", theme: "dark", device: "phone", model: "Google Pixel 9", surface: "banner" });
    expect(frameUrl({ entry: "e", persona: "p", step: "0", theme: "light" })).toBe("/admin/gallery/frame/e?persona=p&step=0&theme=light");
  });
});

describe("carrying controls to another entry", () => {
  const options = [{ id: "surface", label: "Surface", choices: [{ id: "bell", label: "Bell" }, { id: "banner", label: "Banner" }] }];

  it("finds the step by its label, and starts over when the label is not there", () => {
    expect(carryStep("Push", ["Email", "Push"])).toBe("1");
    expect(carryStep("Slack", ["Email", "Push"])).toBe("0");
    expect(carryStep(undefined, ["Email"])).toBe("0");
  });

  it("keeps a choice the entry offers and falls back to the first for one it does not", () => {
    expect(carryOptions({ surface: "banner" }, options)).toEqual({ surface: "banner" });
    expect(carryOptions({ surface: "center" }, options)).toEqual({ surface: "bell" });
    expect(carryOptions({ surface: "banner" }, undefined)).toEqual({});
  });

  it("shows an option on the steps it names, and on every step when it names none", () => {
    expect(optionShownOn({ ...options[0], shownOnSteps: ["In the Hub"] }, "In the Hub")).toBe(true);
    expect(optionShownOn({ ...options[0], shownOnSteps: ["In the Hub"] }, "Email")).toBe(false);
    expect(optionShownOn(options[0], undefined)).toBe(true);
  });
});
