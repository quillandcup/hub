// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, cleanup, render as plainRender, screen } from "@testing-library/react";

// The member layout for someone who is not an active member but has a course open (src/lib/course-only.ts): the menu is the
// courses alone, any other page sends them to their courses, and what the layout adds for members (search, bell, tour) is left out.

const identity = vi.hoisted(() => ({ memberId: "mbr_AAAAAAAAAAA1", memberName: "Member", memberEmail: "member1@example.test", isSudo: false, courseOnly: true as boolean | undefined }));
const asked = vi.hoisted(() => ({ path: "/dashboard" as string | null }));
const nav = vi.hoisted(() => ({ props: null as Record<string, unknown> | null }));
const replace = vi.hoisted(() => vi.fn());
const getEffectiveIdentity = vi.hoisted(() => vi.fn());
const redirect = vi.hoisted(() =>
  vi.fn((to: string) => {
    throw new Error(`REDIRECT:${to}`);
  })
);
vi.mock("next/navigation", () => ({ redirect, usePathname: () => asked.path ?? "/", useRouter: () => ({ replace }) }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({}) }));
vi.mock("@/lib/auth", () => ({ getCurrentUser: async () => ({ id: "u1" }) }));
vi.mock("@/lib/sudo", () => ({ getEffectiveIdentity }));
vi.mock("@/lib/gates.server", () => ({ currentPath: async () => asked.path }));
vi.mock("@/lib/features.server", () => ({ getUserFeaturePreviews: async () => [], effectiveMemberHasFeature: async () => true }));
vi.mock("@/lib/onboarding.server", () => ({ getOnboardingState: vi.fn(async () => ({ active: true })) }));
vi.mock("@/lib/slack-connect", () => ({ isSlackConnectConfigured: () => true, getSlackConnectionStatus: vi.fn(async () => ({ connected: false, revoked: false })) }));
vi.mock("@/lib/supabase/service", () => ({ createServiceRoleClient: () => ({}) }));
vi.mock("@/lib/browser-push", () => ({ syncBrowserPush: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@/components/MemberNavigation", () => ({
  default: (props: Record<string, unknown>) => {
    nav.props = props;
    return <p data-testid="nav">{String(props.courseOnly)}</p>;
  },
}));
vi.mock("@/components/MemberFooter", () => ({ default: () => null }));
vi.mock("@/components/UserMenu", () => ({ default: () => null }));
vi.mock("@/components/search/SearchPalette", () => ({ default: () => <p data-testid="search">search</p> }));
vi.mock("@/components/LiveRoomIndicator", () => ({ default: () => <p data-testid="live-room">live</p> }));
vi.mock("@/components/HelpMenu", () => ({ default: () => <p data-testid="help">help</p> }));
vi.mock("@/components/WithInAppNotifications", () => ({ default: ({ identity: id, children }: { identity: unknown; children: React.ReactNode }) => <div data-testid="notifications" data-on={String(id !== null)}>{children}</div> }));
vi.mock("@/components/SudoBanner", () => ({ default: () => <p data-testid="sudo">sudo</p> }));
vi.mock("@/components/TimezoneInitializer", () => ({ TimezoneInitializer: () => null }));
vi.mock("@/components/onboarding/OnboardingGuide", () => ({ default: () => <p data-testid="tour">tour</p> }));
vi.mock("@/components/SlackConnectPrompt", () => ({ default: () => <p data-testid="slack-prompt">slack</p> }));
const render = (ui: React.ReactElement) => act(async () => { plainRender(ui); });
import MemberLayout from "@/app/(member)/layout";

const mount = async () => render(await MemberLayout({ children: <div>Member content</div> }));
const settled = () => act(async () => { await new Promise((r) => setTimeout(r, 20)); });

beforeEach(() => {
  identity.courseOnly = true;
  identity.isSudo = false;
  asked.path = "/courses";
  nav.props = null;
  replace.mockClear();
  redirect.mockClear();
  getEffectiveIdentity.mockReset();
  getEffectiveIdentity.mockImplementation(async () => identity);
});
afterEach(cleanup);

describe("member layout for a course-only person", () => {
  it("asks for the identity as one the layout serves", async () => {
    await mount();
    expect(getEffectiveIdentity).toHaveBeenCalledWith({ id: "u1" }, { allowCourseOnly: true });
  });

  it("shows the courses page with a courses-only menu, without search, the live room, the bell, the tour or the Slack prompt", async () => {
    await mount();
    await settled();
    expect(screen.getByText("Member content")).toBeInTheDocument();
    expect(screen.getByTestId("nav")).toHaveTextContent("true");
    expect(screen.getByTestId("help")).toBeInTheDocument();
    expect(screen.queryByTestId("search")).not.toBeInTheDocument();
    expect(screen.queryByTestId("live-room")).not.toBeInTheDocument();
    expect(screen.getByTestId("notifications")).toHaveAttribute("data-on", "false");
    expect(screen.queryByTestId("tour")).not.toBeInTheDocument();
    expect(screen.queryByTestId("slack-prompt")).not.toBeInTheDocument();
    expect(redirect).not.toHaveBeenCalled();
  });

  it.each(["/dashboard", "/chat", "/my-prickles", "/members", "/bookshelf?tab=all"])("sends %s to their courses", async (path) => {
    asked.path = path;
    await expect(MemberLayout({ children: <div>x</div> })).rejects.toThrow("REDIRECT:/courses");
  });

  it.each(["/courses", "/courses/the-180-program", "/settings", "/members/mbr_AAAAAAAAAAA1"])("lets them open %s", async (path) => {
    asked.path = path;
    await mount();
    expect(redirect).not.toHaveBeenCalled();
    expect(screen.getByText("Member content")).toBeInTheDocument();
  });

  it("does not redirect when the proxy gave no address", async () => {
    asked.path = null;
    await mount();
    expect(redirect).not.toHaveBeenCalled();
  });

  it("moves them to their courses when they navigate inside the app to a page they may not open", async () => {
    asked.path = "/courses";
    await mount();
    expect(replace).not.toHaveBeenCalled();
    cleanup();
    // A layout does not run again on an in-app move: the guard on the page catches it.
    asked.path = "/dashboard";
    const { default: CourseOnlyGuard } = await import("@/components/CourseOnlyGuard");
    await render(<CourseOnlyGuard memberId={identity.memberId} />);
    expect(replace).toHaveBeenCalledWith("/courses");
  });

  it("shows an admin viewing as them the same course-only view, under the sudo banner", async () => {
    identity.isSudo = true;
    await mount();
    expect(await screen.findByTestId("sudo")).toBeInTheDocument();
    expect(screen.getByTestId("nav")).toHaveTextContent("true");
    expect(screen.queryByTestId("search")).not.toBeInTheDocument();
  });
});

describe("member layout for an active member", () => {
  it("keeps everything: search, the full menu, any page", async () => {
    identity.courseOnly = false;
    asked.path = "/chat";
    await mount();
    await settled();
    expect(redirect).not.toHaveBeenCalled();
    expect(screen.getByTestId("search")).toBeInTheDocument();
    expect(screen.getByTestId("live-room")).toBeInTheDocument();
    expect(screen.getByTestId("nav")).toHaveTextContent("false");
    expect(screen.getByTestId("notifications")).toHaveAttribute("data-on", "true");
  });
});
