// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { screen } from "@testing-library/react";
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

import WrappedPage from "@/app/(member)/wrapped/page";
import { computeWrapped } from "@/lib/wrapped";

const props = (year?: string) => ({ searchParams: Promise.resolve(year ? { year } : {}) }) as never;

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
    milestones: [],
    awards: [],
  });

beforeEach(() => {
  resetServerPageMocks();
  hasFeature.mockReset().mockResolvedValue(true);
  loadWrapped.mockReset().mockImplementation(async (_repos: unknown, _id: string, year: number) => ({ wrapped: wrappedYear(year), name: "Fern" }));
  signInAs(MEMBER_USER, MEMBER_IDENTITY);
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-20T15:00:00Z"));
});

describe("/wrapped", () => {
  it("shows the member their own year, as a story that starts with a greeting", async () => {
    await renderServerPage(WrappedPage, props());
    expect(screen.getByRole("heading", { name: "Your 2026 in review" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Your 2026, Fern" })).toBeInTheDocument();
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

  it("opens the year in the address when the Hub has it, and the default when it does not", async () => {
    await renderServerPage(WrappedPage, props("2026"));
    expect(loadWrapped).toHaveBeenLastCalledWith(expect.anything(), expect.anything(), 2026, expect.any(Date));
    await renderServerPage(WrappedPage, props("1999"));
    expect(loadWrapped).toHaveBeenLastCalledWith(expect.anything(), expect.anything(), 2026, expect.any(Date));
  });

  it("is a 404 when the member cannot be found", async () => {
    loadWrapped.mockResolvedValue(null);
    await expect(WrappedPage(props())).rejects.toMatchObject({ digest: "NEXT_HTTP_ERROR_FALLBACK;404" });
  });
});
