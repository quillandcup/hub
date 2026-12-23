// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactElement, ReactNode } from "react";
import { redirect } from "next/navigation";
import { render, screen, within } from "@testing-library/react";
import { MEMBER_IDENTITY, MEMBER_USER, expectRedirect, renderServerPage, resetServerPageMocks, signInAs } from "@/tests/helpers/server-page";

vi.mock("next/navigation", () => import("@/tests/helpers/server-page").then((m) => m.nextNavigationModule));
vi.mock("@/lib/auth", () => import("@/tests/helpers/server-page").then((m) => m.authModule));
vi.mock("@/lib/sudo", () => import("@/tests/helpers/server-page").then((m) => m.sudoModule));
vi.mock("@/lib/supabase/server", () => import("@/tests/helpers/server-page").then((m) => m.supabaseServerModule));
vi.mock("@/lib/data/repos", async () => ({ ...(await vi.importActual<typeof import("@/lib/data/repos")>("@/lib/data/repos")), createRepos: () => ({}) }));

const hasFeature = vi.fn();
vi.mock("@/lib/features.server", () => ({
  getUserFeaturePreviews: async () => ["penned"],
  effectiveMemberHasFeature: (...args: unknown[]) => hasFeature(...args),
}));
const loadPenned = vi.fn();
vi.mock("@/lib/penned-data", () => ({ loadPenned: (...args: unknown[]) => loadPenned(...args) }));

import PennedIndexPage from "@/app/(member)/penned/page";
import PennedYearPage, { generateMetadata } from "@/app/(member)/penned/[year]/page";
import PennedYearSwitcher from "@/app/(member)/penned/PennedYearSwitcher";
import { computePenned } from "@/lib/penned";
import { verifyShareToken } from "@/lib/penned-share-token";

const props = (year = "2026") => ({ params: Promise.resolve({ year }) }) as never;

/** The route page is thin: it returns the shared server component, which this runs so the tests see what it renders or throws. */
const PennedPage = async (p: never) => {
  const element = (await PennedYearPage(p)) as ReactElement<{ yearSegment: string }>;
  return (element.type as (props: { yearSegment: string }) => Promise<ReactNode>)(element.props);
};

const pennedYear = (year = 2026) =>
  computePenned({
    year,
    now: new Date("2026-12-20T15:00:00Z"),
    firstJoinedAt: "2024-03-10",
    attendance: [{ prickleId: "p1", joinTime: "2026-04-06T14:00:00Z", prickleStartTime: "2026-04-06T14:00:00Z", typeName: "Writing" }],
    hostedPrickleIds: [],
    entries: [],
    projectTitles: new Map(),
    badges: [],
    programs: [],
    courses: [],
    milestones: [],
    awards: [],
    books: [],
  });

beforeEach(() => {
  resetServerPageMocks();
  hasFeature.mockReset().mockResolvedValue(true);
  loadPenned.mockReset().mockImplementation(async (_repos: unknown, _id: string, year: number) => ({ penned: pennedYear(year), name: "Fern", shareBooks: [], shareAwards: [] }));
  signInAs(MEMBER_USER, MEMBER_IDENTITY);
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-20T15:00:00Z"));
});

