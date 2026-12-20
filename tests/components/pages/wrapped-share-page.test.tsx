// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { screen } from "@testing-library/react";
import { renderServerPage } from "@/tests/helpers/server-page";
import { APP_URL, SITE_URL } from "@/lib/config";

vi.mock("next/navigation", () => import("@/tests/helpers/server-page").then((m) => m.nextNavigationModule));

import SharedWrappedPage, { generateMetadata } from "@/app/wrapped/share/page";

const props = (query: Record<string, string>) => ({ searchParams: Promise.resolve(query) }) as never;

describe("/wrapped/share", () => {
  it("shows the numbers in the address and nothing else, with no name", async () => {
    await renderServerPage(SharedWrappedPage, props({ y: "2026", prickles: "142", streak: "12" }));
    expect(screen.getByRole("heading", { name: "A member's 2026 at Quill & Cup" })).toBeInTheDocument();
    expect(screen.getByText("142")).toBeInTheDocument();
    expect(screen.getByText(/weeks in a row/)).toBeInTheDocument();
    expect(screen.getByRole("img")).toHaveAttribute("src", "/api/wrapped/card?y=2026&prickles=142&streak=12");
    expect(screen.getByRole("link", { name: /Find out about Quill/ })).toHaveAttribute("href", SITE_URL);
  });

  it("is a 404 for an address that is not a card", async () => {
    await expect(SharedWrappedPage(props({ y: "2026", prickles: "oops" }))).rejects.toMatchObject({ digest: "NEXT_HTTP_ERROR_FALLBACK;404" });
  });

  it("gives social networks the picture, and asks search engines to skip it", async () => {
    const meta = await generateMetadata(props({ y: "2026", prickles: "142" }));
    expect(meta.title).toBe("My 2026 at Quill & Cup");
    expect(meta.description).toBe("My 2026 at Quill & Cup: 142 prickles.");
    expect(meta.robots).toMatchObject({ index: false });
    expect(meta.openGraph?.images).toEqual([expect.objectContaining({ url: `${APP_URL}/api/wrapped/card?y=2026&prickles=142`, width: 1200, height: 630 })]);
    expect(meta.twitter).toMatchObject({ card: "summary_large_image" });
  });

  it("has no preview for an address that is not a card", async () => {
    expect(await generateMetadata(props({ y: "2026" }))).toMatchObject({ title: "Not found", robots: { index: false } });
  });
});
