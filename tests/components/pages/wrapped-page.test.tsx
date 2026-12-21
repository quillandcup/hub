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
  getUserFeaturePreviews: async () => ["wrapped"],
  effectiveMemberHasFeature: (...args: unknown[]) => hasFeature(...args),
}));
const loadWrapped = vi.fn();
vi.mock("@/lib/wrapped-data", () => ({ loadWrapped: (...args: unknown[]) => loadWrapped(...args) }));

import WrappedIndexPage from "@/app/(member)/wrapped/page";
import WrappedYearPage, { generateMetadata } from "@/app/(member)/wrapped/[year]/page";
import WrappedYearSwitcher from "@/app/(member)/wrapped/WrappedYearSwitcher";
import { computeWrapped } from "@/lib/wrapped";
import { verifyShareToken } from "@/lib/wrapped-share-token";

const props = (year = "2026") => ({ params: Promise.resolve({ year }) }) as never;

/** The route page is thin: it returns the shared server component, which this runs so the tests see what it renders or throws. */
const WrappedPage = async (p: never) => {
  const element = (await WrappedYearPage(p)) as ReactElement<{ yearSegment: string }>;
  return (element.type as (props: { yearSegment: string }) => Promise<ReactNode>)(element.props);
};

const wrappedYear = (year = 2026) =>
  computeWrapped({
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
  loadWrapped.mockReset().mockImplementation(async (_repos: unknown, _id: string, year: number) => ({ wrapped: wrappedYear(year), name: "Fern", shareBooks: [] }));
  signInAs(MEMBER_USER, MEMBER_IDENTITY);
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-20T15:00:00Z"));
});

