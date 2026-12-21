// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { screen } from "@testing-library/react";
import { renderServerPage } from "@/tests/helpers/server-page";
import { APP_URL, SITE_URL } from "@/lib/config";
import { signShareCard } from "@/lib/wrapped-share-token";

import SharedWrappedPage, { generateMetadata } from "@/app/wrapped/share/page";

const props = (query: Record<string, string | string[]>) => ({ searchParams: Promise.resolve(query) }) as never;
const named = () => signShareCard({ year: 2026, stats: { prickles: 142, streak: 12 }, name: "Ada Example" })!;
const token = () => signShareCard({ year: 2026, stats: { prickles: 142, streak: 12 } })!;

beforeEach(() => {
  vi.stubEnv("WRAPPED_SHARE_SECRET", "page-test-secret");
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-28T15:00:00Z"));
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe("/wrapped/share", () => {
  it("shows the picture, the member's name in the title and the way to Quill & Cup, without repeating the numbers", async () => {
    await renderServerPage(SharedWrappedPage, props({ c: named() }));
    expect(screen.getByRole("heading", { name: "Ada Example's 2026 at Quill & Cup" })).toBeInTheDocument();
    expect(screen.getByRole("img")).toHaveAttribute("src", `/api/wrapped/card?c=${named()}`);
    expect(screen.getByRole("link", { name: /Find out about Quill/ })).toHaveAttribute("href", SITE_URL);
    // The numbers are in the picture; its description is for people who can't see it.
    expect(screen.queryByText("142")).not.toBeInTheDocument();
    expect(screen.queryAllByRole("listitem")).toHaveLength(0);
    expect(screen.getByRole("img").getAttribute("alt")).toContain("142 prickles");
  });

  it("is titled with the year alone for a card that carries no name", async () => {
    await renderServerPage(SharedWrappedPage, props({ c: token() }));
    expect(screen.getByRole("heading", { name: "My 2026 at Quill & Cup" })).toBeInTheDocument();
  });

  it.each([
    ["no token", {}],
    ["an old unsigned address", { y: "2026", prickles: "142", streak: "12" }],
    ["a forged number", { c: token().replace(/^./, (ch) => (ch === "A" ? "B" : "A")) }],
    ["a made-up token", { c: "AAAAAAAAAAAAAAAAAAAA" }],
  ])("is the generic card, not an error page, for %s", async (_name, query) => {
    await renderServerPage(SharedWrappedPage, props(query));
    expect(screen.getByRole("heading", { name: "A year of writing at Quill & Cup" })).toBeInTheDocument();
    expect(screen.queryAllByRole("listitem")).toHaveLength(0);
    expect(screen.getByRole("img")).toHaveAttribute("src", "/api/wrapped/card");
  });

  it("takes the first of a repeated token", async () => {
    await renderServerPage(SharedWrappedPage, props({ c: [named(), "junk"] }));
    expect(screen.getByRole("heading", { name: "Ada Example's 2026 at Quill & Cup" })).toBeInTheDocument();
  });
});

describe("the share page's metadata, as the networks read it", () => {
  const image = (meta: Awaited<ReturnType<typeof generateMetadata>>) => (meta.openGraph?.images as { url: string; width: number; height: number; alt: string }[])[0];

  it("gives Facebook, LinkedIn, Threads and Bluesky a title, a description, a type and an absolute picture", async () => {
    const meta = await generateMetadata(props({ c: named() }));
    expect(meta.title).toBe("Ada Example's 2026 at Quill & Cup");
    // The numbers are in the picture, so the description does not repeat them.
    expect(meta.description).toBe("Find out about Quill & Cup");
    expect(meta.openGraph).toMatchObject({ type: "website", title: "Ada Example's 2026 at Quill & Cup", description: meta.description, url: `${APP_URL}/wrapped/share?c=${named()}` });
    const og = image(meta);
    expect(og.url).toBe(`${APP_URL}/api/wrapped/card?c=${named()}`);
    expect(og.url).toMatch(/^https:\/\//);
    expect([og.width, og.height]).toEqual([1200, 630]);
    expect(og.alt).toBe("My 2026 at Quill & Cup: 142 prickles and 12 weeks in a row.");
  });

  it("gives X a large summary card with the same picture and a description of it", async () => {
    const meta = await generateMetadata(props({ c: token() }));
    expect(meta.twitter).toMatchObject({ card: "summary_large_image", title: "My 2026 at Quill & Cup" });
    expect(meta.twitter?.images).toEqual([{ url: `${APP_URL}/api/wrapped/card?c=${token()}`, alt: expect.any(String) }]);
  });

  it("asks search engines to skip it", async () => {
    expect((await generateMetadata(props({ c: token() }))).robots).toMatchObject({ index: false, follow: false });
  });

  it("is a complete generic card for an address that is not a signed one, with every field a network needs", async () => {
    const meta = await generateMetadata(props({ y: "2026", prickles: "9999" }));
    expect(meta.title).toBe("A year of writing at Quill & Cup");
    expect(meta.description).toBeTruthy();
    expect(meta.description).not.toMatch(/\d/);
    expect(meta.openGraph).toMatchObject({ type: "website", url: `${APP_URL}/wrapped/share` });
    expect(image(meta)).toMatchObject({ url: `${APP_URL}/api/wrapped/card`, width: 1200, height: 630 });
    expect(meta.twitter).toMatchObject({ card: "summary_large_image" });
    expect(meta.twitter?.images).toEqual([{ url: `${APP_URL}/api/wrapped/card`, alt: expect.any(String) }]);
    expect(meta.robots).toMatchObject({ index: false });
  });

  it("never puts anything but the opted-in numbers in the metadata", async () => {
    const one = signShareCard({ year: 2026, stats: { prickles: 7 } })!;
    const meta = await generateMetadata(props({ c: one }));
    expect(JSON.stringify(meta)).not.toMatch(/streak|words|hosted|badge|Ada/i);
    expect(meta.description).toBe("Find out about Quill & Cup");
  });
});
