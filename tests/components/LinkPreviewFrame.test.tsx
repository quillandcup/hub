// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";

const { notFound } = vi.hoisted(() => ({
  notFound: vi.fn(() => {
    throw new Error("NEXT_NOT_FOUND");
  }),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }), notFound }));
vi.mock("@/lib/analytics/client", () => ({ track: vi.fn() }));
vi.mock("@/app/(member)/chat/actions", () => ({ hideChatUnfurl: vi.fn() }));
vi.mock("@/lib/chat/list-events", async (orig) => ({ ...(await orig<typeof import("@/lib/chat/list-events")>()), pokeChat: vi.fn() }));

import LinkPreviewFrame from "@/app/(admin-bare)/admin/gallery/frame/[entry]/LinkPreviewFrame";
import { XCard } from "@/app/(admin-bare)/admin/gallery/frame/[entry]/LinkCards";
import { LINK_PREVIEW_DEFS, linkPreviewDef } from "@/lib/gallery/link-preview-samples";
import { SHARE_PLATFORMS } from "@/lib/gallery/link-preview-platforms";

const frame = (entry: string, persona: string, step: number, theme: "light" | "dark" = "light", device: "desktop" | "phone" = "desktop") =>
  render(<LinkPreviewFrame entry={entry} persona={persona} step={step} theme={theme} device={device} />);

describe("every entry, version and platform draws", () => {
  for (const def of LINK_PREVIEW_DEFS) {
    it(`${def.entry.id}`, () => {
      for (const sample of def.samples) {
        for (const [step, id] of def.platforms.entries()) {
          for (const theme of ["light", "dark"] as const) {
            const { unmount } = frame(def.entry.id, sample.id, step, theme, step === 0 ? "phone" : "desktop");
            const group = screen.getByRole("group", { name: `${step + 1} of ${def.platforms.length}` });
            const platform = SHARE_PLATFORMS.find((p) => p.id === id)!;
            expect(within(group).getByText(platform.label), `${def.entry.id}/${sample.id}/${id}`).toBeInTheDocument();
            expect(within(group).getByText(platform.fidelity === "real" ? "Real component" : "Approximation")).toBeInTheDocument();
            unmount();
          }
        }
      }
    });
  }
});

describe("the card the changelog scene screenshots", () => {
  it("is wrapped in [data-frame], without the platform name or the checks", () => {
    frame("link-preview-site", "login", 0);
    const card = document.querySelector("[data-frame]")!;
    expect(card).not.toBeNull();
    expect(card.querySelector("img")).not.toBeNull();
    expect(within(card as HTMLElement).queryByText("Checks on the tags")).toBeNull();
    expect(within(card as HTMLElement).queryByText("Slack")).toBeNull();
  });
});

