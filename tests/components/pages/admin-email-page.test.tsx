// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen } from "@testing-library/react";
import { ADMIN_USER, MEMBER_USER, expectRedirect, renderServerPage, resetServerPageMocks, signInAs, ROLE_PROFILES } from "@/tests/helpers/server-page";
import { InMemoryDataset } from "@/lib/data/in-memory";
import { createInMemoryRepos } from "@/lib/data/repos";

vi.mock("next/navigation", () => import("@/tests/helpers/server-page").then((m) => m.nextNavigationModule));
vi.mock("@/lib/auth", () => import("@/tests/helpers/server-page").then((m) => m.authModule));
vi.mock("@/lib/sudo", () => import("@/tests/helpers/server-page").then((m) => m.sudoModule));
vi.mock("@/lib/supabase/server", () => import("@/tests/helpers/server-page").then((m) => m.supabaseServerModule));

// The compose screen is its own test; here it is a stand-in that shows what the page handed it.
vi.mock("@/app/(admin)/admin/email/BroadcastCompose", () => ({
  default: ({ broadcast, dailyCap, appUrl, savedLayouts }: { broadcast: { subject: string } | null; dailyCap: number; appUrl: string; savedLayouts: { name: string }[] }) => (
    <div data-testid="compose">
      {broadcast ? `editing ${broadcast.subject}` : "new email"} / cap {dailyCap} / app {appUrl} / layouts: {savedLayouts.map((l) => l.name).join(",")}
    </div>
  ),
}));

let dataset = new InMemoryDataset();
vi.mock("@/lib/data/repos", async () => ({
  ...(await vi.importActual<typeof import("@/lib/data/repos")>("@/lib/data/repos")),
  createRepos: () => createInMemoryRepos(dataset),
}));

import EmailPage from "@/app/(admin)/admin/email/page";
import { APP_URL, BROADCAST } from "@/lib/config";

const props = (query: Record<string, string> = {}) => ({ searchParams: Promise.resolve(query) }) as never;

const SPECIALIST = { id: "user-conversion-specialist", email: "cs@example.test" };
const COMMUNITY_MANAGER = { id: "user-community-manager", email: "cm@example.test" };

beforeEach(() => {
  resetServerPageMocks();
  dataset = new InMemoryDataset({
    userProfiles: [
      ...ROLE_PROFILES,
      { id: SPECIALIST.id, email: SPECIALIST.email, role: "conversion_specialist" },
      { id: COMMUNITY_MANAGER.id, email: COMMUNITY_MANAGER.email, role: "community_manager" },
    ],
  });
});

const saved = async (subject: string) =>
  createInMemoryRepos(dataset).broadcasts.create({ subject, preheader: "", content: { type: "doc" }, html: "<p>x</p>", text: "x" }, "user-staff");

describe("/admin/email", () => {
  it("opens a new email for an admin, with the daily cap, the app address and no saved layouts yet", async () => {
    signInAs(ADMIN_USER, null);
    await renderServerPage(EmailPage, props());
    expect(screen.getByRole("heading", { name: "Email" })).toBeInTheDocument();
    expect(screen.getByTestId("compose")).toHaveTextContent(`new email / cap ${BROADCAST.dailySendCap} / app ${APP_URL} / layouts:`);
  });

  it("hands the compose screen the team's saved layouts", async () => {
    await createInMemoryRepos(dataset).emailLayouts.create({ name: "Monthly letter", description: "", content: { type: "doc" } }, "user-staff");
    signInAs(ADMIN_USER, null);
    await renderServerPage(EmailPage, props());
    expect(screen.getByTestId("compose")).toHaveTextContent("layouts: Monthly letter");
  });

  it("opens for a conversion specialist, who holds email.send", async () => {
    signInAs(SPECIALIST, null);
    await renderServerPage(EmailPage, props());
    expect(screen.getByRole("heading", { name: "Email" })).toBeInTheDocument();
  });

  it("lists the saved emails with how many went out, and opens the one asked for", async () => {
    const first = await saved("First email");
    await saved("Second email");
    await createInMemoryRepos(dataset).broadcasts.recordRun(first.id, 12, "user-staff", new Date("2026-12-28T15:00:00Z"));
    signInAs(ADMIN_USER, null);
    await renderServerPage(EmailPage, props({ id: first.id }));

    expect(screen.getByRole("link", { name: "First email" })).toHaveAttribute("href", `/admin/email?id=${first.id}`);
    expect(screen.getByRole("link", { name: "Second email" })).toBeInTheDocument();
    expect(screen.getByText("(12 sent)")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "New email" })).toHaveAttribute("href", "/admin/email");
    expect(screen.getByTestId("compose")).toHaveTextContent("editing First email");
  });

  it("opens a new email when the one asked for does not exist", async () => {
    signInAs(ADMIN_USER, null);
    await renderServerPage(EmailPage, props({ id: "bcast_gone" }));
    expect(screen.getByTestId("compose")).toHaveTextContent("new email");
  });

  it("sends a member and a community manager away: neither holds email.send", async () => {
    signInAs(MEMBER_USER, null);
    await expectRedirect(EmailPage, props(), "/no-access");
    signInAs(COMMUNITY_MANAGER, null);
    await expectRedirect(EmailPage, props(), "/no-access");
  });
});
