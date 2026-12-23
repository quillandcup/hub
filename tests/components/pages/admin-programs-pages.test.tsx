// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { ADMIN_USER, expectRedirect, renderServerPage, resetServerPageMocks, signInAs } from "@/tests/helpers/server-page";
import { InMemoryDataset } from "@/lib/data/in-memory";
import { createInMemoryRepos } from "@/lib/data/repos";

vi.mock("next/navigation", () => import("@/tests/helpers/server-page").then((m) => m.nextNavigationModule));
vi.mock("@/lib/auth", () => import("@/tests/helpers/server-page").then((m) => m.authModule));
vi.mock("@/lib/supabase/server", () => import("@/tests/helpers/server-page").then((m) => m.supabaseServerModule));
const requirePermission = vi.hoisted(() => vi.fn(async (_permission: string): Promise<void> => undefined));
vi.mock("@/lib/admin-auth", () => ({ requirePermission }));

let dataset = new InMemoryDataset();
vi.mock("@/lib/data/repos", async () => ({
  ...(await vi.importActual<typeof import("@/lib/data/repos")>("@/lib/data/repos")),
  createRepos: () => createInMemoryRepos(dataset),
}));
vi.mock("@/components/RecordHistoryButton", () => ({ default: () => null }));
vi.mock("@/app/(admin)/admin/programs/ProgramsClient", () => ({ default: () => <div data-testid="programs-client" /> }));
vi.mock("@/app/(admin)/admin/programs/[id]/ProgramDetailClient", () => ({
  default: ({ programId }: { programId: string }) => <div data-testid="program-detail">{programId}</div>,
}));

import ProgramsPage from "@/app/(admin)/admin/programs/page";
import ProgramDetailPage from "@/app/(admin)/admin/programs/[id]/page";

const program = { id: "prg_AAAAAAAAAAA1", name: "Example Program", slug: "example-program" };

beforeEach(() => {
  resetServerPageMocks();
  signInAs(ADMIN_USER);
  requirePermission.mockReset();
  requirePermission.mockResolvedValue(undefined);
  dataset = new InMemoryDataset({ programs: [program] as never });
});

describe("admin programs pages", () => {
  it("opens the list for anyone with the programs permission, with no feature preview needed", async () => {
    await renderServerPage(ProgramsPage, {});
    expect(requirePermission).toHaveBeenCalledWith("programs.manage");
    expect(screen.getByRole("heading", { name: "Programs" })).toBeInTheDocument();
    expect(screen.getByTestId("programs-client")).toBeInTheDocument();
  });

  it("opens one program the same way", async () => {
    await renderServerPage(ProgramDetailPage, { params: Promise.resolve({ id: program.id }) });
    expect(requirePermission).toHaveBeenCalledWith("programs.manage");
    expect(screen.getByTestId("program-detail")).toHaveTextContent(program.id);
  });

  it("still sends someone without the permission away from both", async () => {
    const { redirect } = await import("@/tests/helpers/server-page");
    requirePermission.mockImplementation(async () => redirect("/no-access"));
    await expectRedirect(ProgramsPage, {}, "/no-access");
    await expectRedirect(ProgramDetailPage, { params: Promise.resolve({ id: program.id }) }, "/no-access");
  });
});