describe("the cards", () => {
  it("Slack: the pasted address, the site name or domain, the title, the description and the picture", () => {
    frame("link-preview-landing", "full", 0);
    expect(screen.getByText("# prickle-times")).toBeInTheDocument();
    expect(screen.getByText("Join the Spring Sprint")).toBeInTheDocument();
    expect(screen.getByText(/Thirty days, one prickle a day/)).toBeInTheDocument();
    expect(document.querySelector("img")).toHaveAttribute("src", "/admin/gallery/image/social-wide");
  });

  it("Slack beside the text: a squarer picture is the small one, a page with none has no picture", () => {
    const { unmount } = frame("link-preview-writer", "photo", 0);
    expect(document.querySelector("img")!.className).toContain("h-20 w-20");
    unmount();
    frame("link-preview-writer", "no-photo", 0);
    expect(document.querySelector("img")).toBeNull();
  });

  it("names the site's domain when the page names no site (none of the pages does: the layout leaves og:site_name out)", () => {
    const host = new URL(process.env.NEXT_PUBLIC_APP_URL ?? "https://hub.quillandcup.com").host;
    const { unmount } = frame("link-preview-penned", "numbers", 0);
    expect(screen.getByText(host)).toBeInTheDocument();
    unmount();
    frame("link-preview-landing", "full", 0);
    expect(screen.getByText(host)).toBeInTheDocument();
  });

  it("iMessage, Facebook, LinkedIn and Instagram DM show the title and the domain", () => {
    for (const step of [1, 2, 5, 6]) {
      const { unmount } = frame("link-preview-course", "thumbnail", step);
      expect(screen.getAllByText("Plot It Out").length, `step ${step}`).toBeGreaterThan(0);
      unmount();
    }
  });

  it("a small card puts the picture beside the text on Facebook, and a text card has none", () => {
    const { unmount } = frame("link-preview-writer", "photo", 5);
    expect(document.querySelector("img")!.className).toContain("w-28");
    unmount();
    frame("link-preview-course", "no-thumbnail", 5);
    expect(document.querySelector("img")).toBeNull();
    expect(screen.getByText("Plot It Out")).toBeInTheDocument();
  });

  it("the Instagram Story shows the sticker and the frozen preview, and the caption shows the address as plain text", () => {
    const { unmount } = frame("link-preview-landing", "full", 3);
    expect(screen.getByText(/Frozen when the Story was published/)).toBeInTheDocument();
    expect(screen.getByText("Join the Spring Sprint")).toBeInTheDocument();
    unmount();
    frame("link-preview-landing", "full", 4);
    expect(screen.getByText(/Plain text: not tappable, no preview/)).toBeInTheDocument();
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("the year card's last step is its Instagram portrait, whole and cut to 4:5 and 1:1, and no other entry has it", () => {
    const def = linkPreviewDef("link-preview-penned")!;
    expect(def.platforms.at(-1)).toBe("instagram-post");
    const { container, unmount } = frame("link-preview-penned", "real", def.platforms.length - 1);
    const pictures = [...container.querySelectorAll("img")];
    expect(pictures).toHaveLength(3);
    for (const img of pictures) expect(img.getAttribute("src")).toBe("/admin/gallery/image/penned-portrait-real");
    expect(screen.getByText("3:4 (grid, composer)")).toBeInTheDocument();
    expect(screen.getByText("4:5 (feed post)")).toBeInTheDocument();
    expect(screen.getByText("1:1 (centre square)")).toBeInTheDocument();
    unmount();
    for (const other of LINK_PREVIEW_DEFS.filter((d) => d.entry.id !== "link-preview-penned")) expect(other.platforms).not.toContain("instagram-post");
  });

  it("X is the large card for a card with a picture and the small one without", () => {
    const { unmount } = frame("link-preview-course", "thumbnail", 7);
    expect(document.querySelector("img")!.className).toContain("aspect-[2/1]");
    unmount();
    frame("link-preview-course", "no-thumbnail", 7);
    expect(document.querySelector("img")).toBeNull();
    expect(screen.getByText("Plot It Out")).toBeInTheDocument();
  });

  it("X draws a square photo whole on the small card a writer profile asks for, and crops one to the large card when a page asks for that", () => {
    const { unmount } = frame("link-preview-writer", "photo", 7);
    expect(document.querySelector("img")!.className).toContain("aspect-square");
    unmount();
    const large = frame("link-preview-bookshelf", "default", 7);
    expect(document.querySelector("img")!.className).toContain("aspect-[2/1]");
    large.unmount();
    const card = { host: "hub.example.com", siteName: null, title: "T", description: "D", picture: null };
    const picture = { src: "/p.png", alt: "", ratio: 1, large: false };
    render(<XCard card={card} picture={picture} kind="summary" theme="dark" />);
    expect(document.querySelector("img")!.className).toContain("aspect-square");
  });

  it("Hub chat draws the real card, or says it draws none", () => {
    const { unmount } = frame("link-preview-chat-site", "full", 0);
    expect(screen.getByTestId("unfurl-card")).toBeInTheDocument();
    expect(screen.getByText("How I plotted a novel in six weeks")).toBeInTheDocument();
    expect(screen.getByText("Ada's Writing Notes")).toBeInTheDocument();
    unmount();
    frame("link-preview-chat-site", "picture", 0);
    expect(screen.getByTestId("unfurl-picture-card")).toBeInTheDocument();
  });

  it("Hub chat for a page of the Hub: the picture and title the Hub's reader found", () => {
    frame("link-preview-site", "login", 8);
    expect(screen.getByTestId("unfurl-card")).toBeInTheDocument();
    expect(screen.getByText("Login | Hedgie Hub")).toBeInTheDocument();
  });

  it("Hub links: the real card from the answer it is given, with no request", () => {
    const fetcher = vi.fn();
    vi.stubGlobal("fetch", fetcher);
    for (const [persona, text] of [
      ["message", "Anyone up for a sprint at 3?"],
      ["prickle", "Progress Prickle w/Hazel Hosting"],
      ["member", "Nell Newcomer"],
      ["stub", "Link to the Hub"],
    ] as const) {
      const { unmount } = frame("link-preview-hub-link", persona, 0);
      expect(screen.getByText(text, { exact: false })).toBeInTheDocument();
      expect(screen.getByTestId("hub-link-card")).toBeInTheDocument();
      unmount();
    }
    expect(fetcher).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it("shows no platform caption on a Hub link (the entry's own note says it), and the checks only for a page of the Hub", () => {
    const { unmount } = frame("link-preview-hub-link", "message", 0);
    expect(screen.queryByText(/The real chat card/)).toBeNull();
    expect(screen.queryByRole("region", { name: "Checks on the tags" })).toBeNull();
    unmount();
    frame("link-preview-chat-site", "full", 0);
    expect(screen.queryByRole("region", { name: "Checks on the tags" })).toBeNull();
    expect(screen.getByText(/The real chat card/)).toBeInTheDocument();
  });

  it("lists the checks on a page's tags, a failed one marked", () => {
    frame("link-preview-course", "no-thumbnail", 0);
    const checks = screen.getByRole("region", { name: "Checks on the tags" });
    expect(within(checks).getByText("No og:image: every card is text only.")).toBeInTheDocument();
    expect(within(checks).getAllByText("Check").length).toBeGreaterThan(0);
    expect(within(checks).getAllByText("OK").length).toBeGreaterThan(0);
  });
});

describe("the frame's inputs", () => {
  it("starts on the first platform for a step out of range, and the first version for an unknown one", () => {
    frame("link-preview-course", "nope", 99);
    expect(screen.getByRole("group", { name: `1 of ${linkPreviewDef("link-preview-course")!.platforms.length}` })).toBeInTheDocument();
    expect(screen.getByText("Slack")).toBeInTheDocument();
  });

  it("is not found for an entry that is not a link preview", () => {
    expect(() => frame("penned", "x", 0)).toThrow("NEXT_NOT_FOUND");
    expect(notFound).toHaveBeenCalled();
  });

  it("does nothing when a link in a card is clicked", () => {
    frame("link-preview-hub-link", "message", 0);
    const link = screen.getByRole("link", { name: "Open in Hub Chat" });
    const event = new MouseEvent("click", { bubbles: true, cancelable: true });
    link.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
  });
});
