// @vitest-environment jsdom
/**
 * A members-only page (docs/product/LANDING_PAGES.md, "Who can see a page") at the bare /<address>, inside the member area: it renders for a
 * published page set to members, and a draft, a taken-down page, a deleted page, a template, a page open to everyone (that one lives at
 * /p/<address>) and an unknown address are all the same 404. It is never indexed. The repository is the in-memory twin.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { screen } from "@testing-library/react";
import { renderServerPage, resetServerPageMocks, signInAs, MEMBER_USER, MEMBER_IDENTITY } from "@/tests/helpers/server-page";
import { InMemoryDataset } from "@/lib/data/in-memory";
import { createInMemoryRepos } from "@/lib/data/repos";

vi.hoisted(() => {
  const g = globalThis as Record<string, unknown>;
  g.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

vi.mock("next/navigation", () => import("@/tests/helpers/server-page").then((m) => m.nextNavigationModule));
vi.mock("@/lib/auth", () => import("@/tests/helpers/server-page").then((m) => m.authModule));
vi.mock("@/lib/supabase/server", () => import("@/tests/helpers/server-page").then((m) => m.supabaseServerModule));

const state = { repos: createInMemoryRepos(new InMemoryDataset()) };
vi.mock("@/lib/data/server", () => ({ getServiceRepos: () => state.repos }));
vi.mock("next/cache", () => ({ unstable_cache: (fn: (...args: never[]) => unknown) => fn }));

import MembersLandingPage, { generateMetadata } from "@/app/(member)/[slug]/page";
import PublicLandingPage from "@/app/p/[slug]/page";
import { generateMetadata as publicMetadata } from "@/app/p/[slug]/page";

const params = (slug: string) => ({ params: Promise.resolve({ slug }) });
const doc = (text: string) => ({ content: [{ type: "Heading", props: { id: "h", text, level: "h1", align: "center" } }], root: {} });
const NOT_FOUND = { digest: "NEXT_HTTP_ERROR_FALLBACK;404" };

async function makePage(slug: string, text: string, { audience = "members", publish = true } = {}) {
  const page = await state.repos.landingPages.create({ title: `Title of ${slug}`, slug, data: doc(text), createdBy: null });
  await state.repos.landingPages.updateDetails(page.id, { title: page.title, slug, seoTitle: "Search title", seoDescription: "About this page", socialImageAssetId: null, audience: audience as "members" | "public" }, null);
  if (publish) await state.repos.landingPages.publish(page.id);
  return page;
}

beforeEach(() => {
  resetServerPageMocks();
  state.repos = createInMemoryRepos(new InMemoryDataset());
  signInAs(MEMBER_USER, MEMBER_IDENTITY);
});

describe("/<address>, a members-only page", () => {
  it("shows the published page to a signed-in member", async () => {
    await makePage("perks", "Member discount codes");
    await renderServerPage(MembersLandingPage, params("perks"));
    expect(screen.getByRole("heading", { level: 1, name: "Member discount codes" })).toBeInTheDocument();
  });

  it("shows the published version, not the draft being edited", async () => {
    const page = await makePage("perks", "Live words");
    await state.repos.landingPages.saveDraft(page.id, doc("Draft words") as never, null);
    await renderServerPage(MembersLandingPage, params("perks"));
    expect(screen.getByText("Live words")).toBeInTheDocument();
    expect(screen.queryByText("Draft words")).toBeNull();
  });

  it("is drawn without the website's own header and footer, even for a website page", async () => {
    const page = await state.repos.landingPages.create({ title: "Perks", slug: "perks", data: doc("Words") as never, createdBy: null, pageType: "website" });
    await state.repos.landingPages.updateDetails(page.id, { title: "Perks", slug: "perks", seoTitle: null, seoDescription: null, socialImageAssetId: null, audience: "members" }, null);
    await state.repos.landingPages.publish(page.id);
    await state.repos.landingSiteTemplate.saveDraft({ header: { show: true, items: [{ id: "c", type: "cta", label: "Join us", href: "/join" }] }, footer: { show: true, text: "Site footer" } } as never, null);
    await state.repos.landingSiteTemplate.publish(null);
    await renderServerPage(MembersLandingPage, params("perks"));
    expect(screen.getByText("Words")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Join us" })).toBeNull();
    expect(screen.queryByText("Site footer")).toBeNull();
  });

  it("answers 404 for a draft, a taken-down page, a deleted page, a template, a page open to everyone, an unknown address and an invalid one", async () => {
    await makePage("draft-only", "Secret", { publish: false });
    const down = await makePage("taken-down", "Down");
    await state.repos.landingPages.unpublish(down.id, null);
    const gone = await makePage("deleted", "Gone");
    await state.repos.landingPages.remove(gone.id, null);
    await makePage("everyone", "For everyone", { audience: "public" });
    const template = await state.repos.landingPages.create({ title: "Kit", slug: "a-template", data: doc("Template words") as never, createdBy: null, kind: "template" });
    await state.repos.landingPages.publish(template.id);

    for (const slug of ["draft-only", "taken-down", "deleted", "everyone", "a-template", "never-made", "Not Valid", "../etc"]) {
      await expect(MembersLandingPage(params(slug))).rejects.toMatchObject(NOT_FOUND);
    }
  });

  it("is never indexed, and keeps the page's own title and description for the tab", async () => {
    await makePage("perks", "Words");
    const metadata = await generateMetadata(params("perks"));
    expect(metadata.robots).toMatchObject({ index: false });
    expect(metadata.title).toBe("Search title");
    expect(metadata.description).toBe("About this page");
    expect(metadata.alternates).toBeUndefined();
    expect(metadata.openGraph).toBeUndefined();
  });

  it("gives nothing away for a page that is not its to show: no title, still not indexed", async () => {
    await makePage("everyone", "For everyone", { audience: "public" });
    for (const slug of ["everyone", "never-made"]) {
      const metadata = await generateMetadata(params(slug));
      expect(metadata).toEqual({ title: "Not found", robots: { index: false } });
    }
  });
});

describe("/p/<address> for a members-only page", () => {
  it("answers 404 and leaks neither its title nor its words in the metadata", async () => {
    await makePage("perks", "Member discount codes");
    await expect(PublicLandingPage(params("perks"))).rejects.toMatchObject(NOT_FOUND);
    expect(await publicMetadata(params("perks"))).toEqual({ title: "Not found", robots: { index: false } });
  });

  it("serves the page again once it is open to everyone", async () => {
    const page = await makePage("perks", "Open words");
    await state.repos.landingPages.updateDetails(page.id, { title: page.title, slug: "perks", seoTitle: null, seoDescription: null, socialImageAssetId: null, audience: "public" }, null);
    await renderServerPage(PublicLandingPage, params("perks"));
    expect(screen.getByText("Open words")).toBeInTheDocument();
    await expect(MembersLandingPage(params("perks"))).rejects.toMatchObject(NOT_FOUND);
  });
});
