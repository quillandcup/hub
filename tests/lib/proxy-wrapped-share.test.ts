/**
 * src/proxy.ts → src/lib/supabase/middleware.ts: a signed-out visitor, such as a network fetching a link preview, can open a shared
 * year-in-review card and its picture, and still not the member's own page (docs/architecture/SHARING.md, "Checking a card").
 */
import { existsSync } from "node:fs";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  after: vi.fn(),
}));

vi.mock("@supabase/ssr", () => ({
  createServerClient: () => ({
    auth: {
      getUser: async () => ({ data: { user: null } }),
      getSession: async () => ({ data: { session: null } }),
    },
    from: () => {
      const chain = { select: () => chain, insert: async () => ({}), eq: () => chain, maybeSingle: async () => ({ data: null, error: null }) };
      return chain;
    },
  }),
}));

import { proxy } from "@/proxy";

async function redirectedTo(path: string): Promise<string | null> {
  const res = await proxy(new NextRequest(`http://localhost:3000${path}`));
  const location = res.headers.get("location");
  return location ? new URL(location).pathname : null;
}

beforeEach(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = "http://localhost:54321";
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon";
});

describe("signed-out visits and shared year-in-review cards", () => {
  it("lets a signed-out visitor open the shared card page, with or without a token", async () => {
    expect(await redirectedTo("/wrapped/share?c=AAAAAAAAAAAAAAAAAAAA")).toBeNull();
    expect(await redirectedTo("/wrapped/share")).toBeNull();
  });

  it("lets a signed-out visitor fetch the card's picture", async () => {
    expect(await redirectedTo("/api/wrapped/card?c=AAAAAAAAAAAAAAAAAAAA")).toBeNull();
    expect(await redirectedTo("/api/wrapped/card")).toBeNull();
  });

  it("still sends a signed-out visitor from the member's own year in review to sign in", async () => {
    expect(await redirectedTo("/wrapped")).toBe("/login");
    expect(await redirectedTo("/wrapped/2026")).toBe("/login");
  });

  it("keeps the static share page apart from the year pages: share is public, a year is not", async () => {
    expect(await redirectedTo("/wrapped/share")).toBeNull();
    expect(await redirectedTo("/wrapped/2026")).toBe("/login");
    expect(await redirectedTo("/wrapped/2027")).toBe("/login");
  });

  it("has the share page as its own static folder next to the [year] segment, which Next.js matches first", () => {
    expect(existsSync("src/app/wrapped/share/page.tsx")).toBe(true);
    expect(existsSync("src/app/(member)/wrapped/[year]/page.tsx")).toBe(true);
    expect(existsSync("src/app/(member)/wrapped/share")).toBe(false);
  });

  it("does not open anything else under the shared page's name", async () => {
    expect(await redirectedTo("/wrapped/share/extra")).toBe("/login");
    expect(await redirectedTo("/wrapped/other")).toBe("/login");
  });
});
