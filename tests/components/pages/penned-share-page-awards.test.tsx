// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { screen } from "@testing-library/react";
import { renderServerPage } from "@/tests/helpers/server-page";
import { signShareCard } from "@/lib/penned-share-token";
import { pennedBookSources } from "@/tests/helpers/penned-books";
import { pennedAwardSources, type FakeAward } from "@/tests/helpers/penned-awards";

// The share page with awards: names are looked up when it is drawn, only for awards that are public (and not deleted) then, and shown
// as text in the picture's description. The page body stays minimal.
const current = vi.hoisted(() => ({
  books: null as null | { books: unknown },
  awards: null as null | { publicCardAwards: (ids: string[]) => Promise<unknown> },
}));
vi.mock("@/lib/data/server", () => ({ getServiceRepos: () => ({ books: current.books?.books, awards: current.awards }) }));

import SharedPennedPage, { generateMetadata } from "@/app/penned/share/page";

const STATS = { prickles: 142, streak: 12 };
const props = (c: string) => ({ searchParams: Promise.resolve({ c }) }) as never;
const alt = async (c: string) => ((await generateMetadata(props(c))).openGraph?.images as { alt: string }[])[0].alt;
const setup = async (awards: FakeAward[]) => {
  const s = await pennedAwardSources(awards);
  current.awards = s.awards;
  return { ...s, token: (ids: string[], stats: Record<string, number> = STATS, bookIds: string[] = []) => signShareCard({ year: 2026, stats, awardIds: ids, ...(bookIds.length ? { bookIds } : {}) })! };
};

beforeEach(() => {
  vi.stubEnv("PENNED_SHARE_SECRET", "page-awards-secret");
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-28T15:00:00Z"));
  current.books = null;
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("/penned/share with awards", () => {
  it("puts the public award names in the picture's alt text only, never in an address, the title or the body", async () => {
    const { ids, token } = await setup([{ name: "Golden Fake Quill" }, { name: "Reader Fake Pick" }]);
    const t = token(ids);
    const meta = await generateMetadata(props(t));
    expect(meta.title).toBe("My 2026 at Quill & Cup");
    expect(meta.description).toBe("Find out about Quill & Cup");
    expect(await alt(t)).toBe("My 2026 at Quill & Cup: 142 prickles and 12 weeks in a row. My awards: Golden Fake Quill and Reader Fake Pick.");
    expect((meta.openGraph?.images as { url: string }[])[0].url).not.toMatch(/Fake/);
    expect(JSON.stringify({ title: meta.title, description: meta.description })).not.toMatch(/Fake/);

    await renderServerPage(SharedPennedPage, props(t));
    expect(screen.getByRole("img")).toHaveAttribute("src", `/api/penned/card?c=${t}`);
    expect(screen.getByRole("img").getAttribute("alt")).toContain("Golden Fake Quill");
    expect(screen.getByRole("img").getAttribute("src")).not.toMatch(/Fake/);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("My 2026 at Quill & Cup");
    expect(screen.queryByText(/Fake/)).not.toBeInTheDocument();
    expect(screen.queryByText(/142/)).not.toBeInTheDocument();
  });

  it("says 'My award' for one, and lists the awards before the books", async () => {
    const { ids, token } = await setup([{ name: "Only Fake Prize" }]);
    expect(await alt(token(ids))).toBe("My 2026 at Quill & Cup: 142 prickles and 12 weeks in a row. My award: Only Fake Prize.");
    current.books = (await pennedBookSources([{ id: "book_AAAAAAAAAAA1", title: "Public Fake" }])) as never;
    expect(await alt(token(ids, STATS, ["book_AAAAAAAAAAA1"]))).toBe("My 2026 at Quill & Cup: 142 prickles and 12 weeks in a row. My award: Only Fake Prize. My book: Public Fake.");
  });

  it("shows the numbers alone, with no name and no mention of awards, for an award that is private, community level or deleted", async () => {
    const { ids, token } = await setup([{ name: "Private Fake", visibility: "private" }, { name: "Community Fake", visibility: "community" }, { name: "Deleted Fake", deleted: true }]);
    const t = token(ids);
    const meta = await generateMetadata(props(t));
    expect(await alt(t)).toBe("My 2026 at Quill & Cup: 142 prickles and 12 weeks in a row.");
    expect(JSON.stringify(meta)).not.toMatch(/Fake|award/i);
    await renderServerPage(SharedPennedPage, props(t));
    expect(screen.queryByText(/Fake/)).not.toBeInTheDocument();
    expect(screen.getByRole("img").getAttribute("alt")).not.toMatch(/Fake|award/i);
  });

  it("is the generic card for a card of awards alone when none is public now", async () => {
    const { ids, token } = await setup([{ name: "Private Fake", visibility: "private" }]);
    const t = token(ids, {});
    expect((await generateMetadata(props(t))).title).toBe("Quill & Cup Penned: a year of writing");
    await renderServerPage(SharedPennedPage, props(t));
    expect(screen.getByRole("heading", { name: "Quill & Cup Penned: a year of writing" })).toBeInTheDocument();
    expect(screen.getByRole("img")).toHaveAttribute("src", "/api/penned/card");
  });

  it("shows a card of awards alone with its names when they are public", async () => {
    const { ids, token } = await setup([{ name: "Alone Fake Prize" }]);
    expect(await alt(token(ids, {}))).toBe("My 2026 at Quill & Cup. My award: Alone Fake Prize.");
  });

  it("keeps markup in a name as plain text, cuts a very long one, and drops a name with nothing drawable", async () => {
    const { ids, token } = await setup([{ name: '<img src=x onerror="alert(1)"> & <b>Bold</b>' }, { name: "Long ".repeat(60) }, { name: "\u{1F3C6}" }]);
    const t = token(ids);
    const { container } = await renderServerPage(SharedPennedPage, props(t));
    expect(container.querySelector("main b, main script, main img:not([src^='/api/penned/card'])")).toBeNull();
    const text = await alt(t);
    expect(text).toContain('<img src=x onerror="alert(1)"> & <b>Bold</b>');
    expect(text).toContain("…");
    expect(text.length).toBeLessThan(260);
  });

  it("cannot be made to show another award: a changed id is the generic card", async () => {
    const { ids, token } = await setup([{ name: "Mine Fake" }, { name: "Someone Else Fake" }]);
    const raw = Buffer.from(token([ids[0]]), "base64url");
    raw[raw.length - 11] ^= 0x01;
    const meta = await generateMetadata(props(raw.toString("base64url")));
    expect(meta.title).toBe("Quill & Cup Penned: a year of writing");
    expect(JSON.stringify(meta)).not.toMatch(/Fake/);
  });

  it("shows the numbers when the lookup fails, and logs it", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const { ids, token } = await setup([{ name: "Fake" }]);
    current.awards = {
      publicCardAwards: async () => {
        throw new Error("database is down");
      },
    };
    expect(await alt(token(ids))).toBe("My 2026 at Quill & Cup: 142 prickles and 12 weeks in a row.");
    expect(error).toHaveBeenCalledWith("Couldn't look up the awards on a shared card:", "database is down");
  });

  it("logs a failure that is not an Error by its value", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const { ids, token } = await setup([{ name: "Fake" }]);
    current.awards = { publicCardAwards: () => Promise.reject("boom") };
    await alt(token(ids));
    expect(error).toHaveBeenCalledWith("Couldn't look up the awards on a shared card:", "boom");
  });
});