describe("/penned", () => {
  it("redirects to the default year's page, with no year in the query", () => {
    const redirectsTo = (now: string) => {
      vi.setSystemTime(new Date(now));
      expect(() => PennedIndexPage()).toThrow();
      return vi.mocked(redirect).mock.lastCall?.[0];
    };
    expect(redirectsTo("2026-12-20T15:00:00Z")).toBe("/penned/2026");
    expect(redirectsTo("2027-03-01T15:00:00Z")).toBe("/penned/2026");
    expect(redirectsTo("2027-09-01T15:00:00Z")).toBe("/penned/2027");
  });

  it("shows the member their own year, as a story that starts with a greeting", async () => {
    await renderServerPage(PennedPage, props());
    expect(screen.getByRole("heading", { name: "Your 2026, Penned" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: /^Fern, look what you\sdid$/ })).toBeInTheDocument();
    expect(loadPenned).toHaveBeenCalledWith(expect.anything(), MEMBER_IDENTITY.memberId, 2026, expect.any(Date));
  });

  it("asks the flag for the effective member, so a sudo sees what that member would", async () => {
    await renderServerPage(PennedPage, props());
    expect(hasFeature).toHaveBeenCalledWith("penned", MEMBER_IDENTITY, ["penned"]);
  });

  it("is a 404 for a member without the flag, and reads nothing", async () => {
    hasFeature.mockResolvedValue(false);
    await expect(PennedPage(props())).rejects.toMatchObject({ digest: "NEXT_HTTP_ERROR_FALLBACK;404" });
    expect(loadPenned).not.toHaveBeenCalled();
  });

  it("sends a signed-out visitor to sign in, and an account with no member to the admin area", async () => {
    signInAs(null);
    await expectRedirect(PennedPage, props(), "/login");
    signInAs(MEMBER_USER, null);
    await expectRedirect(PennedPage, props(), "/admin");
  });

  it("opens the year in the address when the Hub has it", async () => {
    await renderServerPage(PennedPage, props("2026"));
    expect(loadPenned).toHaveBeenLastCalledWith(expect.anything(), expect.anything(), 2026, expect.any(Date));
  });

  it.each(["1999", "abc", "2027", "02026", "2026x", "20 6"])("is a 404 for the address /penned/%s, and reads nothing", async (segment) => {
    await expect(PennedPage(props(segment))).rejects.toMatchObject({ digest: "NEXT_HTTP_ERROR_FALLBACK;404" });
    expect(loadPenned).not.toHaveBeenCalled();
  });

  it("titles the page with the year in the address and asks search engines to skip it", async () => {
    expect(await generateMetadata(props("2026"))).toEqual({ title: "Your 2026, Penned", robots: { index: false } });
  });

  it("does not offer a year switcher while only one year exists", async () => {
    await renderServerPage(PennedPage, props());
    expect(screen.queryByRole("navigation", { name: "Choose a year" })).not.toBeInTheDocument();
  });

  it("offers the years as links once there are several, the open one marked", async () => {
    vi.setSystemTime(new Date("2028-12-20T15:00:00Z"));
    await renderServerPage(PennedPage, props("2027"));
    const links = within(screen.getByRole("navigation", { name: "Choose a year" })).getAllByRole("link");
    expect(links.map((l) => l.getAttribute("href"))).toEqual(["/penned/2026", "/penned/2027", "/penned/2028"]);
    expect(links.filter((l) => l.getAttribute("aria-current") === "page").map((l) => l.textContent)).toEqual(["2027"]);
  });

  it("the switcher renders nothing for one year, and a link per year for three", () => {
    const { container, rerender } = render(<PennedYearSwitcher years={[2026]} current={2026} />);
    expect(container).toBeEmptyDOMElement();
    rerender(<PennedYearSwitcher years={[2026, 2027, 2028]} current={2028} />);
    expect(screen.getAllByRole("link")).toHaveLength(3);
    expect(screen.getByRole("link", { name: "2028" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "2026" })).not.toHaveAttribute("aria-current");
  });

  describe("the signed cards", () => {
    type Tree = { props?: { children?: Tree | Tree[]; cards?: Record<string, string>; available?: unknown } } | null | undefined;
    const storyProps = async () => {
      const find = (node: Tree | Tree[]): Tree => {
        if (Array.isArray(node)) return node.map(find).find(Boolean);
        if (!node || typeof node !== "object") return undefined;
        if (node.props?.cards) return node;
        return find(node.props?.children as Tree);
      };
      return find((await PennedPage(props())) as unknown as Tree)?.props;
    };

    it("signs, on the server, every card the member could pick, and hands the browser only finished tokens", async () => {
      vi.stubEnv("PENNED_SHARE_SECRET", "page-secret");
      const story = await storyProps();
      expect(story?.cards).toEqual({ prickles: expect.any(String) });
      expect(verifyShareToken(story!.cards!.prickles, new Date("2026-12-20T15:00:00Z"))).toEqual({ year: 2026, stats: { prickles: 1 } });
      expect(JSON.stringify(story)).not.toContain("page-secret");
    });

    it("hands over no card without the secret, so the share step is not offered", async () => {
      vi.stubEnv("PENNED_SHARE_SECRET", "");
      expect((await storyProps())?.cards).toEqual({});
    });

    it("signs the choices of public books only, with their ids and never a title, and passes the books down for the ticks", async () => {
      vi.stubEnv("PENNED_SHARE_SECRET", "page-secret");
      const books = [
        { id: "book_AAAAAAAAAAA1", title: "Ada Example's Debut", isPublic: true },
        { id: "book_AAAAAAAAAAA2", title: "A Quiet Draft", isPublic: false },
      ];
      loadPenned.mockImplementation(async (_r: unknown, _id: string, year: number) => ({ penned: pennedYear(year), name: "Fern", shareBooks: books, shareAwards: [] }));
      const story = (await storyProps()) as { cards: Record<string, string>; shareBooks: unknown };
      expect(Object.keys(story.cards).sort()).toEqual(["prickles", "prickles|book_AAAAAAAAAAA1", "|book_AAAAAAAAAAA1"].sort());
      const now = new Date("2026-12-20T15:00:00Z");
      expect(verifyShareToken(story.cards["prickles|book_AAAAAAAAAAA1"], now)).toEqual({ year: 2026, stats: { prickles: 1 }, bookIds: ["book_AAAAAAAAAAA1"] });
      expect(JSON.stringify(story.cards)).not.toContain("Debut");
      expect(story.shareBooks).toEqual(books);
    });

    it("signs the year's public awards (up to three, latest first) into every card, by id and never a name, and passes all of them down", async () => {
      vi.stubEnv("PENNED_SHARE_SECRET", "page-secret");
      const ids = ["11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222", "33333333-3333-4333-8333-333333333333", "44444444-4444-4444-8444-444444444444", "55555555-5555-4555-8555-555555555555"];
      const awards = [
        { id: ids[0], name: "First Fake Prize", isPublic: true },
        { id: ids[1], name: "Private Fake Prize", isPublic: false },
        { id: ids[2], name: "Second Fake Prize", isPublic: true },
        { id: ids[3], name: "Third Fake Prize", isPublic: true },
        { id: ids[4], name: "Fourth Fake Prize", isPublic: true },
      ];
      loadPenned.mockImplementation(async (_r: unknown, _id: string, year: number) => ({ penned: pennedYear(year), name: "Fern", shareBooks: [], shareAwards: awards }));
      const story = (await storyProps()) as { cards: Record<string, string>; shareAwards: unknown };
      // The same two cards as without awards (numbers, or none): awards are not ticked, so the table does not grow.
      expect(Object.keys(story.cards).sort()).toEqual(["", "prickles"]);
      const now = new Date("2026-12-20T15:00:00Z");
      expect(verifyShareToken(story.cards.prickles, now)).toEqual({ year: 2026, stats: { prickles: 1 }, awardIds: [ids[0], ids[2], ids[3]] });
      expect(verifyShareToken(story.cards[""], now)).toEqual({ year: 2026, stats: {}, awardIds: [ids[0], ids[2], ids[3]] });
      expect(JSON.stringify(story.cards)).not.toContain("Fake");
      expect(story.shareAwards).toEqual(awards);
    });

    afterEach(() => vi.unstubAllEnvs());
  });

  it("is a 404 when the member cannot be found", async () => {
    loadPenned.mockResolvedValue(null);
    await expect(PennedPage(props())).rejects.toMatchObject({ digest: "NEXT_HTTP_ERROR_FALLBACK;404" });
  });
});
