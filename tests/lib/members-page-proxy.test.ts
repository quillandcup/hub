/**
 * A members-only page is served at the bare /<address> inside the member area (docs/product/LANDING_PAGES.md, "Who can see a page"). The proxy
 * must treat that address like any member page: a signed-out request is sent to sign in, a signed-in one passes. The same goes for an address nobody uses, so the new route does not make an unknown address any more open.
 * The sitemap lists no landing page, public or members-only.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import sitemap from "@/app/sitemap";

const auth: { user: { id: string } | null } = { user: null };

vi.mock("@supabase/ssr", () => {
  const fakeClient = {
    auth: {
      getUser: async () => ({ data: { user: auth.user } }),
      getSession: async () => ({ data: { session: null } }),
    },
  };
  return { createBrowserClient: () => fakeClient, createServerClient: () => fakeClient };
});
vi.mock("next/headers", () => ({
  cookies: async () => ({ getAll: () => [], get: () => undefined, set: () => {} }),
  headers: async () => new Headers(),
}));
vi.mock("next/server", async (importOriginal) => ({ ...(await importOriginal<typeof import("next/server")>()), after: vi.fn() }));

beforeEach(() => {
  auth.user = null;
  vi.resetModules();
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://project.example.test");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon-key");
});

async function visit(path: string) {
  const { updateSession } = await import("@/lib/supabase/middleware");
  return updateSession(new NextRequest(`https://hub.example.test${path}`));
}

describe("the proxy and a members-only page's address", () => {
  it.each(["/example-perks", "/never-made"])("sends a visitor who is not signed in to sign in for %s", async (path) => {
    const response = await visit(path);
    expect(response.headers.get("location")).toContain("/login");
  });

  it("lets a signed-in member through", async () => {
    auth.user = { id: "user-1" };
    const response = await visit("/example-perks");
    expect(response.headers.get("location")).toBeNull();
    expect(response.headers.get("x-middleware-rewrite")).toBeNull();
  });

  it("keeps the public address open for the public pages", async () => {
    const response = await visit("/p/example-page");
    expect(response.headers.get("location")).toBeNull();
  });
});

describe("the sitemap", () => {
  it("lists no landing page, so a members-only page is never offered to a search engine", async () => {
    expect((await sitemap()).every((entry) => !new URL(entry.url).pathname.startsWith("/p/"))).toBe(true);
  });
});
