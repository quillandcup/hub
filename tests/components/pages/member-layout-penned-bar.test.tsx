// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, cleanup, render as plainRender, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useFakeClock } from "@/tests/helpers/fake-clock";
import { PENNED_BAR_UNTIL } from "@/lib/config";

const identity = vi.hoisted(() => ({ memberId: "m1", memberName: "Member", memberEmail: "m@example.test", isSudo: false }));
const previews = vi.hoisted(() => ({ list: ["penned"] as string[] }));
const route = vi.hoisted(() => ({ path: "/dashboard" }));
vi.mock("next/navigation", () => ({ redirect: vi.fn(), usePathname: () => route.path }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({}) }));
vi.mock("@/lib/auth", () => ({ getCurrentUser: async () => ({ id: "u1" }) }));
vi.mock("@/lib/sudo", () => ({ getEffectiveIdentity: async () => identity }));
vi.mock("@/lib/features.server", () => ({ getUserFeaturePreviews: async () => previews.list, effectiveMemberHasFeature: async () => false }));
vi.mock("@/lib/onboarding.server", () => ({ getOnboardingState: async () => null }));
vi.mock("@/lib/slack-connect", () => ({ isSlackConnectConfigured: () => false, getSlackConnectionStatus: async () => ({}) }));
vi.mock("@/lib/supabase/service", () => ({ createServiceRoleClient: () => ({}) }));
vi.mock("@/lib/browser-push", () => ({ syncBrowserPush: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@/components/MemberNavigation", () => ({ default: () => null }));
vi.mock("@/components/MemberFooter", () => ({ default: () => null }));
vi.mock("@/components/UserMenu", () => ({ default: () => null }));
vi.mock("@/components/search/SearchPalette", () => ({ default: () => null }));
vi.mock("@/components/WithInAppNotifications", () => ({ default: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock("@/components/SudoBanner", () => ({ default: () => <p data-testid="sudo">sudo</p> }));
vi.mock("@/components/TimezoneInitializer", () => ({ TimezoneInitializer: () => null }));
vi.mock("@/components/FeedbackWidget", () => ({ default: () => null }));
vi.mock("@/components/PageViewTracker", () => ({ default: () => null }));
vi.mock("@/components/onboarding/OnboardingGuide", () => ({ default: () => null }));
const render = (ui: React.ReactElement) => act(async () => { plainRender(ui); });
import MemberLayout from "@/app/(member)/layout";

describe("Penned bar in the member layout", () => {
const end = Date.parse(PENNED_BAR_UNTIL as string);
const clock = useFakeClock(() => Date.parse("2026-12-28T15:00:00Z"));
const mount = async () => render(await MemberLayout({ children: <div>Member content</div> }));
const settled = () => act(async () => { await new Promise((r) => setTimeout(r, 20)); });

beforeEach(() => {
  localStorage.clear();
  previews.list = ["penned"];
  identity.isSudo = false;
  route.path = "/dashboard";
});
afterEach(cleanup);

it("shows the bar to a member with Penned, linking to the year", async () => {
  await mount();
  const link = await screen.findByRole("link", { name: "Open Penned" });
  expect(link).toHaveAttribute("href", "/penned/2026");
  expect(screen.getByText("Your 2026, Penned is ready. Take a look back at your year.")).toBeInTheDocument();
  // The strong plum strip, so it is noticed: the quiet tint of the other bars is easy to miss.
  expect(link.closest("section")).toHaveClass("bg-plum-600", "text-white");
});

it("does not show it without the flag", async () => {
  previews.list = [];
  await mount();
  await settled();
  expect(screen.queryByRole("link", { name: "Open Penned" })).not.toBeInTheDocument();
});

it("does not show it on the Penned pages", async () => {
  route.path = "/penned/2026";
  await mount();
  await settled();
  expect(screen.queryByRole("link", { name: "Open Penned" })).not.toBeInTheDocument();
});

it("does not show it while viewing as another member", async () => {
  identity.isSudo = true;
  await mount();
  await screen.findByTestId("sudo");
  await settled();
  expect(screen.queryByRole("link", { name: "Open Penned" })).not.toBeInTheDocument();
});

it("shows it at the end instant and not a moment after", async () => {
  clock.clock.advance(end - clock.clock.now());
  await mount();
  expect(await screen.findByRole("link", { name: "Open Penned" })).toBeInTheDocument();
  cleanup();
  clock.clock.advance(1);
  await mount();
  await settled();
  expect(screen.queryByRole("link", { name: "Open Penned" })).not.toBeInTheDocument();
});

it("stays closed on this device once dismissed", async () => {
  await mount();
  await userEvent.click(await screen.findByRole("button", { name: "Dismiss" }));
  expect(screen.queryByRole("link", { name: "Open Penned" })).not.toBeInTheDocument();
  expect(localStorage.getItem("penned-bar-dismissed-2026")).toBe("1");
  cleanup();
  await mount();
  await settled();
  expect(screen.queryByRole("link", { name: "Open Penned" })).not.toBeInTheDocument();
});
});
