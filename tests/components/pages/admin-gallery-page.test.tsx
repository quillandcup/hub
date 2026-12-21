// @vitest-environment jsdom
/**
 * The Demo gallery's two pages: the viewer (`/admin/gallery`) and the chrome-less frame it embeds
 * (`/admin/gallery/frame/<entry>`). Both are guarded by `gallery.read`; the frame renders the real Wrapped page shell from a fixture.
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
import { WRAPPED_FIXTURES } from "@/content/gallery/wrapped";
import { GALLERY_ENTRIES, filterGalleryEntries, galleryEntry } from "@/lib/gallery/registry";
import { initialViewState, frameUrl } from "@/lib/gallery/view-state";
import { carryOptions, carryStep, optionShownOn, optionValuesForDevice } from "@/lib/gallery/entry-types";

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
  it("asks for gallery.read and draws the real Wrapped page from the persona's fixture, opened on the chosen step", async () => {
    const quiet = WRAPPED_FIXTURES.find((f) => f.id === "quiet-year")!;
    render((await frame("wrapped", { persona: "quiet-year", step: "1", theme: "dark" })) as ReactElement);
    expect(requirePermission).toHaveBeenCalledWith("gallery.read");
    expect(screen.getByRole("heading", { name: `Your ${quiet.props.year} in review` })).toBeInTheDocument();
    expect(screen.getByRole("group", { name: `2 of ${quiet.props.slides.length}` })).toBeInTheDocument();
    // The frame follows the colour scheme it was asked for, without touching the shared theme setting.
    expect(document.documentElement).toHaveClass("dark");
  });

  it("puts the colour scheme back when the theme provider rewrites the class, and leaves it when the frame goes", async () => {
    const { unmount } = render((await frame("wrapped", { theme: "dark" })) as ReactElement);
    document.documentElement.classList.remove("dark");
    await vi.waitFor(() => expect(document.documentElement).toHaveClass("dark"));
    unmount();
    document.documentElement.classList.remove("dark");
    await new Promise((r) => setTimeout(r, 0));
    expect(document.documentElement).not.toHaveClass("dark");
  });

  it("falls back to the first persona for an unknown one, and to the first step for a bad step", async () => {
    render((await frame("wrapped", { persona: "nobody", step: "x" })) as ReactElement);
    expect(screen.getByRole("group", { name: `1 of ${WRAPPED_FIXTURES[0].props.slides.length}` })).toBeInTheDocument();
    expect(document.documentElement).not.toHaveClass("dark");
  });

  it("is a 404 for an entry the gallery does not have", async () => {
    await expect(frame("nothing")).rejects.toThrow();
  });

  it("is refused without the permission", async () => {
    requirePermission.mockRejectedValue(new Error("NEXT_REDIRECT"));
    await expect(frame("wrapped")).rejects.toThrow("NEXT_REDIRECT");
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

  it("has a renderer for every entry in the registry (adding an entry needs both)", async () => {
    for (const entry of GALLERY_ENTRIES) {
      const node = await frame(entry.id, { persona: entry.personas[0].id });
      expect(node, entry.id).toBeTruthy();
    }
  });
});

describe("the registry and the address", () => {
  it("finds an entry by id and by any word of its title, section, keywords or persona names", () => {
    expect(galleryEntry("wrapped")?.title).toBe("Your year in review");
    expect(galleryEntry("nope")).toBeUndefined();
    expect(filterGalleryEntries(GALLERY_ENTRIES, "")).toHaveLength(GALLERY_ENTRIES.length);
    // "Your year in review" is also the name of the notification about it, so these words find both.
    for (const word of ["year in review", "wrapped"]) expect(filterGalleryEntries(GALLERY_ENTRIES, word).map((e) => e.id), word).toEqual(["wrapped", "notification-wrapped-ready"]);
    for (const word of ["share card", "five awards", "WRAPPED STORY"]) expect(filterGalleryEntries(GALLERY_ENTRIES, word).map((e) => e.id), word).toEqual(["wrapped"]);
    expect(filterGalleryEntries(GALLERY_ENTRIES, "wrapped nonsense")).toEqual([]);
  });

  it("lists one step per slide of each persona", () => {
    for (const fixture of WRAPPED_FIXTURES) expect(galleryEntry("wrapped")!.personas.find((p) => p.id === fixture.id)!.steps).toHaveLength(fixture.props.slides.length);
  });

  it("reads the starting state from the query and ignores what it does not know", () => {
    expect(initialViewState({})).toMatchObject({ entry: "wrapped", persona: WRAPPED_FIXTURES[0].id, step: "0", theme: null, device: "desktop" });
    expect(initialViewState({ persona: "one-book", step: "2", theme: "dark", device: "tablet" })).toEqual({ entry: "wrapped", persona: "one-book", step: "2", theme: "dark", device: "tablet", options: {} });
    expect(initialViewState({ entry: ["wrapped", "x"], persona: ["quiet-year"] })).toMatchObject({ persona: "quiet-year" });
    expect(initialViewState({ entry: "nope", persona: "nope", step: "99", theme: "pink", device: "watch" })).toMatchObject({ entry: "wrapped", persona: WRAPPED_FIXTURES[0].id, step: "0", theme: null, device: "desktop" });
    expect(initialViewState({ step: "-1" }).step).toBe("0");
    expect(initialViewState({ step: "1.5" }).step).toBe("0");
  });

  it("reads an entry's options from the query, and starts a platform on what the device gives", () => {
    const entry = "notification-prickle-checkin";
    expect(initialViewState({ entry, device: "phone" }).options).toEqual({ platform: "iphone" });
    expect(initialViewState({ entry }).options).toEqual({ platform: "computer" });
    expect(initialViewState({ entry, device: "tablet" }).options).toEqual({ platform: "iphone" });
    expect(initialViewState({ entry, device: "phone", platform: "android" }).options).toEqual({ platform: "android" });
    expect(initialViewState({ entry, device: "phone", platform: "nokia" }).options).toEqual({ platform: "iphone" });
  });

  it("puts the device and the options in the frame address", () => {
    const url = new URL(frameUrl({ entry: "e", persona: "p", step: "2", theme: "dark", device: "phone", options: { platform: "android" } }), "http://x");
    expect(url.pathname).toBe("/admin/gallery/frame/e");
    expect(Object.fromEntries(url.searchParams)).toEqual({ persona: "p", step: "2", theme: "dark", device: "phone", platform: "android" });
    expect(frameUrl({ entry: "e", persona: "p", step: "0", theme: "light" })).toBe("/admin/gallery/frame/e?persona=p&step=0&theme=light");
  });
});

describe("carrying controls to another entry", () => {
  const options = [{ id: "platform", label: "Platform", choices: [{ id: "iphone", label: "iPhone" }, { id: "computer", label: "Computer" }], defaultByDevice: { phone: "iphone", desktop: "computer" } }];

  it("finds the step by its label, and starts over when the label is not there", () => {
    expect(carryStep("Push", ["Email", "Push"])).toBe("1");
    expect(carryStep("Slack", ["Email", "Push"])).toBe("0");
    expect(carryStep(undefined, ["Email"])).toBe("0");
  });

  it("keeps a choice the entry offers and falls back to the device's for one it does not", () => {
    expect(carryOptions({ platform: "iphone" }, options, "desktop")).toEqual({ platform: "iphone" });
    expect(carryOptions({ platform: "android" }, options, "desktop")).toEqual({ platform: "computer" });
    expect(carryOptions({ platform: "iphone" }, undefined, "desktop")).toEqual({});
  });

  it("changes only the options that follow the device when the device changes", () => {
    expect(optionValuesForDevice(options, { platform: "computer" }, "phone")).toEqual({ platform: "iphone" });
    expect(optionValuesForDevice(options, { platform: "iphone" }, "tablet")).toEqual({ platform: "iphone" });
    expect(optionShownOn({ ...options[0], shownOnSteps: ["Push"] }, "Push")).toBe(true);
    expect(optionShownOn({ ...options[0], shownOnSteps: ["Push"] }, "Email")).toBe(false);
    expect(optionShownOn(options[0], undefined)).toBe(true);
  });
});
