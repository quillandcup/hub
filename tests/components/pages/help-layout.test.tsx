// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen } from "@testing-library/react";
import {
  ADMIN_USER,
  MEMBER_IDENTITY,
  MEMBER_USER,
  expectRedirect,
  renderServerPage,
  resetServerPageMocks,
  signInAs,
} from "@/tests/helpers/server-page";
import HelpLayout from "@/app/help/layout";

const isAdmin = vi.hoisted(() => vi.fn());

vi.mock("next/navigation", () => import("@/tests/helpers/server-page").then((m) => m.nextNavigationModule));
vi.mock("@/lib/auth", () => import("@/tests/helpers/server-page").then((m) => m.authModule));
vi.mock("@/lib/sudo", () => import("@/tests/helpers/server-page").then((m) => m.sudoModule));
vi.mock("@/lib/supabase/server", () => import("@/tests/helpers/server-page").then((m) => m.supabaseServerModule));
vi.mock("@/lib/data/repos", () => ({ createRepos: () => ({ profiles: { isAdmin } }) }));
vi.mock("@/app/(member)/layout", () => ({
  default: ({ children }: { children: React.ReactNode }) => <div data-testid="member-shell">{children}</div>,
}));
vi.mock("@/app/(admin)/layout", () => ({
  default: ({ children }: { children: React.ReactNode }) => <div data-testid="admin-shell">{children}</div>,
}));

const props = { children: <p>Help content</p> };

describe("help layout", () => {
  beforeEach(() => {
    resetServerPageMocks();
    isAdmin.mockReset().mockResolvedValue(false);
  });

  it("sends a signed-out visitor to sign in", async () => {
    signInAs(null);
    await expectRedirect(HelpLayout, props, "/login");
  });

  it("gives a member the member shell", async () => {
    signInAs(MEMBER_USER, MEMBER_IDENTITY);
    await renderServerPage(HelpLayout, props);
    expect(screen.getByTestId("member-shell")).toHaveTextContent("Help content");
    expect(isAdmin).not.toHaveBeenCalled();
  });

  it("lets an admin with no member record read help, in the admin shell", async () => {
    signInAs(ADMIN_USER, null);
    isAdmin.mockResolvedValue(true);
    await renderServerPage(HelpLayout, props);
    expect(screen.getByTestId("admin-shell")).toHaveTextContent("Help content");
  });

  it("still sends someone with neither a member record nor the admin role to /admin", async () => {
    signInAs(MEMBER_USER, null);
    await expectRedirect(HelpLayout, props, "/admin");
  });

  it("treats a failed admin lookup as not an admin", async () => {
    signInAs(ADMIN_USER, null);
    isAdmin.mockRejectedValue(new Error("down"));
    await expectRedirect(HelpLayout, props, "/admin");
  });
});