describe("/wrapped", () => {
  it("redirects to the default year's page, with no year in the query", () => {
    const redirectsTo = (now: string) => {
      vi.setSystemTime(new Date(now));
      expect(() => WrappedIndexPage()).toThrow();
      return vi.mocked(redirect).mock.lastCall?.[0];
    };
    expect(redirectsTo("2026-12-20T15:00:00Z")).toBe("/wrapped/2026");
    expect(redirectsTo("2027-03-01T15:00:00Z")).toBe("/wrapped/2026");
    expect(redirectsTo("2027-09-01T15:00:00Z")).toBe("/wrapped/2027");
  });

  it("shows the member their own year, as a story that starts with a greeting", async () => {
    await renderServerPage(WrappedPage, props());
    expect(screen.getByRole("heading", { name: "Your 2026 in review" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: /^Fern, look what you\sdid$/ })).toBeInTheDocument();
    expect(loadWrapped).toHaveBeenCalledWith(expect.anything(), MEMBER_IDENTITY.memberId, 2026, expect.any(Date));
  });

  it("asks the flag for the effective member, so a sudo sees what that member would", async () => {
    await renderServerPage(WrappedPage, props());
    expect(hasFeature).toHaveBeenCalledWith("wrapped", MEMBER_IDENTITY, ["wrapped"]);
  });

  it("is a 404 for a member without the flag, and reads nothing", async () => {
    hasFeature.mockResolvedValue(false);
    await expect(WrappedPage(props())).rejects.toMatchObject({ digest: "NEXT_HTTP_ERROR_FALLBACK;404" });
    expect(loadWrapped).not.toHaveBeenCalled();
  });

  it("sends a signed-out visitor to sign in, and an account with no member to the admin area", async () => {
    signInAs(null);
    await expectRedirect(WrappedPage, props(), "/login");
    signInAs(MEMBER_USER, null);
    await expectRedirect(WrappedPage, props(), "/admin");
  });

  it("opens the year in the address when the Hub has it", async () => {
    await renderServerPage(WrappedPage, props("2026"));
    expect(loadWrapped).toHaveBeenLastCalledWith(expect.anything(), expect.anything(), 2026, expect.any(Date));
  });

  it.each(["1999", "abc", "2027", "02026", "2026x", "20 6"])("is a 404 for the address /wrapped/%s, and reads nothing", async (segment) => {
    await expect(WrappedPage(props(segment))).rejects.toMatchObject({ digest: "NEXT_HTTP_ERROR_FALLBACK;404" });
    expect(loadWrapped).not.toHaveBeenCalled();
  });

  it("titles the page with the year in the address and asks search engines to skip it", async () => {
    expect(await generateMetadata(props("2026"))).toEqual({ title: "Your 2026 in review", robots: { index: false } });
  });

  it("does not offer a year switcher while only one year exists", async () => {
    await renderServerPage(WrappedPage, props());
    expect(screen.queryByRole("navigation", { name: "Choose a year" })).not.toBeInTheDocument();
  });

  it("offers the years as links once there are several, the open one marked", async () => {
    vi.setSystemTime(new Date("2028-12-20T15:00:00Z"));
    await renderServerPage(WrappedPage, props("2027"));
    const links = within(screen.getByRole("navigation", { name: "Choose a year" })).getAllByRole("link");
    expect(links.map((l) => l.getAttribute("href"))).toEqual(["/wrapped/2026", "/wrapped/2027", "/wrapped/2028"]);
    expect(links.filter((l) => l.getAttribute("aria-current") === "page").map((l) => l.textContent)).toEqual(["2027"]);
  });

  it("the switcher renders nothing for one year, and a link per year for three", () => {
    const { container, rerender } = render(<WrappedYearSwitcher years={[2026]} current={2026} />);
    expect(container).toBeEmptyDOMElement();
    rerender(<WrappedYearSwitcher years={[2026, 2027, 2028]} current={2028} />);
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
      return find((await WrappedPage(props())) as unknown as Tree)?.props;
    };

    it("signs, on the server, every card the member could pick, and hands the browser only finished tokens", async () => {
      vi.stubEnv("WRAPPED_SHARE_SECRET", "page-secret");
      const story = await storyProps();
      expect(story?.cards).toEqual({ prickles: expect.any(String) });
      expect(verifyShareToken(story!.cards!.prickles, new Date("2026-12-20T15:00:00Z"))).toEqual({ year: 2026, stats: { prickles: 1 } });
      expect(JSON.stringify(story)).not.toContain("page-secret");
    });

    it("hands over no card without the secret, so the share step is not offered", async () => {
      vi.stubEnv("WRAPPED_SHARE_SECRET", "");
      expect((await storyProps())?.cards).toEqual({});
    });

    it("signs the choices of public books only, with their ids and never a title, and passes the books down for the ticks", async () => {
      vi.stubEnv("WRAPPED_SHARE_SECRET", "page-secret");
      const books = [
        { id: "book_AAAAAAAAAAA1", title: "Ada Example's Debut", isPublic: true },
        { id: "book_AAAAAAAAAAA2", title: "A Quiet Draft", isPublic: false },
      ];
      loadWrapped.mockImplementation(async (_r: unknown, _id: string, year: number) => ({ wrapped: wrappedYear(year), name: "Fern", shareBooks: books }));
      const story = (await storyProps()) as { cards: Record<string, string>; shareBooks: unknown };
      expect(Object.keys(story.cards).sort()).toEqual(["prickles", "prickles|book_AAAAAAAAAAA1", "|book_AAAAAAAAAAA1"].sort());
      const now = new Date("2026-12-20T15:00:00Z");
      expect(verifyShareToken(story.cards["prickles|book_AAAAAAAAAAA1"], now)).toEqual({ year: 2026, stats: { prickles: 1 }, bookIds: ["book_AAAAAAAAAAA1"] });
      expect(JSON.stringify(story.cards)).not.toContain("Debut");
      expect(story.shareBooks).toEqual(books);
    });

    afterEach(() => vi.unstubAllEnvs());
  });

  it("is a 404 when the member cannot be found", async () => {
    loadWrapped.mockResolvedValue(null);
    await expect(WrappedPage(props())).rejects.toMatchObject({ digest: "NEXT_HTTP_ERROR_FALLBACK;404" });
  });
});
