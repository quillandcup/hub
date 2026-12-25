import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { RESERVED_TOP_LEVEL_ADDRESSES, isValidSlug, landingPagePath, memberAddressProblem } from "@/lib/landing/slug";

/**
 * A members-only page is served at the bare /<address> (docs/product/LANDING_PAGES.md, "Who can see a page"), where a static route
 * always wins. This fails when a top-level route of the app is missing from `RESERVED_TOP_LEVEL_ADDRESSES`, so adding one forces the
 * decision (the pattern of tests/lib/site-pages.test.ts), and when the list names something that no longer exists.
 */
const ROOT = path.resolve(__dirname, "../../src/app");
const PUBLIC = path.resolve(__dirname, "../../public");

/** Files of `src/app` that are not routes of their own (Next's special files and styles). */
const NOT_ROUTES = new Set(["layout", "page", "error", "global-error", "globals", "not-found", "loading", "template", "default"]);

/** The first path segment each entry of a folder answers at: a route group `(x)` is transparent, `_private` folders are not routes, and a route file `sitemap.ts` answers at `sitemap`. */
function topLevel(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith("_") || entry.name.startsWith(".")) continue;
    if (entry.isDirectory()) {
      if (/^\(.+\)$/.test(entry.name)) out.push(...topLevel(path.join(dir, entry.name)));
      // A folder named like a file (`robots.txt/route.ts`) answers at that file's address, which is listed without its extension.
      else if (!/^\[.+\]$/.test(entry.name)) out.push(entry.name.replace(/\.[^.]+$/, ""));
      continue;
    }
    // `opengraph-image.alt.txt` is the description of the picture next to it (that file is already listed), not a route.
    if (entry.name.endsWith(".alt.txt")) continue;
    const name = entry.name.replace(/\.[^.]+$/, "");
    if (!NOT_ROUTES.has(name)) out.push(name);
  }
  return out;
}

describe("the addresses a members-only page may not use", () => {
  it("names every top-level route of the app", () => {
    const found = [...new Set(topLevel(ROOT))];
    const missing = found.filter((name) => !RESERVED_TOP_LEVEL_ADDRESSES.includes(name));
    expect(missing, `add these to RESERVED_TOP_LEVEL_ADDRESSES in src/lib/landing/slug.ts: a members-only page at /<address> would be hidden by them`).toEqual([]);
  });

  it("names every folder of public/", () => {
    const folders = fs.readdirSync(PUBLIC, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name);
    expect(folders.filter((name) => !RESERVED_TOP_LEVEL_ADDRESSES.includes(name))).toEqual([]);
  });

  it("has no entry that is not a possible address, and no duplicate", () => {
    expect(RESERVED_TOP_LEVEL_ADDRESSES.every((name) => isValidSlug(name))).toBe(true);
    expect(new Set(RESERVED_TOP_LEVEL_ADDRESSES).size).toBe(RESERVED_TOP_LEVEL_ADDRESSES.length);
  });

  it("explains why an address can't be used, and says nothing about one that can", () => {
    expect(memberAddressProblem("settings")).toContain("already used by the app");
    expect(memberAddressProblem("p")).not.toBeNull();
    expect(memberAddressProblem("verified-service-providers")).toBeNull();
  });
});

describe("landingPagePath", () => {
  it("is /p/<address> for everyone and the bare /<address> for members", () => {
    expect(landingPagePath("spring", "public")).toBe("/p/spring");
    expect(landingPagePath("spring", "members")).toBe("/spring");
    expect(landingPagePath("spring", undefined)).toBe("/p/spring");
  });
});
