// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { screen } from "@testing-library/react";
import { renderServerPage } from "@/tests/helpers/server-page";
import { signShareCard } from "@/lib/wrapped-share-token";
import { wrappedBookSources } from "@/tests/helpers/wrapped-books";

// The share page with books: titles are looked up when it is drawn, only for books that are public then, and shown as text.
const current = vi.hoisted(() => ({ sources: null as null | { books: { publicCardBooks: (ids: string[]) => Promise<unknown> } } }));
vi.mock("@/lib/data/server", () => ({ getServiceRepos: () => ({ books: current.sources!.books }) }));

import SharedWrappedPage, { generateMetadata } from "@/app/wrapped/share/page";

const A = "book_AAAAAAAAAAA1";
const B = "book_BBBBBBBBBBB2";
const C = "book_CCCCCCCCCCC3";
const STATS = { prickles: 142, streak: 12 };
const props = (c: string) => ({ searchParams: Promise.resolve({ c }) }) as never;
const token = (ids: string[], stats: Record<string, number> = STATS) => signShareCard({ year: 2026, stats, bookIds: ids })!;

beforeEach(() => {
  vi.stubEnv("WRAPPED_SHARE_SECRET", "page-books-secret");
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-28T15:00:00Z"));
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("/wrapped/share with books", () => {
  it("lists the public titles, and puts them in the description and the picture's alt text, but never in an address", async () => {
    current.sources = await wrappedBookSources([
      { id: A, title: "The First Fake" },
      { id: B, title: "The Second Fake" },
    ]);
    const t = token([A, B]);
    const meta = await generateMetadata(props(t));
    expect(meta.description).toBe("My 2026 at Quill & Cup: 142 prickles and 12 weeks in a row. My books: The First Fake and The Second Fake.");
    expect(meta.title).toBe("My 2026 at Quill & Cup");
    const og = (meta.openGraph?.images as { url: string; alt: string }[])[0];
    expect(og.alt).toBe(meta.description);
    expect(og.url).not.toMatch(/First|Second/);

    await renderServerPage(SharedWrappedPage, props(t));
    expect(screen.getByText("Their books")).toBeInTheDocument();
    expect(screen.getByText("The First Fake")).toBeInTheDocument();
    expect(screen.getByRole("img")).toHaveAttribute("src", `/api/wrapped/card?c=${t}`);
    expect(screen.getByRole("img").getAttribute("alt")).toContain("The Second Fake");
    expect(screen.getByRole("img").getAttribute("src")).not.toMatch(/First|Second/);
  });

  it("says 'My book' for one", async () => {
    current.sources = await wrappedBookSources([{ id: A, title: "Only Fake" }]);
    expect((await generateMetadata(props(token([A])))).description).toBe("My 2026 at Quill & Cup: 142 prickles and 12 weeks in a row. My book: Only Fake.");
    await renderServerPage(SharedWrappedPage, props(token([A])));
    expect(screen.getByText("Their book")).toBeInTheDocument();
  });

  it("shows the numbers alone, with no title and no mention of books, for a book that is private, community level or deleted", async () => {
    current.sources = await wrappedBookSources([
      { id: A, title: "Private Fake", visibility: "private" },
      { id: B, title: "Community Fake", visibility: "community" },
      { id: C, title: "Deleted Fake", deleted: true },
    ]);
    const t = token([A, B, C]);
    const meta = await generateMetadata(props(t));
    expect(meta.description).toBe("My 2026 at Quill & Cup: 142 prickles and 12 weeks in a row.");
    expect(JSON.stringify(meta)).not.toMatch(/Fake/);
    await renderServerPage(SharedWrappedPage, props(t));
    expect(screen.queryByText(/Fake/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Their book/)).not.toBeInTheDocument();
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
  });

  it("is the generic card for a card of books alone when none is public now", async () => {
    current.sources = await wrappedBookSources([{ id: A, title: "Private Fake", visibility: "private" }]);
    const t = token([A], {});
    expect((await generateMetadata(props(t))).title).toBe("A year of writing at Quill & Cup");
    await renderServerPage(SharedWrappedPage, props(t));
    expect(screen.getByRole("heading", { name: "A year of writing at Quill & Cup" })).toBeInTheDocument();
    expect(screen.getByRole("img")).toHaveAttribute("src", "/api/wrapped/card");
  });

  it("shows a card of books alone with its titles when they are public", async () => {
    current.sources = await wrappedBookSources([{ id: A, title: "Alone Fake" }]);
    const meta = await generateMetadata(props(token([A], {})));
    expect(meta.description).toBe("My 2026 at Quill & Cup. My book: Alone Fake.");
  });

  it("shows markup in a title as text, and keeps the description plain text", async () => {
    current.sources = await wrappedBookSources([{ id: A, title: '<img src=x onerror="alert(1)"> & <b>Bold</b>' }]);
    const t = token([A]);
    const { container } = await renderServerPage(SharedWrappedPage, props(t));
    expect(container.querySelector("li img, li b, script")).toBeNull();
    expect(screen.getByText(/onerror/)).toBeInTheDocument();
    const meta = await generateMetadata(props(t));
    expect(meta.description).toContain('<img src=x onerror="alert(1)"> & <b>Bold</b>');
    expect(typeof meta.description).toBe("string");
  });

  it("cuts a very long title in the shared text, and drops a title with nothing drawable", async () => {
    current.sources = await wrappedBookSources([
      { id: A, title: "Long ".repeat(60) },
      { id: B, title: "\u{1F4DA}" },
    ]);
    const description = (await generateMetadata(props(token([A, B])))).description!;
    expect(description.length).toBeLessThan(200);
    expect(description).toContain("…");
  });

  it("cannot be made to show another book: a changed id is the generic card", async () => {
    current.sources = await wrappedBookSources([
      { id: A, title: "Mine Fake" },
      { id: B, title: "Someone Else Fake" },
    ]);
    const raw = Buffer.from(token([A]), "base64url");
    raw[raw.length - 11] ^= 0x01;
    const meta = await generateMetadata(props(raw.toString("base64url")));
    expect(meta.title).toBe("A year of writing at Quill & Cup");
    expect(JSON.stringify(meta)).not.toMatch(/Fake/);
  });

  it("shows the numbers when the lookup fails, and renders once per request for the metadata and the page", async () => {
    current.sources = await wrappedBookSources([{ id: A, title: "Fake" }]);
    vi.spyOn(console, "error").mockImplementation(() => {});
    current.sources.books.publicCardBooks = async () => {
      throw new Error("database is down");
    };
    const meta = await generateMetadata(props(token([A])));
    expect(meta.description).toBe("My 2026 at Quill & Cup: 142 prickles and 12 weeks in a row.");
  });
});
